#!/usr/bin/env bash
# =============================================================================
# FlashForge Linux 启动脚本（后台常驻）
#
# 特点：
#   - 服务全部以 nohup 方式脱离终端后台运行，SSH 断开不受影响
#   - 日志统一落盘到 .tmp/logs/{agent,backend,frontend}.log
#   - 进程以独立进程组启动，停止时整组回收（npm/uvicorn/vite 的子进程不漏）
#
# 用法：
#   ./start-flashforge.sh                     启动全部服务（后台常驻）
#   ./start-flashforge.sh start --reload      启动，后端开启热重载（开发用）
#   ./start-flashforge.sh stop                停止全部服务
#   ./start-flashforge.sh restart             重启
#   ./start-flashforge.sh status              查看运行状态与健康检查
#   ./start-flashforge.sh logs backend -f     跟踪某个服务日志（agent|backend|frontend|all）
#   ./start-flashforge.sh run backend         前台运行单个服务（调试 / 交给 systemd）
#   ./start-flashforge.sh systemd             生成 systemd unit（崩溃自愈 + 开机自启）
#
# 端口优先级：命令行参数 > .env > 内置默认
#   --agent-port    默认读 agent-core/.env 的 AGENT_CORE_PORT，回退 4310
#   --backend-port  默认读 app/.env 的 PORT，回退 8000
#   --frontend-port 默认读 app/.env 的 VITE_PORT，回退 3000
#
# 说明：
#   - 已在运行且健康检查通过的服务自动跳过，不重复启动
#   - 端口被未知进程占用时报错退出，不误杀
#   - PID 记录在 .tmp/flashforge-pids.linux，停止时按 PID + 端口归属双重复核
# =============================================================================

set -uo pipefail

# ---------------------------------------------------------------- 基础路径

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT" || exit 1

AGENT_DIR="$ROOT/agent-core"
# 应用目录：兼容 app-main 与旧目录名 atoms-demo-main
if [ -d "$ROOT/app-main/app" ]; then
  APP_DIR="$ROOT/app-main/app"
elif [ -d "$ROOT/atoms-demo-main/app" ]; then
  APP_DIR="$ROOT/atoms-demo-main/app"
else
  APP_DIR="$ROOT/app-main/app"
fi
BACKEND_DIR="$APP_DIR/backend"
FRONTEND_DIR="$APP_DIR/frontend"
AGENT_ENV="$AGENT_DIR/.env"
APP_ENV="$APP_DIR/.env"
BACKEND_PY="$BACKEND_DIR/.venv/bin/python"

TMP_DIR="$ROOT/.tmp"
LOG_DIR="$TMP_DIR/logs"
PID_FILE="$TMP_DIR/flashforge-pids.linux"

# ---------------------------------------------------------------- 输出

if [ -t 1 ]; then
  C_CYAN=$'\033[36m'; C_GREEN=$'\033[32m'; C_YELLOW=$'\033[33m'
  C_RED=$'\033[31m'; C_DIM=$'\033[2m'; C_OFF=$'\033[0m'
else
  C_CYAN=''; C_GREEN=''; C_YELLOW=''; C_RED=''; C_DIM=''; C_OFF=''
fi

step() { printf '%s[..]%s %s\n' "$C_CYAN" "$C_OFF" "$*"; }
ok()   { printf '%s[OK]%s %s\n' "$C_GREEN" "$C_OFF" "$*"; }
warn() { printf '%s[!!]%s %s\n' "$C_YELLOW" "$C_OFF" "$*"; }
err()  { printf '%s[XX]%s %s\n' "$C_RED" "$C_OFF" "$*" >&2; }
dim()  { printf '%s%s%s\n' "$C_DIM" "$*" "$C_OFF"; }

# ---------------------------------------------------------------- 参数解析

