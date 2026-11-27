# FlashForge（闪搭）

FlashForge 是一个 **AI 应用生成平台**原型：用户用自然语言描述想要的应用，AI Agent 会在独立工作区中通过工具调用实际编写 HTML / CSS / JS 代码，前端实时预览结果，并支持版本管理与发布分享。

项目由两部分组成：

| 模块 | 定位 | 技术栈 |
|---|---|---|
| [`agent-core`](agent-core/) | 智能体内核：ReAct 循环 + 8 个文件/命令工具 + SSE 事件流 | Node.js ≥ 20、TypeScript、Vercel AI SDK、Zod |
| [`app-main`](app-main/) | 应用平台：账户、工作台、项目工作区、版本、发布、博客 | 前端 React + Vite + Tailwind；后端 FastAPI + SQLAlchemy + Alembic |

## 功能特性

- **对话式生成**：在工作台输入提示词，Agent 边思考边写文件，过程通过 SSE 实时推送到前端
- **项目工作区**：左侧对话、右侧预览/文件双视图，支持全屏预览与文件浏览
- **模板与示例**：内置看板、店铺、落地页、游戏、习惯追踪等演示模板，可一键回填提示词
- **账户体系**：用户名/密码注册登录，JWT 会话；访客项目保存在浏览器本地，登录用户项目按用户隔离存储
- **版本与发布**：项目草稿快照、版本历史、回滚与公开站点发布
- **博客**：文章列表/详情、Markdown 渲染与静态预渲染
- **主题**：浅色 / 深色 / 跟随系统三种模式
- **工程化**：Agent 运行日志落盘 + 密钥脱敏，工作区级并发锁，单测 / 契约测试 / 场景测试

## 架构总览

```text
┌──────────────┐   REST /api/*      ┌─────────────────────┐
│  浏览器 SPA   │ ─────────────────► │  FastAPI 后端 :8000  │──► SQLite / PostgreSQL
│ React + Vite │ ◄───── SSE ─────── │  (auth/project/…)   │     (项目、版本、发布数据)
└──────┬───────┘                    └──────────┬──────────┘
       │                                       │ HTTP + SSE 转发
       │ 预览 workspace 文件                     ▼
       │                            ┌─────────────────────┐
       └──────────────────────────► │ agent-core :4310    │──► DeepSeek API（OpenAI 兼容协议）
                                    │ ReAct + 8 tools     │
                                    └──────────┬──────────┘
                                               │ 读写
                                               ▼
                                    workspaces/<项目id>/  (运行时工作区，不入库)
```

- `agent-core` 每轮 run 在独立工作区目录内执行工具（读写文件、grep、列目录、执行命令、维护 todo），同一工作区同时只允许一个 run
- 后端负责鉴权、快照下发与数据持久化，SSE 事件经后端转发给前端
- 运行时工作区、日志与数据库文件均被 `.gitignore` 排除，不入库

## 目录结构

```text
flashforge/
├── agent-core/                  # 智能体内核（Node/TS）
│   ├── src/
│   │   ├── agent/               # ReAct 循环、上下文、事件 schema、提示词
│   │   ├── tools/               # 8 个工具：read/write/append/edit_file、grep、
│   │   │                        #   list_files、run_command、update_todos
│   │   ├── util/                # 日志、路径安全、脱敏、工作区同步
│   │   └── server.ts            # HTTP 服务：/health、/run(SSE)、/workspace/{id}/files
│   ├── test/                    # unit / contract / scenario 测试
│   └── scripts/                 # smoke、verify-sse 脚本
├── app-main/
│   ├── app/
│   │   ├── backend/             # FastAPI：routers/ services/ models/ alembic/
│   │   ├── frontend/            # React SPA：pages/ components/ templates/ blog
│   │   └── .env.example         # 后端配置模板（复制为 app-main/app/.env）
│   ├── assets/images/           # 首页视觉候选图（DESIGN.md 选型依据）
│   ├── DESIGN.md                # 设计规范（配色/排版/组件/动效）
│   └── .wiki.md                 # 前端模块与文件清单
├── start-flashforge.sh          # Linux 后台一键启动/停止脚本（见下文）
└── README.md
```

## 快速开始

### 前置要求

