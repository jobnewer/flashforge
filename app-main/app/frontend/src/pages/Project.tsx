import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowUpRight,
  Check,
  ChevronRight,
  Code2,
  Copy,
  Files,
  History,
  Loader2,
  MessageSquare,
  PanelLeftClose,
  PanelLeftOpen,
  Monitor,
  Pencil,
  Rocket,
  Smartphone,
  Square,
  Trash2,
} from 'lucide-react';
import AgentMarkdown from '@/components/chat/AgentMarkdown';
import AgentProcess from '@/components/chat/AgentProcess';
import AppShell from '@/components/layout/AppShell';
import AppPreview from '@/components/previews/AppPreview';
import PublishDialog from '@/components/publish/PublishDialog';
import PreviewBanner from '@/components/version/PreviewBanner';
import RestoreConfirmDialog from '@/components/version/RestoreConfirmDialog';
import VersionHistorySheet from '@/components/version/VersionHistorySheet';
import RenameProjectDialog from '@/components/workbench/RenameProjectDialog';
import StatusPill from '@/components/workbench/StatusPill';
import { toast } from 'sonner';
import { useProjectStore } from '@/hooks/useProjectStore';
import { useStoredFlag } from '@/hooks/useStoredFlag';
import { useStreamText } from '@/hooks/useStreamText';
import { useProjectVersions } from '@/hooks/useProjectVersions';
import { usePublishedSite } from '@/hooks/usePublishedSite';
import { applyToolEnd, buildSrcDoc, cancelAgentRun, runAgentStream, toolStartToStep } from '@/lib/agent';
import { copyText } from '@/lib/clipboard';
import { isNarrationEcho } from '@/lib/narration';
import { VERSION_COPY, accentFromFiles } from '@/lib/projectVersions';
import { formatDateTime, STORE_EVENT } from '@/lib/store';
import {
  KIND_LABEL,
  MODELS,
  type BuildStep,
  type ChatMessage,
  type Project as ProjectModel,
  type ProjectFile,
  type ProjectVersion,
} from '@/lib/types';
import { cn } from '@/lib/utils';

type WorkspaceTab = 'preview' | 'files';
type MobilePane = 'chat' | 'workspace';
/** 运行状态机（技术方案 §3.2）：idle → running → cancelling → idle */
type RunPhase = 'idle' | 'running' | 'cancelling';

const EMPTY_FILES: ProjectFile[] = [];

const WORKSPACE_TABS: { id: WorkspaceTab; label: string; icon: typeof Monitor }[] = [
  { id: 'preview', label: '预览', icon: Monitor },
  { id: 'files', label: '文件', icon: Code2 },
];