CMD="start"
if [ $# -gt 0 ] && [ "${1#-}" = "$1" ]; then
  CMD="$1"
  shift
fi

SERVICE=""
LOG_SERVICE="all"
SYSTEMD_MODE="system"
FOLLOW=0
RELOAD=0
AGENT_PORT_ARG=""
BACKEND_PORT_ARG=""
FRONTEND_PORT_ARG=""

case "$CMD" in
  logs)
    if [ $# -gt 0 ] && [ "${1#-}" = "$1" ]; then LOG_SERVICE="$1"; shift; fi
    ;;
  run)
    if [ $# -eq 0 ] || [ "${1#-}" != "$1" ]; then
      err "用法: $0 run <agent|backend|frontend>"
      exit 2
    fi
    SERVICE="$1"
    shift
    ;;
  systemd)
    if [ $# -gt 0 ] && [ "${1#-}" = "$1" ]; then SYSTEMD_MODE="$1"; shift; fi
    ;;
esac

while [ $# -gt 0 ]; do
  case "$1" in
    -f|--follow)   FOLLOW=1; shift ;;
    --reload)      RELOAD=1; shift ;;
    --agent-port)    AGENT_PORT_ARG="${2:-}"; shift 2 ;;
    --backend-port)  BACKEND_PORT_ARG="${2:-}"; shift 2 ;;
    --frontend-port) FRONTEND_PORT_ARG="${2:-}"; shift 2 ;;
    -h|--help)     CMD="help"; shift ;;
    *) err "未知参数: $1"; usage; exit 2 ;;
  esac
done

# ---------------------------------------------------------------- .env 解析

# 读取 .env 中某个键的整数值，找不到时返回默认值
read_env_int() {
  local file="$1" key="$2" def="$3" line
  if [ ! -f "$file" ]; then echo "$def"; return; fi
  while IFS= read -r line || [ -n "$line" ]; do
    line="${line%$'\r'}"
    if [[ "$line" =~ ^[[:space:]]*([A-Za-z_][A-Za-z0-9_]*)[[:space:]]*=[[:space:]]*([0-9]+)[[:space:]]*$ ]]; then
      if [ "${BASH_REMATCH[1]}" = "$key" ]; then
        echo "${BASH_REMATCH[2]}"
        return
      fi
    fi
  done < "$file"
  echo "$def"
}

# 把 .env 的键值注入当前 shell（供子进程继承）。后端非 debug 模式不会自己加载 .env
load_env_file() {
  local file="$1" line key val
  [ -f "$file" ] || { warn "未找到环境文件: $file（后端将使用默认配置）"; return; }
  while IFS= read -r line || [ -n "$line" ]; do
    line="${line%$'\r'}"
    [ -z "${line//[[:space:]]/}" ] && continue
    case "$line" in \#*) continue ;; esac
    if [[ "$line" =~ ^[[:space:]]*(export[[:space:]]+)?([A-Za-z_][A-Za-z0-9_]*)[[:space:]]*=[[:space:]]*(.*)$ ]]; then
      key="${BASH_REMATCH[2]}"
      val="${BASH_REMATCH[3]}"
      val="${val%"${val##*[![:space:]]}"}"
      if [[ "$val" =~ ^\"(.*)\"$ ]]; then val="${BASH_REMATCH[1]}"
      elif [[ "$val" =~ ^\'(.*)\'$ ]]; then val="${BASH_REMATCH[1]}"; fi
      export "$key=$val"
    fi
  done < "$file"
}

# ---------------------------------------------------------------- 端口与进程

AGENT_PORT="${AGENT_PORT_ARG:-$(read_env_int "$AGENT_ENV" AGENT_CORE_PORT 4310)}"
BACKEND_PORT="${BACKEND_PORT_ARG:-$(read_env_int "$APP_ENV" PORT 8000)}"
FRONTEND_PORT="${FRONTEND_PORT_ARG:-$(read_env_int "$APP_ENV" VITE_PORT 3000)}"

svc_port() {
  case "$1" in
    agent)    echo "$AGENT_PORT" ;;
    backend)  echo "$BACKEND_PORT" ;;
    frontend) echo "$FRONTEND_PORT" ;;
  esac
}

svc_title() {
  case "$1" in
    agent)    echo "agent-core (SSE)" ;;
    backend)  echo "backend (FastAPI)" ;;
    frontend) echo "frontend (Vite)" ;;
  esac
}

svc_timeout() {
  case "$1" in
    agent)    echo 60 ;;
    backend)  echo 60 ;;
    frontend) echo 90 ;;
  esac
}

# 监听指定端口的 PID 列表（lsof 优先，回退 ss）
PORT_TOOL="none"
if command -v lsof >/dev/null 2>&1; then
  PORT_TOOL="lsof"
elif command -v ss >/dev/null 2>&1; then
  PORT_TOOL="ss"
fi

listen_pids() {
  local port="$1"
  case "$PORT_TOOL" in
    lsof) lsof -nP -ti "tcp:$port" -sTCP:LISTEN 2>/dev/null | sort -u ;;
    ss)   ss -H -ltnp "sport = :$port" 2>/dev/null | grep -o 'pid=[0-9]*' | cut -d= -f2 | sort -u ;;
  esac
}

