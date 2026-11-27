import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { Boxes, Home, Layers, Sparkles, Settings2, Users2, LogIn, LogOut, Loader2, Rocket, PanelLeftClose, PanelLeftOpen, Pencil } from 'lucide-react';
import { useEffect, useState } from 'react';
import Logo from '@/components/brand/Logo';
import { useSession } from '@/contexts/SessionContext';
import ThemeSwitcher from '@/components/theme/ThemeSwitcher';
import RenameProjectDialog from '@/components/workbench/RenameProjectDialog';
import { useProjectStore } from '@/hooks/useProjectStore';
import { relativeTime, STORE_EVENT } from '@/lib/store';
import type { Project } from '@/lib/types';
import { cn } from '@/lib/utils';

const NAV = [
  { to: '/', label: '工作台', icon: Home, end: true },
  { to: '/templates', label: '模板', icon: Layers },
  { to: '/published', label: '我的发布', icon: Rocket },
  { to: '/community', label: '社区', icon: Users2 },
];

interface SidebarProps {
  onNavigate?: () => void;
  /** Icon-only mode for the collapsed desktop rail. */
  compact?: boolean;
  /** Provided only by the desktop rail; mobile drawer stays expanded. */
  onToggleRail?: () => void;
}

export default function Sidebar({ onNavigate, compact = false, onToggleRail }: SidebarProps) {
  const [projects, setProjects] = useState<Project[]>([]);
  /** 正在重命名的项目；为 null 时弹层不展示 */
  const [renaming, setRenaming] = useState<Project | null>(null);
  const location = useLocation();
  const navigate = useNavigate();
  const { user, loading, logout } = useSession();
  const { store, ready, scopeKey } = useProjectStore();

  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    const sync = () => {
      store
        .list()
        .then((list) => {
          if (!cancelled) setProjects(list.slice(0, 5));
        })
        .catch(() => {
          if (!cancelled) setProjects([]);
        });
    };
    sync();
    window.addEventListener(STORE_EVENT, sync);
    return () => {
      cancelled = true;
      window.removeEventListener(STORE_EVENT, sync);
    };
  }, [store, ready, scopeKey, location.pathname]);

  function handleAuth() {
    onNavigate?.();
    if (user) {
      logout();
      navigate('/');
    } else {
      navigate('/login');
    }
  }

  return (
    <aside className="flex h-full w-full flex-col bg-rail">
      <div
        className={cn(
          'flex h-[60px] shrink-0 items-center justify-between px-4',
          compact && 'justify-center gap-0.5 px-1',
        )}
      >
        <button
          type="button"
          onClick={() => {
            navigate('/');
            onNavigate?.();
          }}
          title="返回工作台"
          className="rounded-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/70 focus-visible:ring-offset-2 focus-visible:ring-offset-rail"
        >
          <Logo iconOnly={compact} size={compact ? 24 : undefined} />
        </button>
        {compact && onToggleRail && (
          <button
            type="button"
            onClick={onToggleRail}
            aria-label="展开侧边栏"
            title="展开侧边栏"
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
          >
            <PanelLeftOpen className="h-3.5 w-3.5" strokeWidth={1.8} />
          </button>
        )}
        {!compact && (
          <div className="flex items-center gap-1.5">
            <span className="rounded border border-primary/25 bg-primary/10 px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-wider text-primary">
              beta
            </span>
            {onToggleRail && (
              <button
                type="button"
                onClick={onToggleRail}
                aria-label="收起侧边栏"
                title="收起侧边栏"
                className="flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
              >
                <PanelLeftClose className="h-4 w-4" strokeWidth={1.8} />
              </button>
            )}
          </div>
        )}
      </div>

      <div className={cn('pb-2', compact ? 'px-2' : 'px-3')}>
        <button
          type="button"
          onClick={() => {
            navigate('/');
            onNavigate?.();
          }}
          title="新建应用"
          className={cn(
            'flex w-full items-center justify-center gap-1.5 rounded-lg border border-border bg-secondary/60 text-[12.5px] font-medium text-foreground transition-colors duration-150 hover:border-border/80 hover:bg-accent',
            compact ? 'px-0 py-2' : 'px-3 py-2',
          )}
        >
          <Sparkles className="h-3.5 w-3.5 text-primary" strokeWidth={2} />
          {!compact && '新建应用'}
        </button>
      </div>

      <nav aria-label="主导航" className="px-2 py-2">
        <ul className="space-y-0.5">
          {NAV.map((item) => (
            <li key={item.to}>
              <NavLink
                to={item.to}
                end={item.end}
                onClick={onNavigate}
                title={item.label}
                className={({ isActive }) =>
                  cn(
                    'group relative flex items-center gap-2.5 rounded-md px-2.5 py-[7px] text-[12.5px] transition-colors duration-150',
                    compact && 'justify-center px-0 py-2.5',
                    isActive
                      ? 'bg-secondary text-foreground'
                      : 'text-muted-foreground hover:bg-secondary/60 hover:text-foreground',
                  )
                }
              >
                {({ isActive }) => (
                  <>
                    {isActive && (
                      <span className="absolute left-0 top-1/2 h-4 w-[2px] -translate-y-1/2 rounded-r bg-primary" />
                    )}
                    <item.icon className="h-3.5 w-3.5 shrink-0" strokeWidth={1.8} />
                    {!compact && <span>{item.label}</span>}
                  </>
                )}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>

      <div className={cn('mt-1 min-h-0 flex-1 overflow-y-auto pb-2', compact ? 'px-1' : 'px-2')}>
        {!compact && (
          <p className="px-2.5 pb-1.5 pt-2 text-[10px] font-medium uppercase tracking-[0.14em] text-muted-foreground/70">
            最近项目
          </p>
        )}
        {projects.length === 0 ? (
          !compact && (
            <p className="px-2.5 py-2 text-[11.5px] leading-relaxed text-muted-foreground/70">
              还没有项目，描述一个想法开始构建。
            </p>
          )
        ) : (
          <ul className={cn('space-y-0.5', compact && 'flex flex-col items-center gap-1 pt-2')}>
            {projects.map((project) => {
              const base = `/project/${project.id}`;
              const active = location.pathname === base || location.pathname.startsWith(`${base}/`);
              return (
                <li key={project.id} className="group relative">
                  <button
                    type="button"
                    onClick={() => {
                      navigate(`/project/${project.id}`);
                      onNavigate?.();
                    }}
                    title={project.name}
                    aria-label={`项目：${project.name}`}
                    className={cn(
                      'flex w-full items-center gap-2 rounded-md text-left transition-colors duration-150',
                      compact
                        ? cn('h-7 w-7 justify-center px-0', active ? 'bg-secondary' : 'hover:bg-secondary/60')
                        : cn(
                            'px-2.5 py-[6px] pr-7 text-[12px]',
                            active
                              ? 'bg-secondary text-foreground'
                              : 'text-muted-foreground hover:bg-secondary/60 hover:text-foreground',
                          ),
                    )}
                  >
                    <span
                      className={cn('shrink-0 rounded-full', compact ? 'h-2 w-2' : 'h-1.5 w-1.5')}
                      style={{ background: project.accent }}
                    />
                    {!compact && (
                      <>
                        <span className="min-w-0 flex-1 truncate">{project.name}</span>
                        <span className="shrink-0 font-mono text-[9px] text-muted-foreground/50 transition-opacity duration-150 group-hover:opacity-0">
                          {relativeTime(project.updatedAt).replace('前', '')}
                        </span>
                      </>
                    )}
                  </button>
                  {!compact && (
                    <button
                      type="button"
                      onClick={() => setRenaming(project)}
                      aria-label={`重命名项目 ${project.name}`}
                      title="重命名"
                      className="pointer-events-none absolute right-1 top-1/2 z-10 flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded text-muted-foreground/70 opacity-0 transition-opacity duration-150 hover:bg-accent hover:text-foreground focus-visible:pointer-events-auto focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/70 group-hover:pointer-events-auto group-hover:opacity-100"
                    >
                      <Pencil className="h-3 w-3" strokeWidth={1.8} />
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div className={cn('shrink-0 border-t border-border py-2', compact ? 'px-1' : 'px-2')}>
        <NavLink
          to="/usage"
          onClick={onNavigate}
          title="设置与用量"
          className={cn(
            'flex items-center gap-2.5 rounded-md py-[7px] text-[12px] text-muted-foreground transition-colors hover:bg-secondary/60 hover:text-foreground',
            compact ? 'justify-center px-0' : 'px-2.5',
          )}
        >
          <Settings2 className="h-3.5 w-3.5" strokeWidth={1.8} />
          {!compact && '设置与用量'}
        </NavLink>
        {!compact && (
          <div className="mt-1 flex items-center justify-between px-2.5 py-1">
            <span className="text-[12px] text-muted-foreground">配色</span>
            <ThemeSwitcher compact />
          </div>
        )}
        {loading ? (
          <div
            className={cn(
              'mt-1 flex items-center rounded-md',
              compact ? 'justify-center py-1.5' : 'gap-2 px-2.5 py-1.5',
            )}
          >
            <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-secondary">
              <Loader2 className="h-3 w-3 animate-spin text-muted-foreground" />
            </div>
            {!compact && (
              <p className="font-mono text-[9.5px] leading-tight text-muted-foreground/60">
                正在确认登录状态…
              </p>
            )}
          </div>
        ) : user && compact ? (
          <button
            type="button"
            onClick={handleAuth}
            title="退出登录"
            aria-label="退出登录"
            className="mt-1 flex w-full items-center justify-center rounded-md py-1.5"
          >
            <span className="flex h-6 w-6 items-center justify-center rounded-md bg-primary/15 font-mono text-[10px] font-semibold uppercase text-primary">
              {user.username.slice(0, 1)}
            </span>
          </button>
        ) : user ? (
          <div className="mt-1 rounded-md px-1.5 py-1">
            <div className="flex items-center gap-2 px-1">
              <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-primary/15 font-mono text-[10px] font-semibold uppercase text-primary">
                {user.username.slice(0, 1)}
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-[11.5px] font-medium leading-tight">
                  {user.username}
                </p>
                <p className="truncate font-mono text-[9px] leading-tight text-muted-foreground/60">
                  用户名账号
                </p>
              </div>
              <span className="shrink-0 rounded border border-emerald-400/25 bg-emerald-400/[0.08] px-1 py-[1px] font-mono text-[8px] uppercase tracking-wider text-emerald-600 dark:text-emerald-400/90">
                已登录
              </span>
            </div>
            <button
              type="button"
              onClick={handleAuth}
              className="mt-1.5 flex w-full items-center gap-2 rounded-md px-2 py-[5px] text-[11.5px] text-muted-foreground transition-colors hover:bg-secondary/60 hover:text-foreground disabled:opacity-50"
            >
              <LogOut className="h-3.5 w-3.5" strokeWidth={1.8} />
              退出登录
            </button>
          </div>
        ) : compact ? (
          <button
            type="button"
            onClick={handleAuth}
            title="登录"
            aria-label="登录"
            className="mt-1 flex w-full items-center justify-center rounded-md py-1.5 text-muted-foreground transition-colors hover:bg-secondary/60 hover:text-foreground"
          >
            <LogIn className="h-3.5 w-3.5" strokeWidth={2.2} />
          </button>
        ) : (
          <div className="mt-1 rounded-md px-1.5 py-1">
            <div className="flex items-center gap-2 px-1">
              <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-secondary font-mono text-[10px] text-muted-foreground">
                <Boxes className="h-3 w-3" strokeWidth={1.8} />
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-[11.5px] font-medium leading-tight">访客模式</p>
                <p className="truncate font-mono text-[9px] leading-tight text-muted-foreground/60">
                  登录后保存到账号
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={handleAuth}
              className="mt-1.5 flex w-full items-center justify-center gap-1.5 rounded-md bg-primary px-2 py-[6px] text-[11.5px] font-semibold text-primary-foreground transition-colors hover:bg-primary-hover disabled:opacity-60"
            >
              <LogIn className="h-3.5 w-3.5" strokeWidth={2.2} />
              登录
            </button>
          </div>
        )}
      </div>

      <RenameProjectDialog
        project={renaming}
        onCancel={() => setRenaming(null)}
        onRenamed={(next) => setProjects((prev) => prev.map((item) => (item.id === next.id ? next : item)))}
      />
    </aside>
  );
}