export default function Project() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const [project, setProject] = useState<ProjectModel | null>(null);
  const [tab, setTab] = useState<WorkspaceTab>('preview');
  const [mobilePane, setMobilePane] = useState<MobilePane>('chat');
  const [chatCollapsed, setChatCollapsed] = useStoredFlag('atomforge.project-chat-collapsed');
  const [filesCollapsed, setFilesCollapsed] = useStoredFlag('atomforge.project-files-collapsed');
  const [device, setDevice] = useState<'desktop' | 'mobile'>('desktop');
  const [activeFile, setActiveFile] = useState(0);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [draft, setDraft] = useState('');
  const [runPhase, setRunPhase] = useState<RunPhase>('idle');
  /** 运行中（running）或收尾中（cancelling）：聊天区展示本轮的实时过程与流式正文 */
  const busy = runPhase !== 'idle';
  /** 取消后聊天区的灰色提示（§3.1），空串不渲染 */
  const [cancelNotice, setCancelNotice] = useState('');
  /** 本轮过程：tool_start / tool_end 事件驱动的步骤流（与 Build 页同一套 BuildStep） */
  const [liveSteps, setLiveSteps] = useState<BuildStep[]>([]);
  /** 本轮正文：text 增量按 80ms 窗口节流刷新，done 后由服务端回写的消息接替 */
  const {
    text: liveText,
    reset: resetLiveText,
    append: appendLiveText,
    take: takeLiveText,
  } = useStreamText();
  const [copiedId, setCopiedId] = useState('');
  const chatEndRef = useRef<HTMLDivElement>(null);
  const chatScrollRef = useRef<HTMLDivElement>(null);
  const stepStartedAtRef = useRef<Record<string, number>>({});
  /** 本地流的 abort 句柄：停止按钮、卸载清理共用 */
  const abortRef = useRef<AbortController | null>(null);
  /** done 帧已到达；异常分支必须按 done > 取消 > error 的顺序判断（§4.6） */
  const terminalRef = useRef<'' | 'done'>('');
  /** 函数式读取终态：避免 TS 对 ref.current 的赋值收窄导致与 'done' 比较被判为不可能 */
  const reachedDone = () => terminalRef.current === 'done';
  /** 取消端点返回的权威用量，用于「已消耗 xx tokens」弱提示 */
  const cancelledUsageRef = useRef(0);
  /** 轮次序号：停止后立刻再发时忽略上一轮 cancel 的迟到响应，避免旧提示串到新一轮 */
  const runSeqRef = useRef(0);
  const { store, ready, scopeKey, signedIn } = useProjectStore();
  const [loaded, setLoaded] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [searchParams, setSearchParams] = useSearchParams();
  const [publishOpen, setPublishOpen] = useState(false);
  const [versionsOpen, setVersionsOpen] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [restoreTarget, setRestoreTarget] = useState<ProjectVersion | null>(null);
  const published = usePublishedSite(project);
  /** 版本历史：提交人由后端按登录用户记录，前端只读展示 */
  const versionHistory = useProjectVersions(project);

  /** 预览历史版本时切换到快照数据源；只读，不写回项目（§7.3） */
  const versionPreview = versionHistory.preview;
  const activeFiles = versionPreview?.files ?? project?.files ?? EMPTY_FILES;

  /** 真实产物（非空）走 srcdoc 内联预览；演示项目保留原组件 */
  const srcDoc = useMemo(() => buildSrcDoc(activeFiles), [activeFiles]);
  /**
   * 旧网关把整轮旁白写进正文：命中回声的消息不渲染正文，只留过程折叠块（见 lib/narration.ts）。
   * v2 起正文由 agent-core 的收尾总结轮产出，不再做启发式判定，避免把结论误判成旁白。
   */
  const narrationEchoIds = useMemo(() => {
    const ids = new Set<string>();
    for (const message of project?.messages ?? []) {
      if (message.role !== 'assistant' || message.v) continue;
      if (isNarrationEcho(message.content, message.steps)) ids.add(message.id);
    }
    return ids;
  }, [project?.messages]);
  /** 快照预览按该版本的主题色渲染，演示项目才能看出差异 */
  const activeAccent = useMemo(
    () => accentFromFiles(activeFiles, project?.accent ?? '#F0B429'),
    [activeFiles, project?.accent],
  );

  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    setLoaded(false);
    store
      .get(id)
      .then((found) => {
        if (!cancelled) setProject(found ?? null);
      })
      .catch((error: Error) => {
        if (cancelled) return;
        setProject(null);
        toast.error(error.message);
      })
      .finally(() => {
        if (cancelled) return;
        setActiveFile(0);
        setLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, [id, store, ready, scopeKey]);

  /** 流式输出只在用户贴着底部时自动跟随，避免用户上翻查看历史时被强行拽走 */
  useEffect(() => {
    const container = chatScrollRef.current;
    if (!container) return;
    const distance = container.scrollHeight - container.scrollTop - container.clientHeight;
    if (distance < 160) chatEndRef.current?.scrollIntoView({ block: 'nearest' });
  }, [project?.messages.length, busy, cancelNotice, liveSteps.length, liveText.length]);

  /** 卸载（切换路由）时中止本地流：沿用"断开即取消"链路，不弹 toast（§3.4） */
  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  /** 支持 /project/:id?publish=1 深链自动打开发布对话框（管理页「管理」入口）。 */
  useEffect(() => {
    if (!project) return;
    if (searchParams.get('publish') !== '1') return;
    setPublishOpen(true);
    const next = new URLSearchParams(searchParams);
    next.delete('publish');
    setSearchParams(next, { replace: true });
  }, [project, searchParams, setSearchParams]);

  /** 支持 /project/:id?versions=1 深链自动打开版本历史侧栏（§7.2）。 */
  useEffect(() => {
    if (!project) return;
    if (searchParams.get('versions') !== '1') return;
    setVersionsOpen(true);
    const next = new URLSearchParams(searchParams);
    next.delete('versions');
    setSearchParams(next, { replace: true });
  }, [project, searchParams, setSearchParams]);

  // 切换预览版本后重置文件视图选中项
  useEffect(() => {
    setActiveFile(0);
  }, [versionPreview?.version]);

  async function handleDelete() {
    if (!project) return;
    setDeleting(true);
    try {
      await store.remove(project.id);
      navigate('/');
    } catch (error) {
      toast.error((error as Error).message);
      setDeleting(false);
    }
  }

  /**
   * 关闭侧栏：恢复中不允许关闭。
   * 预览状态保持——选中的历史版本继续留在预览区渲染（顶部有提示条可「返回当前」），
   * 只有主动「返回当前」、恢复版本或发起新一轮迭代才退出预览。
   */
  function closeVersionsSheet() {
    if (versionHistory.restoring) return;
    setVersionsOpen(false);
    setRestoreTarget(null);
  }

  /** 点「预览」进入只读快照；再点同一行「退出预览」回到当前态 */
  function handleVersionPreview(version: number) {
    if (versionHistory.preview?.version === version) {
      versionHistory.closePreview();
      return;
    }
    void versionHistory.openPreview(version).catch((error: Error) => {
      toast.error(error.message || '版本快照加载失败');
    });
  }

  /** 确认恢复：用快照覆盖当前草稿（UI 侧只更新本地项目状态，不触碰发布域） */
  async function handleRestoreConfirm() {
    if (!restoreTarget) return;
    const target = restoreTarget;
    try {
      const restored = await versionHistory.restore(target.version);
      if (!restored) return;
      setProject(restored);
      setRestoreTarget(null);
      window.dispatchEvent(new Event(STORE_EVENT));
      toast.success(VERSION_COPY.restoreSuccess(target.version), { duration: 7000 });
    } catch (error) {
      toast.error((error as Error).message || '恢复失败，请稍后重试');
    }
  }

  /** 取消提示文案（§3.3）：有真实用量时合并展示，说明 token 照实计入 */
  function cancelCopy(usage?: number): string {
    const base = '已取消本轮生成，未保存的改动不会生效';
    if (!usage || usage <= 0) return base;
    return `${base} · 本轮已消耗 ${usage.toLocaleString()} tokens，已计入用量（不影响下次发送）`;
  }

  /** 停止当前 run：先本地 abort（立即生效），再并行调取消端点做权威确认（§4.6） */
  function stopRun() {
    if (!project || runPhase !== 'running') return;
    setRunPhase('cancelling');
    abortRef.current?.abort();
    const projectId = project.id;
    const seq = runSeqRef.current;
    // cancelling 超过 3s 未收敛自动回 idle，避免停止按钮卡死（§3.1）
    window.setTimeout(() => {
      setRunPhase((prev) => (prev === 'cancelling' ? 'idle' : prev));
    }, 3200);
    void cancelAgentRun(projectId)
      .then((result) => {
        // 新一轮已开始：上一轮的取消响应作废
        if (runSeqRef.current !== seq) return;
        // 竞态：取消到达时服务端已跨过提交判定点 → 按"已完成"处理（§4.6）
        if (result.reason === 'finished') {
          terminalRef.current = 'done';
          setCancelNotice('');
          toast.message('任务刚好已完成，已为你刷新结果');
          void store.get(projectId).then((fresh) => {
            if (fresh) setProject(fresh);
            window.dispatchEvent(new Event(STORE_EVENT));
          });
          return;
        }
        const tokens = result.usage?.totalTokens ?? 0;
        if (tokens > 0) {
          cancelledUsageRef.current = tokens;
          setCancelNotice(cancelCopy(tokens));
          toast.message(`本轮已消耗 ${tokens.toLocaleString()} tokens，已计入用量`);
        }
      })
      .catch(() => {
        // 取消 API 失败但本地已停：不暴露技术错误（§3.3）；新一轮已开始时静默
        if (runSeqRef.current !== seq) return;
        setCancelNotice('已停止本轮生成（本地生效）');
      });
  }

  async function sendFollowUp(event: React.FormEvent) {
    event.preventDefault();
    if (!project || !draft.trim() || runPhase !== 'idle') return;
    // 新一轮迭代开始时自动退出预览，避免新旧数据混显（§7.3）
    versionHistory.closePreview();
    const previous = project;
    const text = draft.trim();
    runSeqRef.current += 1;
    setDraft('');
    setRunPhase('running');
    setLiveSteps([]);
    resetLiveText();
    stepStartedAtRef.current = {};
    setCancelNotice('');
    terminalRef.current = '';
    cancelledUsageRef.current = 0;

    // 乐观展示：先本地插入 user 消息；真实分支 done 后由服务端回写的数据整体覆盖
    const withUser: ProjectModel = {
      ...previous,
      messages: [
        ...previous.messages,
        { id: `local_${Date.now()}`, role: 'user', content: text, at: Date.now() },
      ],
      updatedAt: Date.now(),
    };
    setProject(withUser);

    // 访客分支保留本地模拟回复（无服务端会话）
    if (!signedIn) {
      await new Promise((resolve) => window.setTimeout(resolve, 900));
      const reply: ProjectModel = {
        ...withUser,
        messages: [
          ...withUser.messages,
          {
            id: `m${Date.now()}a`,
            role: 'assistant',
            content: `已记录这条调整：${text}。当前版本中「${KIND_LABEL[withUser.kind]}」的主要交互已经可运行，你可以在右侧预览里直接操作验证。需要我继续补充页面或调整配色吗？`,
            at: Date.now(),
          },
        ],
        updatedAt: Date.now(),
      };
      try {
        setProject(await store.save(reply));
      } catch (error) {
        setProject(previous);
        setDraft(text);
        toast.error((error as Error).message);
      } finally {
        setRunPhase('idle');
      }
      return;
    }

    // 登录分支：真实 Agent 事件流，done 后重取项目刷新预览；取消与失败走不同收尾
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      let failure = '';
      let cancelledFrame = false;
      let frameUsage = 0;
      await runAgentStream(previous.id, text, {
        model: previous.model,
        signal: controller.signal,
        onEvent: (event) => {
          if (event.type === 'tool_start') {
            stepStartedAtRef.current[event.id] = Date.now();
            const step = toolStartToStep(event);
            // 旁白归属：网关随 tool_start 注入 note；旧网关缺失时用本地缓冲兜底（D2）
            const pending = takeLiveText().trim();
            setLiveSteps((prev) => [...prev, step.note || !pending ? step : { ...step, note: pending }]);
          } else if (event.type === 'tool_end') {
            setLiveSteps((prev) => applyToolEnd(prev, event, stepStartedAtRef.current[event.id]));
          } else if (event.type === 'text') {
            appendLiveText(event.text);
          } else if (event.type === 'done') {
            terminalRef.current = 'done';
          } else if (event.type === 'error') {
            // 取消帧可能是本标签点停止，也可能是别的标签取消了本项目（多标签，§3.4）
            if (event.message === '运行已被取消') {
              cancelledFrame = true;
              frameUsage = event.usage?.totalTokens ?? 0;
            } else {
              failure = event.message;
            }
          }
        },
      });
      // 竞态判断顺序写死：done > 取消 > error（§4.6）
      if (reachedDone()) {
        const fresh = await store.get(previous.id);
        if (fresh) setProject(fresh);
        window.dispatchEvent(new Event(STORE_EVENT));
        return;
      }
      if (cancelledFrame) {
        // 未点停止的一侧静默收敛：不弹 error，只留灰色提示（§3.4）
        setCancelNotice(cancelCopy(frameUsage || cancelledUsageRef.current));
        return;
      }
      if (failure) throw new Error(failure);
    } catch (error) {
      // 异常分支同样按 done > 取消 > error 判断，避免把"已完成"渲染成"已取消"
      if (reachedDone()) {
        const fresh = await store.get(previous.id);
        if (fresh) setProject(fresh);
        window.dispatchEvent(new Event(STORE_EVENT));
        return;
      }
      if ((error as Error).name === 'AgentCancelledError') {
        // 取消分支：保留用户消息、不回填草稿、不弹 error（§4.6）
        setCancelNotice(cancelCopy(cancelledUsageRef.current));
        toast.message('已取消本轮生成，未保存的改动不会生效');
        return;
      }
      setProject(previous);
      setDraft(text);
      toast.error((error as Error).message);
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      setRunPhase('idle');
      // 回写后的消息已经带着过程与正文，实时态必须同步清空，避免两套内容并存
      setLiveSteps([]);
      resetLiveText();
    }
  }

  /** 复制助手回复（沿用 Markdown 原文，便于贴到文档或工单） */
  async function copyMessage(message: ChatMessage) {
    const ok = await copyText(message.content);
    if (!ok) {
      toast.error('复制失败，请手动选择文本');
      return;
    }
    setCopiedId(message.id);
    window.setTimeout(() => setCopiedId((current) => (current === message.id ? '' : current)), 1600);
  }

  if (!loaded) {
    return (
      <AppShell>
        <div className="mx-auto max-w-[720px] px-6 py-20">
          <p className="font-mono text-[11px] text-muted-foreground">正在加载项目…</p>
        </div>
      </AppShell>
    );
  }

  if (!project) {
    return (
      <AppShell>
        <div className="mx-auto max-w-[720px] px-6 py-20">
          <p className="font-mono text-[10.5px] uppercase tracking-[0.16em] text-muted-foreground/70">
            404
          </p>
          <h1 className="mt-2 font-display text-[22px] font-semibold">项目不存在</h1>
          <p className="mt-2 text-[13px] text-muted-foreground">
            该项目可能已被删除，或者链接已失效。
          </p>
          <button
            type="button"
            onClick={() => navigate('/')}
            className="mt-5 flex items-center gap-1.5 rounded-md bg-primary px-3.5 py-2 text-[12.5px] font-semibold text-primary-foreground hover:bg-primary-hover"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> 返回工作台
          </button>
        </div>
      </AppShell>
    );
  }

  const file = activeFiles[activeFile] ?? activeFiles[0];

  return (
    <AppShell>
      <div className="flex h-[calc(100vh-48px)] flex-col lg:h-screen">
        <header className="flex shrink-0 items-center gap-3 border-b border-border px-4 py-2.5">
          <div className="flex min-w-0 flex-1 items-center gap-1.5 text-[12px] text-muted-foreground">
            <button
              type="button"
              onClick={() => navigate('/')}
              className="shrink-0 transition-colors hover:text-foreground"
            >
              工作台
            </button>
            <ChevronRight className="h-3 w-3 shrink-0 text-muted-foreground/40" />
            <h1 className="truncate font-display text-[14px] font-semibold text-foreground">
              {project.name}
            </h1>
            <button
              type="button"
              onClick={() => setRenaming(true)}
              aria-label={`重命名项目 ${project.name}`}
              title="重命名"
              className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-muted-foreground/60 transition-colors hover:bg-secondary hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/70"
            >
              <Pencil className="h-3 w-3" strokeWidth={1.8} />
            </button>
            <StatusPill tone="success" label="已构建" />
            {published.site && (
              <StatusPill
                tone={
                  published.site.status === 'active'
                    ? published.site.hasUnpublishedChanges
                      ? 'running'
                      : 'success'
                    : 'idle'
                }
                label={
                  published.site.status === 'active'
                    ? `已发布 v${published.site.currentVersion}${published.site.hasUnpublishedChanges ? ' · 有更新' : ''}`
                    : '已下线'
                }
              />
            )}
            <span className="hidden items-center gap-1.5 rounded border border-border bg-secondary/50 px-1.5 py-0.5 text-[10.5px] md:inline-flex">
              <span className="h-1.5 w-1.5 rounded-full" style={{ background: project.accent }} />
              {KIND_LABEL[project.kind]}
            </span>
            <span className="hidden font-mono text-[10.5px] xl:inline">
              {MODELS.find((m) => m.id === project.model)?.name ?? MODELS[0].name} · 更新于{' '}
              {formatDateTime(project.updatedAt)}
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => setPublishOpen(true)}
              className="flex h-[30px] items-center gap-1.5 rounded-md bg-primary px-2.5 text-[11.5px] font-semibold text-primary-foreground transition-colors hover:bg-primary-hover"
            >
              <Rocket className="h-3 w-3" strokeWidth={2} />
              <span className="hidden sm:inline">{published.site ? '管理发布' : '发布'}</span>
            </button>
            <button
              type="button"
              onClick={() => setVersionsOpen(true)}
              aria-label="历史版本"
              className="flex h-[30px] items-center gap-1.5 rounded-md border border-border bg-secondary/50 px-2.5 text-[11.5px] transition-colors hover:bg-accent"
            >
              <History className="h-3 w-3" strokeWidth={2} />
              <span className="hidden sm:inline">历史版本</span>
            </button>
            <button
              type="button"
              onClick={() => navigate(`/project/${project.id}/preview`)}
              className="flex items-center gap-1.5 rounded-md border border-border bg-secondary/50 px-2.5 py-1.5 text-[11.5px] transition-colors hover:bg-accent"
            >
              <ArrowUpRight className="h-3 w-3" strokeWidth={2} />
              <span className="hidden sm:inline">全屏预览</span>
            </button>
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              aria-label="删除项目"
              className="flex h-[30px] w-[30px] items-center justify-center rounded-md border border-border text-muted-foreground transition-colors hover:border-destructive/40 hover:text-destructive"
            >
              <Trash2 className="h-3.5 w-3.5" strokeWidth={1.8} />
            </button>
          </div>
        </header>

        <div role="tablist" aria-label="切换面板" className="flex shrink-0 border-b border-border lg:hidden">
          {(
            [
              { id: 'chat', label: '对话', icon: MessageSquare },
              { id: 'workspace', label: '预览与文件', icon: Monitor },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              role="tab"
              aria-selected={mobilePane === item.id}
              onClick={() => setMobilePane(item.id)}
              className={cn(
                'flex flex-1 items-center justify-center gap-1.5 border-b-2 py-2 text-[12px] transition-colors',
                mobilePane === item.id
                  ? 'border-primary text-foreground'
                  : 'border-transparent text-muted-foreground',
              )}
            >
              <item.icon className="h-3.5 w-3.5" strokeWidth={1.8} />
              {item.label}
            </button>
          ))}
        </div>

        <div
          className={cn(
            'grid min-h-0 flex-1 grid-cols-1',
            !chatCollapsed && 'lg:grid-cols-[minmax(340px,420px)_1fr]',
          )}
        >
          {/* Left: conversation */}
          <section
            aria-label="对话"
            className={cn(
              'min-h-0 flex-col border-border bg-surface',
              chatCollapsed ? 'lg:hidden' : 'lg:flex lg:border-r',
              mobilePane === 'chat' ? 'flex' : 'hidden',
            )}
          >
            <div className="flex shrink-0 items-center justify-between border-b border-border px-4 py-2.5">
              <span className="flex items-center gap-1.5 text-[12px] font-medium">
                <MessageSquare className="h-3.5 w-3.5 text-primary" strokeWidth={1.8} />
                对话
              </span>
              <span className="flex items-center gap-2">
                <span className="font-mono text-[10px] text-muted-foreground/60">
                  {project.messages.length} 条消息
                </span>
              </span>
            </div>

            <div ref={chatScrollRef} className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
              <div className="space-y-4">
                <div className="rounded-[12px] border border-border bg-card/60 p-3">
                  <p className="label-xs">初始需求</p>
                  <p className="mt-1.5 text-[12.5px] leading-relaxed text-muted-foreground">
                    {project.prompt}
                  </p>
                </div>

                {project.messages.map((message) =>
                  message.role === 'user' ? (
                    <div key={message.id} className="flex flex-row-reverse gap-2">
                      <div className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-secondary font-mono text-[10px] text-muted-foreground">
                        A
                      </div>
                      <div className="max-w-[85%] rounded-[12px] border border-border bg-secondary/50 px-3 py-2">
                        <p className="whitespace-pre-wrap text-[12.5px] leading-[1.7] text-foreground/90">
                          {message.content}
                        </p>
                        <p className="mt-1 font-mono text-[9px] text-muted-foreground/50">
                          {formatDateTime(message.at)}
                        </p>
                      </div>
                    </div>
                  ) : (
                    <div key={message.id} className="group flex gap-2">
                      <div className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-primary/15 font-mono text-[10px] text-primary">
                        ◈
                      </div>
                      <div className="min-w-0 flex-1 rounded-[12px] border border-border bg-card px-3 py-2.5">
                        {/* 过程默认收起，正文在前：与 Claude / Cursor 的「过程可折叠 + 结论优先」一致 */}
                        {message.steps && message.steps.length > 0 && (
                          <AgentProcess
                            steps={message.steps}
                            narration={narrationEchoIds.has(message.id) ? message.content : undefined}
                            className="mb-2"
                          />
                        )}
                        {/* 历史轮次兜底：旧网关把整轮旁白写进正文，命中回声时只保留过程，不再重复展示 */}
                        {narrationEchoIds.has(message.id) ? null : message.content ? (
                          <AgentMarkdown text={message.content} />
                        ) : (
                          <p className="text-[12px] text-muted-foreground">本轮没有文字输出。</p>
                        )}
                        <div className="mt-1.5 flex items-center gap-2">
                          <p className="font-mono text-[9px] text-muted-foreground/50">
                            {formatDateTime(message.at)}
                          </p>
                          <button
                            type="button"
                            onClick={() => void copyMessage(message)}
                            aria-label="复制这条回复"
                            title="复制回复"
                            className="ml-auto flex h-5 w-5 items-center justify-center rounded text-muted-foreground/45 opacity-0 transition-opacity hover:bg-secondary hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100"
                          >
                            {copiedId === message.id ? (
                              <Check className="h-3 w-3" strokeWidth={2.4} />
                            ) : (
                              <Copy className="h-3 w-3" strokeWidth={2} />
                            )}
                          </button>
                        </div>
                      </div>
                    </div>
                  ),
                )}

                {busy && (
                  <div className="flex gap-2">
                    <div className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-primary/15 font-mono text-[10px] text-primary">
                      ◈
                    </div>
                    <div className="min-w-0 flex-1 rounded-[12px] border border-border bg-card px-3 py-2.5">
                      {liveSteps.length > 0 ? (
                        <AgentProcess
                          steps={liveSteps}
                          running={runPhase === 'running'}
                          className="mb-2"
                        />
                      ) : (
                        <p className="flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
                          <Loader2 className="h-3 w-3 animate-spin" strokeWidth={2.2} />
                          {runPhase === 'cancelling' ? '正在停止…' : '正在分析需求…'}
                        </p>
                      )}
                      {liveText && (
                        <div className="mt-2">
                          <AgentMarkdown text={liveText} />
                          <span className="ml-0.5 inline-block h-[10px] w-[2px] translate-y-[1px] animate-pulse bg-primary/60 align-middle" />
                        </div>
                      )}
                    </div>
                  </div>
                )}
                {cancelNotice && (
                  <div className="flex gap-2">
                    <div className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-secondary font-mono text-[10px] text-muted-foreground">
                      ◈
                    </div>
                    <div className="max-w-[85%] rounded-[12px] border border-border bg-secondary/40 px-3 py-2">
                      <p className="text-[12px] leading-relaxed text-muted-foreground">{cancelNotice}</p>
                    </div>
                  </div>
                )}
                <div ref={chatEndRef} />
              </div>
            </div>

            <form onSubmit={sendFollowUp} className="shrink-0 border-t border-border p-3">
              <div className="flex items-end gap-2 rounded-[12px] border border-border bg-card px-3 py-2 focus-within:border-primary/45">
                <textarea
                  value={draft}
                  onChange={(event) => setDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && !event.shiftKey) {
                      event.preventDefault();
                      sendFollowUp(event);
                    }
                  }}
                  rows={2}
                  aria-label="继续提出修改"
                  placeholder="继续描述要调整的地方，例如：把配色换成暖灰，并增加一个详情页…"
                  className="max-h-32 min-h-[40px] w-full resize-none bg-transparent text-[12.5px] leading-relaxed placeholder:text-muted-foreground/55 focus-visible:outline-none"
                />
                {runPhase === 'running' ? (
                  <button
                    type="button"
                    onClick={stopRun}
                    aria-label="停止当前任务"
                    title="停止当前任务"
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-border bg-secondary text-foreground transition-colors hover:border-destructive/40 hover:text-destructive"
                  >
                    <Square className="h-2.5 w-2.5 fill-current" strokeWidth={0} />
                  </button>
                ) : (
                  <button
                    type="submit"
                    disabled={runPhase === 'cancelling' || !draft.trim()}
                    aria-label={runPhase === 'cancelling' ? '停止中…' : '发送修改要求'}
                    title={runPhase === 'cancelling' ? '停止中…' : undefined}
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground transition-colors hover:bg-primary-hover disabled:bg-primary/30 disabled:text-primary-foreground/50"
                  >
                    {runPhase === 'cancelling' ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <ArrowUpRight className="h-3.5 w-3.5" strokeWidth={2.2} />
                    )}
                  </button>
                )}
              </div>
            </form>
          </section>

          {/* Right: preview & files */}
          <section
            aria-label="预览与文件"
            className={cn(
              'min-h-0 min-w-0 flex-col lg:flex',
              mobilePane === 'workspace' ? 'flex' : 'hidden',
            )}
          >
            {versionPreview && (
              <PreviewBanner version={versionPreview.version} onExit={versionHistory.closePreview} />
            )}
            <div className="flex shrink-0 items-center gap-1 border-b border-border px-3">
              <button
                type="button"
                onClick={() => setChatCollapsed(!chatCollapsed)}
                aria-label={chatCollapsed ? '展开对话栏' : '收起对话栏'}
                aria-pressed={chatCollapsed}
                title={chatCollapsed ? '展开对话栏' : '收起对话栏'}
                className="hidden h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground lg:flex"
              >
                {chatCollapsed ? (
                  <PanelLeftOpen className="h-3.5 w-3.5" strokeWidth={1.8} />
                ) : (
                  <PanelLeftClose className="h-3.5 w-3.5" strokeWidth={1.8} />
                )}
              </button>
              <div role="tablist" aria-label="工作区视图" className="flex items-center gap-1">
                {WORKSPACE_TABS.map((item) => (
                  <button
                    key={item.id}
                    role="tab"
                    aria-selected={tab === item.id}
                    onClick={() => setTab(item.id)}
                    className={cn(
                      'flex items-center gap-1.5 border-b-2 px-2.5 py-2.5 text-[12px] transition-colors',
                      tab === item.id
                        ? 'border-primary text-foreground'
                        : 'border-transparent text-muted-foreground hover:text-foreground',
                    )}
                  >
                    <item.icon className="h-3.5 w-3.5" strokeWidth={1.8} />
                    {item.label}
                    {item.id === 'files' && (
                      <span className="font-mono text-[9px] text-muted-foreground/60">
                        {activeFiles.length}
                      </span>
                    )}
                  </button>
                ))}
              </div>

              {tab === 'files' && (
                <button
                  type="button"
                  onClick={() => setFilesCollapsed(!filesCollapsed)}
                  aria-label={filesCollapsed ? '展开文件列表' : '收起文件列表'}
                  aria-pressed={filesCollapsed}
                  title={filesCollapsed ? '展开文件列表' : '收起文件列表'}
                  className="ml-auto hidden h-7 w-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground md:flex"
                >
                  <Files className="h-3.5 w-3.5" strokeWidth={1.8} />
                </button>
              )}

              {tab === 'preview' && (
                <div className="ml-auto flex items-center gap-0.5 rounded-md border border-border bg-secondary/40 p-0.5">
                  <button
                    type="button"
                    aria-label="桌面宽度预览"
                    aria-pressed={device === 'desktop'}
                    onClick={() => setDevice('desktop')}
                    className={cn(
                      'flex h-6 w-6 items-center justify-center rounded',
                      device === 'desktop' ? 'bg-accent text-foreground' : 'text-muted-foreground',
                    )}
                  >
                    <Monitor className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    aria-label="移动端宽度预览"
                    aria-pressed={device === 'mobile'}
                    onClick={() => setDevice('mobile')}
                    className={cn(
                      'flex h-6 w-6 items-center justify-center rounded',
                      device === 'mobile' ? 'bg-accent text-foreground' : 'text-muted-foreground',
                    )}
                  >
                    <Smartphone className="h-3 w-3" />
                  </button>
                </div>
              )}
            </div>

            {tab === 'preview' && (
              <div className="flex min-h-0 flex-1 flex-col p-3">
                <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-[12px] border border-border bg-canvas">
                  <div className="flex shrink-0 items-center gap-2 border-b border-border px-3 py-2">
                    <div className="flex gap-1">
                      <span className="h-2 w-2 rounded-full bg-chrome-dot" />
                      <span className="h-2 w-2 rounded-full bg-chrome-dot" />
                      <span className="h-2 w-2 rounded-full bg-chrome-dot" />
                    </div>
                    <div className="mx-auto flex max-w-[320px] flex-1 items-center justify-center rounded border border-border/70 bg-secondary/30 px-2 py-0.5">
                      <span className="truncate font-mono text-[9.5px] text-muted-foreground/70">
                        {project.name.toLowerCase().replace(/\s+/g, '-')}.atomforge.app
                      </span>
                    </div>
                    {versionPreview ? (
                      <StatusPill tone="info" label={`v${versionPreview.version} 快照`} />
                    ) : (
                      <StatusPill tone="running" label="live" />
                    )}
                  </div>
                  <div className="flex min-h-0 flex-1 justify-center overflow-auto bg-canvas-deep p-3">
                    {srcDoc ? (
                      <iframe
                        title={project.name}
                        srcDoc={srcDoc}
                        sandbox="allow-scripts"
                        className={cn(
                          'h-full overflow-hidden rounded-lg border border-border bg-white transition-[width] duration-300 ease-workbench',
                          device === 'desktop' ? 'w-full' : 'w-[390px] max-w-full',
                        )}
                        style={{ minHeight: 420 }}
                      />
                    ) : (
                      <div
                        className={cn(
                          'h-full overflow-hidden rounded-lg border border-border bg-black transition-[width] duration-300 ease-workbench',
                          device === 'desktop' ? 'w-full' : 'w-[390px] max-w-full',
                        )}
                        style={{ minHeight: 420 }}
                      >
                        <AppPreview kind={project.kind} name={project.name} accent={activeAccent} />
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {tab === 'files' && (
              <div
                className={cn(
                  'grid min-h-0 flex-1 grid-cols-1',
                  !filesCollapsed && 'md:grid-cols-[220px_1fr]',
                )}
              >
                <aside
                  className={cn(
                    'min-h-0 overflow-y-auto border-b border-border md:border-b-0 md:border-r',
                    filesCollapsed && 'md:hidden',
                  )}
                >
                  <p className="label-xs px-4 pb-2 pt-3">项目文件</p>
                  <ul className="pb-3">
                    {activeFiles.map((item, index) => (
                      <li key={item.path}>
                        <button
                          type="button"
                          onClick={() => setActiveFile(index)}
                          className={cn(
                            'flex w-full items-center gap-2 px-4 py-1.5 text-left font-mono text-[11.5px] transition-colors',
                            index === activeFile
                              ? 'bg-secondary text-foreground'
                              : 'text-muted-foreground hover:bg-secondary/50 hover:text-foreground',
                          )}
                        >
                          <Code2 className="h-3 w-3 shrink-0 opacity-60" strokeWidth={1.8} />
                          <span className="truncate">{item.path.replace('src/', '')}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </aside>

                <div className="flex min-h-0 min-w-0 flex-col">
                  <div className="flex shrink-0 items-center justify-between border-b border-border px-4 py-2.5">
                    <span className="truncate font-mono text-[11px] text-muted-foreground">{file?.path}</span>
                    <span className="font-mono text-[10px] text-muted-foreground/55">{file?.language}</span>
                  </div>
                  <pre className="min-h-0 flex-1 overflow-auto px-4 py-3 font-mono text-[11.5px] leading-[1.75] text-foreground/85">
                    <code>{file?.content}</code>
                  </pre>
                </div>
              </div>
            )}
          </section>
        </div>
      </div>

      {publishOpen && (
        <PublishDialog
          project={project}
          open={publishOpen}
          onClose={() => setPublishOpen(false)}
          onProjectUpdated={setProject}
        />
      )}

      <VersionHistorySheet
        open={versionsOpen}
        onClose={closeVersionsSheet}
        versions={versionHistory.versions}
        loading={versionHistory.loading}
        error={versionHistory.error}
        onRetry={() => void versionHistory.refresh()}
        previewingVersion={versionPreview?.version ?? null}
        previewLoadingVersion={versionHistory.previewLoadingVersion}
        onPreview={handleVersionPreview}
        onExitPreview={versionHistory.closePreview}
        onRestore={setRestoreTarget}
        agentRunning={runPhase !== 'idle'}
        restoring={versionHistory.restoring}
      />

      <RestoreConfirmDialog
        target={restoreTarget}
        busy={versionHistory.restoring}
        onCancel={() => {
          if (!versionHistory.restoring) setRestoreTarget(null);
        }}
        onConfirm={() => void handleRestoreConfirm()}
      />

      <RenameProjectDialog
        project={renaming ? project : null}
        onCancel={() => setRenaming(false)}
        onRenamed={setProject}
      />

      {confirmDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <button
            type="button"
            aria-label="取消删除"
            onClick={() => setConfirmDelete(false)}
            className="absolute inset-0 bg-black/70"
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-title"
            className="relative w-full max-w-[380px] rounded-[14px] border border-border bg-surface-2 p-5 shadow-overlay"
          >
            <h2 id="delete-title" className="text-[14px] font-semibold">
              删除「{project.name}」？
            </h2>
            <p className="mt-1.5 text-[12px] leading-relaxed text-muted-foreground">
              项目与生成的代码文件将从你的工作区永久移除，此操作不可撤销。
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDelete(false)}
                className="rounded-md border border-border px-3 py-1.5 text-[12px] transition-colors hover:bg-secondary"
              >
                取消
              </button>
              <button
                type="button"
                onClick={handleDelete}
                disabled={deleting}
                className="rounded-md bg-destructive px-3 py-1.5 text-[12px] font-semibold text-destructive-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
              >
                {deleting ? '删除中…' : '删除项目'}
              </button>
            </div>
          </div>
        </div>
      )}
    </AppShell>
  );
}