# 进程是否属于本仓库（cwd 或命令行含仓库路径），防止误杀
pid_belongs_to_repo() {
  local pid="$1" cwd cmdline
  [ -d "/proc/$pid" ] || return 1
  cwd="$(readlink -f "/proc/$pid/cwd" 2>/dev/null || true)"
  if [ -n "$cwd" ] && [[ "$cwd" == "$ROOT"* ]]; then return 0; fi
  cmdline="$(tr '\0' ' ' < "/proc/$pid/cmdline" 2>/dev/null || true)"
  if [ -n "$cmdline" ] && [[ "$cmdline" == *"$ROOT"* ]]; then return 0; fi
  return 1
}

# PID 文件：每行 name port pid pgid started_at
field_of() {
  local name="$1" col="$2"
  [ -f "$PID_FILE" ] || return 0
  awk -v n="$name" -v c="$col" '$1==n { v=$c } END { if (v!="") print v }' "$PID_FILE" 2>/dev/null
}

remove_pid_entry() {
  local name="$1" tmp
  [ -f "$PID_FILE" ] || return 0
  tmp="$PID_FILE.$$"
  awk -v n="$name" '$1!=n' "$PID_FILE" > "$tmp" 2>/dev/null && mv -f "$tmp" "$PID_FILE"
}

# 清理已失效的 PID 记录
prune_pid_file() {
  local tmp="$PID_FILE.tmp" name port pid pgid ts
  [ -f "$PID_FILE" ] || return 0
  : > "$tmp"
  while read -r name port pid pgid ts || [ -n "${name:-}" ]; do
    [ -z "${name:-}" ] && continue
    if [ -n "${pid:-}" ] && kill -0 "$pid" 2>/dev/null; then
      printf '%s %s %s %s %s\n' "$name" "$port" "$pid" "$pgid" "${ts:-0}" >> "$tmp"
    fi
  done < "$PID_FILE"
  mv -f "$tmp" "$PID_FILE"
}

# 取进程组 ID：优先 /proc/<pid>/stat（不依赖 ps 选项支持），回退 ps
pgid_of() {
  local pid="$1" stat rest
  if [ -r "/proc/$pid/stat" ]; then
    stat="$(cat "/proc/$pid/stat" 2>/dev/null || true)"
    if [ -n "$stat" ]; then
      rest="${stat##*) }"
      # rest 依次为 state ppid pgrp ...
      set -- $rest
      if [ -n "${3:-}" ]; then echo "$3"; return 0; fi
    fi
  fi
  ps -o pgid= -p "$pid" 2>/dev/null | tr -d '[:space:]'
}

# 结束整个进程组；PGID 缺失或与自身同组时退化为单进程
kill_group() {
  local pgid="$1" pid="$2" self_pgid i
  self_pgid="$(pgid_of $$)"
  # 只接受合法的正整数 PGID；空/0/1/与本脚本同组一律退化为单进程，避免误杀整组
  if ! [[ "${pgid:-}" =~ ^[1-9][0-9]*$ ]] || [ "$pgid" = "1" ] || [ "$pgid" = "$self_pgid" ]; then
    kill -s TERM -- "$pid" 2>/dev/null || return 1
    for i in {1..20}; do
      kill -0 "$pid" 2>/dev/null || return 0
      sleep 0.25
    done
    kill -s KILL -- "$pid" 2>/dev/null
    return 0
  fi
  kill -s TERM -- "-$pgid" 2>/dev/null || kill -s TERM -- "$pid" 2>/dev/null
  for i in {1..20}; do
    kill -0 -- "-$pgid" 2>/dev/null || return 0
    sleep 0.25
  done
  kill -s KILL -- "-$pgid" 2>/dev/null
  return 0
}

# ---------------------------------------------------------------- 健康检查

HTTP_TOOL="none"
if command -v curl >/dev/null 2>&1; then
  HTTP_TOOL="curl"
elif command -v wget >/dev/null 2>&1; then
  HTTP_TOOL="wget"
fi

fetch() {
  local url="$1"
  case "$HTTP_TOOL" in
    curl) curl -fsS --connect-timeout 2 --max-time 3 "$url" 2>/dev/null ;;
    wget) wget -q -T 3 -t 1 -O - "$url" 2>/dev/null ;;
    *)    return 127 ;;
  esac
}