- Node.js ≥ 20、npm
- Python ≥ 3.10、pip
- 一个 [DeepSeek API Key](https://platform.deepseek.com)
- Bash 环境（Linux / macOS / WSL / Git Bash）——`*.sh` 脚本需要；手动启动命令跨平台可用

### 1. 启动 agent-core（AI 内核，端口 4310）

```bash
cd agent-core
npm install
cp .env.example .env        # 填入 DEEPSEEK_API_KEY
npm run serve               # 或 npm run dev（等同）；健康检查 GET /health
```

### 2. 启动 FastAPI 后端（端口 8000）

```bash
cd app-main/app/backend
python -m venv .venv
source .venv/bin/activate           # Windows: .venv\Scripts\activate
pip install -r requirements.txt

cp ../.env.example ../.env          # 配置模板在 app-main/app/.env
# 必改：JWT_SECRET_KEY（openssl rand -hex 32 生成）

alembic upgrade head                # 初始化数据库表（默认 SQLite）
uvicorn main:app --host 0.0.0.0 --port 8000   # 须在本目录启动（DATABASE_URL 为相对路径）
```

### 3. 启动前端（端口 3000）

```bash
cd app-main/app/frontend
npm install
npm run dev                 # http://localhost:3000
```

浏览器打开 `http://localhost:3000` 即可使用；后端 API 文档在 `http://localhost:8000/docs`。

### 一键脚本（Linux / WSL）

仓库根目录的 `start-flashforge.sh` 负责按 `agent-core → backend → frontend` 顺序后台启动，并带健康检查、端口占用检测、PID 与进程组管理：

```bash
./start-flashforge.sh            # 后台启动全部服务
./start-flashforge.sh status     # 查看状态与健康检查
./start-flashforge.sh logs backend -f   # 跟踪日志
./start-flashforge.sh stop       # 停止全部服务
./start-flashforge.sh systemd    # 生成 systemd unit（崩溃自愈 + 开机自启）
```

使用前确保三处依赖已安装：`agent-core` 与 `frontend` 的 `node_modules`、`backend` 的 `.venv`。

## 配置说明

两个环境模板，复制后粘贴真实值，真实 `.env` 已被 `.gitignore` 排除，切勿提交：

| 文件 | 关键变量 | 说明 |
|---|---|---|
| `agent-core/.env` | `DEEPSEEK_API_KEY`、`DEEPSEEK_BASE_URL`、`MODEL_ATOM_*`、`AGENT_CORE_PORT`、`AGENT_WORKSPACES_ROOT`、`AGENT_LOG_*` | 模型接入、服务端口、工作区根目录、日志级别/轮转/脱敏策略 |
| `app-main/app/.env` | `DATABASE_URL`、`JWT_SECRET_KEY`、`PORT`、`VITE_PORT`、`AGENT_CORE_URL`、`PUBLIC_SITE_ORIGIN`、`MAIN_SITE_ORIGIN` | 数据库（SQLite/Postgres）、鉴权密钥、端口、Agent 地址、发布站点同源判定 |

## 测试与检查

```bash
# agent-core
cd agent-core
npx vitest run              # unit + contract + scenario
npm run typecheck
npm run smoke               # 冒烟检查
npm run verify-sse          # SSE 端到端验证

# backend
cd app-main/app/backend
pytest

# frontend
cd app-main/app/frontend
npm test
npm run typecheck
npm run lint
```

## 界面设计(参考)

设计方向为「夜间工作坊」：近黑画布 + 单一琥珀色信号，把「描述 → 构建」的输入框作为页面唯一焦点。完整规范（颜色 token、字体、间距、组件状态、动效与无障碍要求）见 [`app-main/DESIGN.md`](app-main/DESIGN.md)。

![首页视觉方案](app-main/assets/images/homepage-candidate-1.png)

## 安全说明

- 所有 `.env`、运行时数据库（`*.db`）、日志、`workspaces/*` 工作区数据均不入库
- Agent 日志对密钥做脱敏处理（`agent-core/src/util/redact.ts`）
- 工作区文件读写经过路径安全校验，限制在会话工作区内
- 生产环境请通过部署侧注入密钥，不要依赖仓库内任何文件分发

## 更多文档

- [`app-main/DESIGN.md`](app-main/DESIGN.md) —— 设计规范
- [`app-main/.wiki.md`](app-main/.wiki.md) —— 前端模块与文件清单
- [`app-main/.atoms/ARCHITECTURE.md`](app-main/.atoms/ARCHITECTURE.md) / [`ATOMS.md`](app-main/.atoms/ATOMS.md) —— 架构拆解与任务进度