tcp_open() {
  (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null
}

check_health() {
  local name="$1" port="$2" body=""
  if [ "$HTTP_TOOL" = "none" ]; then
    tcp_open "$port"
    return
  fi
  case "$name" in
    agent)
      body="$(fetch "http://127.0.0.1:$port/health")" || return 1
      [[ "$body" == *"agent-core"* ]]
      ;;
    backend)
      body="$(fetch "http://127.0.0.1:$port/health")" || return 1
      [[ "$body" == *"healthy"* ]]
      ;;
    frontend)
      fetch "http://127.0.0.1:$port/" >/dev/null
      ;;
    *)
      return 1
      ;;
  esac
}

wait_ready() {
  local name="$1" port="$2" timeout="$3" start=$SECONDS
  while [ $((SECONDS - start)) -lt "$timeout" ]; do
    if check_health "$name" "$port"; then return 0; fi
    sleep 0.8
  done
  return 1
}

# ---------------------------------------------------------------- 依赖校验

check_deps() {
  local missing=0 d major
  for d in "$AGENT_DIR" "$BACKEND_DIR" "$FRONTEND_DIR"; do
    if [ ! -d "$d" ]; then err "目录不存在: $d"; missing=1; fi
  done
  [ "$missing" -eq 1 ] && return 1

  if command -v node >/dev/null 2>&1; then
    major="$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)"
    if [ "${major:-0}" -lt 20 ]; then
      warn "node 当前为 $(node -v 2>/dev/null)，agent-core 要求 >= 20"
    fi
  else
    err "未找到 node，请先安装 Node.js 20+"
    missing=1
  fi
  if ! command -v npm >/dev/null 2>&1; then
    err "未找到 npm"
    missing=1
  fi

  if [ ! -x "$AGENT_DIR/node_modules/.bin/tsx" ]; then
    err "agent-core 依赖缺失，请执行: cd agent-core && npm install"
    missing=1
  fi
  if [ ! -x "$FRONTEND_DIR/node_modules/.bin/vite" ]; then
    err "frontend 依赖缺失，请执行: cd ${FRONTEND_DIR#"$ROOT"/} && npm install"
    missing=1
  fi
  if [ ! -x "$BACKEND_PY" ]; then
    err "backend 虚拟环境缺失: $BACKEND_DIR/.venv"
    dim "       创建方式: cd ${BACKEND_DIR#"$ROOT"/} && python3 -m venv .venv && .venv/bin/pip install -r requirements.txt"
    missing=1
  fi
  return "$missing"
}

# ---------------------------------------------------------------- 各服务启动体

run_agent() {
  cd "$AGENT_DIR" || { err "目录不存在: $AGENT_DIR"; exit 1; }
  export AGENT_CORE_PORT="$AGENT_PORT"
  echo "===== agent-core (SSE) :$AGENT_PORT ====="
  exec npm run serve
}

run_backend() {
  cd "$BACKEND_DIR" || { err "目录不存在: $BACKEND_DIR"; exit 1; }
  if [ ! -x "$BACKEND_PY" ]; then err "缺少虚拟环境: $BACKEND_PY"; exit 1; fi

  # 必须在此目录启动：DATABASE_URL 与 logs/ 均为相对 CWD 的路径
  load_env_file "$APP_ENV"
  export IS_LAMBDA=false
  export ENVIRONMENT=dev
  export AGENT_CORE_URL="http://127.0.0.1:$AGENT_PORT"

  echo "===== backend (FastAPI) :$BACKEND_PORT ====="
  if [ "$RELOAD" = "1" ]; then
    exec "$BACKEND_PY" -m uvicorn main:app --host 0.0.0.0 --port "$BACKEND_PORT" \
      --reload --reload-exclude "*.log"
  else
    exec "$BACKEND_PY" -m uvicorn main:app --host 0.0.0.0 --port "$BACKEND_PORT"
  fi
}

run_frontend() {
  cd "$FRONTEND_DIR" || { err "目录不存在: $FRONTEND_DIR"; exit 1; }
  export BACKEND_PORT="$BACKEND_PORT"
  export VITE_PORT="$FRONTEND_PORT"
  echo "===== frontend (Vite) :$FRONTEND_PORT ====="
  # --strictPort：端口被占时直接失败，避免 Vite 私自换端口导致健康检查错位
  exec npm run dev -- --strictPort
}

# ---------------------------------------------------------------- 后台启动

rotate_log() {
  local log="$1" size
  [ -f "$log" ] || return 0
  size="$(wc -c < "$log" 2>/dev/null | tr -d '[:space:]')"
  if [ -n "$size" ] && [ "$size" -gt 10485760 ]; then
    mv -f "$log" "$log.1"
  fi
}

# 以独立进程组后台启动：$1=服务名 $2=日志 $3..=启动函数
launch() {
  local name="$1" log="$2" port pgid
  shift 2
  port="$(svc_port "$name")"

  rotate_log "$log"
  set -m
  ( trap '' HUP; "$@" ) >>"$log" 2>&1 </dev/null &
  local pid=$!
  set +m

  pgid="$(pgid_of "$pid")"
  [ -z "$pgid" ] && pgid="$pid"

  remove_pid_entry "$name"
  printf '%s %s %s %s %s\n' "$name" "$port" "$pid" "$pgid" "$(date +%s)" >> "$PID_FILE"
  step "$name 已拉起（PID $pid，日志 $log）"
}

# ---------------------------------------------------------------- start

cmd_start() {
  echo ""
  echo "===== Atoms Demo 启动脚本（Linux 后台常驻） ====="
  echo "仓库目录: $ROOT"
  echo "端口配置: agent-core=$AGENT_PORT  backend=$BACKEND_PORT  frontend=$FRONTEND_PORT"
  echo "日志目录: $LOG_DIR"
  echo ""
  if [ "$HTTP_TOOL" = "none" ]; then
    warn "未找到 curl/wget，健康检查退化为端口连通性检测"
  fi
  if [ "$PORT_TOOL" = "none" ]; then
    warn "未找到 lsof/ss，端口占用检测不可用（建议安装 iproute2 或 lsof）"
  fi

  check_deps || exit 1

  mkdir -p "$LOG_DIR"
  touch "$PID_FILE"
  prune_pid_file

  local order=(agent backend frontend)
  local name port pids t
  local -A SKIP=()

  # 1. 预检端口：健康则跳过，未知占用则报错
  for name in "${order[@]}"; do
    port="$(svc_port "$name")"
    pids="$(listen_pids "$port" | tr '\n' ' ' | sed 's/[[:space:]]*$//')"
    [ -z "$pids" ] && continue
    if check_health "$name" "$port"; then
      ok "$(svc_title "$name") 已在运行（端口 $port，PID $pids），跳过"
      SKIP["$name"]=1
      remove_pid_entry "$name"
      # PGID 记为 "-"：外部已启动的进程不猜进程组，停止时只按 PID / 端口兜底处理
      printf '%s %s %s - %s\n' "$name" "$port" "$(echo "$pids" | awk '{print $1}')" "$(date +%s)" >> "$PID_FILE"
    else
      err "端口 $port 已被进程 $pids 占用，且健康检查未通过"
      dim "       处理方式：结束该进程，或先执行 ./start-flashforge.sh stop，或换端口 --${name}-port"
      exit 1
    fi
  done

  # 2. 按依赖顺序启动：agent-core -> backend -> frontend
  for name in "${order[@]}"; do
    if [ -n "${SKIP[$name]:-}" ]; then continue; fi
    port="$(svc_port "$name")"
    t="$(svc_timeout "$name")"

    case "$name" in
      agent)    launch "$name" "$LOG_DIR/agent.log" run_agent ;;
      backend)  launch "$name" "$LOG_DIR/backend.log" run_backend ;;
      frontend) launch "$name" "$LOG_DIR/frontend.log" run_frontend ;;
    esac

    step "等待 $(svc_title "$name") 就绪（最长 $t 秒）..."
    if wait_ready "$name" "$port" "$t"; then
      ok "$(svc_title "$name") 已就绪（端口 $port）"
    else
      err "$(svc_title "$name") 未能按时就绪"
      dim "       日志：$LOG_DIR/$name.log"
      tail -n 30 "$LOG_DIR/$name.log" 2>/dev/null | sed 's/^/       /'
      exit 1
    fi
  done

  # 3. 汇总
  echo ""
  ok "===== 全部服务已就绪 ====="
  echo "  前端页面   : http://localhost:$FRONTEND_PORT"
  echo "  后端 API   : http://localhost:$BACKEND_PORT  (文档 /docs)"
  echo "  Agent Core : http://127.0.0.1:$AGENT_PORT   (健康检查 /health)"
  echo ""
  dim "  查看日志: ./start-flashforge.sh logs backend -f"
  dim "  停止服务: ./start-flashforge.sh stop"
  dim "  进程守护: ./start-flashforge.sh systemd（生成 systemd unit，崩溃自动重启）"
  echo ""
}

# ---------------------------------------------------------------- stop

cmd_stop() {
  echo ""
  echo "===== 停止 Atoms Demo 服务 ====="
  echo ""

  local order=(frontend backend agent)
  local name port pid pgid lp killed

  for name in "${order[@]}"; do
    port="$(svc_port "$name")"
    killed=0

    pid="$(field_of "$name" 3)"
    pgid="$(field_of "$name" 4)"
    if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then
      step "$name：停止进程组（PID $pid，PGID ${pgid:-$pid}）"
      kill_group "$pgid" "$pid" && killed=1
    fi

    # 兜底：按端口找残留，且仅当进程属于本仓库时才结束
    for lp in $(listen_pids "$port"); do
      if pid_belongs_to_repo "$lp"; then
        step "$name：停止端口 $port 上的残留进程（PID $lp）"
        kill_group "$(pgid_of "$lp")" "$lp" && killed=1
      else
        warn "$name：端口 $port 被外部进程（PID $lp）占用，已跳过（不会误杀）"
      fi
    done

    remove_pid_entry "$name"
    [ "$killed" -eq 0 ] && ok "$name：未发现运行中的服务"
  done

  # 等待端口释放
  local all_free=1 waited
  for name in frontend backend agent; do
    port="$(svc_port "$name")"
    [ -z "$(listen_pids "$port")" ] && continue
    waited=0
    while [ "$waited" -lt 20 ] && [ -n "$(listen_pids "$port")" ]; do
      sleep 0.5
      waited=$((waited + 1))
    done
    [ -n "$(listen_pids "$port")" ] && { warn "端口 $port 仍被占用（可能为外部进程）"; all_free=0; }
  done

  if [ "$all_free" -eq 1 ] && { [ ! -s "$PID_FILE" ] || ! grep -q . "$PID_FILE"; }; then
    rm -f "$PID_FILE"
  fi

  echo ""
  if [ "$all_free" -eq 1 ]; then ok "全部服务已停止"; else warn "部分端口未释放，请检查上方提示"; fi
  echo ""
}

# ---------------------------------------------------------------- status

cmd_status() {
  local name port pid pgid alive health
  printf '\n%-10s %-6s %-8s %-10s %-8s %s\n' NAME PORT PID ALIVE HEALTH LOG
  for name in agent backend frontend; do
    port="$(svc_port "$name")"
    pid="$(field_of "$name" 3)"
    pgid="$(field_of "$name" 4)"

    if [ -z "$pid" ] || ! kill -0 "$pid" 2>/dev/null; then
      pid="$(listen_pids "$port" | head -n1)"
      if [ -n "$pid" ]; then alive="yes(port)"; else alive="no"; fi
    else
      alive="yes"
    fi
    if check_health "$name" "$port"; then health="ok"; else health="down"; fi

    printf '%-10s %-6s %-8s %-10s %-8s %s\n' \
      "$name" "$port" "${pid:--}" "$alive" "$health" "$LOG_DIR/$name.log"
  done
  echo ""
  if [ -f "$PID_FILE" ] && grep -q . "$PID_FILE" 2>/dev/null; then
    dim "PID 记录: $PID_FILE"
    sed 's/^/  /' "$PID_FILE"
    echo ""
  fi
}

# ---------------------------------------------------------------- logs

cmd_logs() {
  local names=()
  case "$LOG_SERVICE" in
    agent|backend|frontend) names=("$LOG_SERVICE") ;;
    all) names=(agent backend frontend) ;;
    *) err "未知服务: $LOG_SERVICE（可选 agent|backend|frontend|all）"; exit 2 ;;
  esac

  local name log tailed=0
  for name in "${names[@]}"; do
    log="$LOG_DIR/$name.log"
    [ -f "$log" ] || { warn "日志尚不存在: $log"; continue; }
    if [ "$FOLLOW" = "1" ] && [ "$tailed" -eq 0 ]; then
      echo "==> $log <=="
      exec tail -n 80 -f "$log"
    fi
    echo "==> $log (末 80 行) <=="
    tail -n 80 "$log"
    tailed=$((tailed + 1))
  done
}

# ---------------------------------------------------------------- run（前台）

cmd_run() {
  case "$SERVICE" in
    agent)    run_agent ;;
    backend)  run_backend ;;
    frontend) run_frontend ;;
    *) err "未知服务: $SERVICE（可选 agent|backend|frontend）"; exit 2 ;;
  esac
}

# ---------------------------------------------------------------- systemd

cmd_systemd() {
  local out="$ROOT/.tmp/systemd"
  local npm_bin node_bin node_dir run_user wanted
  mkdir -p "$out"

  npm_bin="$(command -v npm || true)"
  node_bin="$(command -v node || true)"
  if [ -z "$node_bin" ] || [ -z "$npm_bin" ]; then
    err "未找到 node/npm，无法生成 systemd unit"
    exit 1
  fi
  node_dir="$(dirname "$node_bin")"
  run_user="$(id -un)"

  if [ "$SYSTEMD_MODE" = "user" ]; then
    wanted="default.target"
  else
    wanted="multi-user.target"
  fi

  local units=(agent backend frontend)
  local name desc unit_file
  for name in "${units[@]}"; do
    desc="$(svc_title "$name")"
    unit_file="$out/flashforge-$name.service"
    cat > "$unit_file" <<EOF
[Unit]
Description=FlashForge $desc
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=$run_user
WorkingDirectory=$ROOT
Environment=PATH=$node_dir:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
ExecStart=/bin/bash "$ROOT/start-flashforge.sh" run $name --agent-port $AGENT_PORT --backend-port $BACKEND_PORT --frontend-port $FRONTEND_PORT
Restart=always
RestartSec=3
TimeoutStopSec=20
KillMode=control-group
SyslogIdentifier=flashforge-$name

[Install]
WantedBy=$wanted
EOF
    ok "已生成 $unit_file"
  done

  echo ""
  dim "  以上 unit 使用前台 run 模式，由 systemd 负责崩溃重启与开机自启。"
  dim "  日志查看: journalctl -u flashforge-backend -f"
  echo ""
  if [ "$SYSTEMD_MODE" = "user" ]; then
    echo "安装（用户级，无需 root）："
    echo "  mkdir -p ~/.config/systemd/user"
    echo "  cp $out/flashforge-*.service ~/.config/systemd/user/"
    echo "  systemctl --user daemon-reload"
    echo "  systemctl --user enable --now flashforge-agent flashforge-backend flashforge-frontend"
    echo "  loginctl enable-linger $run_user   # 允许未登录时保持运行"
  else
    echo "安装（系统级）："
    echo "  sudo cp $out/flashforge-*.service /etc/systemd/system/"
    echo "  sudo systemctl daemon-reload"
    echo "  sudo systemctl enable --now flashforge-agent flashforge-backend flashforge-frontend"
  fi
  echo ""
  dim "  注意：systemd 与 ./start-flashforge.sh start 二选一，不要同时使用，否则会抢端口。"
  echo ""
}

# ---------------------------------------------------------------- help

usage() {
  cat <<'EOF'

FlashForge Linux 启动脚本（后台常驻）

用法:
  ./start-flashforge.sh [start] [选项]        启动全部服务（后台）
  ./start-flashforge.sh stop                  停止全部服务
  ./start-flashforge.sh restart [选项]        重启
  ./start-flashforge.sh status                查看状态与健康
  ./start-flashforge.sh logs [服务] [-f]      查看日志（agent|backend|frontend|all）
  ./start-flashforge.sh run <服务>            前台运行（调试 / systemd）
  ./start-flashforge.sh systemd [user]        生成 systemd unit

选项:
  --reload                后端开启 uvicorn 热重载（默认关闭，适合常驻）
  --agent-port N          agent-core 端口（默认 4310）
  --backend-port N        后端端口（默认 8000）
  --frontend-port N       前端端口（默认 3000）
  -f, --follow            logs 子命令跟踪输出
  -h, --help              显示帮助

EOF
}

# ---------------------------------------------------------------- 入口

case "$CMD" in
  start)   cmd_start ;;
  stop)    cmd_stop ;;
  restart) cmd_stop; cmd_start ;;
  status)  cmd_status ;;
  logs)    cmd_logs ;;
  run)     cmd_run ;;
  systemd) cmd_systemd ;;
  help|-h|--help) usage ;;
  *)
    err "未知命令: $CMD"
    usage
    exit 2
    ;;
esac
