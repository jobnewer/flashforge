import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft, Eye, EyeOff, Loader2 } from 'lucide-react';
import Logo from '@/components/brand/Logo';
import ThemeSwitcher from '@/components/theme/ThemeSwitcher';
import { useSession } from '@/contexts/SessionContext';
import { cn } from '@/lib/utils';

type Mode = 'login' | 'register';

const USERNAME_PATTERN = /^[A-Za-z0-9_\u4e00-\u9fa5]{3,24}$/;

export default function Login() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { user, loading, login, register } = useSession();
  const [mode, setMode] = useState<Mode>(params.get('mode') === 'register' ? 'register' : 'login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  /** 发布等流程通过 ?next= 带回原页面；只接受站内绝对路径。 */
  const rawNext = params.get('next');
  const nextPath = rawNext && rawNext.startsWith('/') && !rawNext.startsWith('//') ? rawNext : '/';

  useEffect(() => {
    if (!loading && user) navigate(nextPath, { replace: true });
  }, [loading, user, navigate, nextPath]);

  function switchMode(next: Mode) {
    setMode(next);
    setError('');
    setConfirm('');
  }

  function validate(): string {
    const name = username.trim();
    if (!name) return '请输入用户名';
    if (!password) return '请输入密码';
    if (mode === 'register') {
      if (!USERNAME_PATTERN.test(name)) return '用户名需为 3-24 位，只能包含字母、数字、下划线或中文';
      if (password.length < 6 || password.length > 64) return '密码长度需为 6-64 位';
      if (password !== confirm) return '两次输入的密码不一致';
    }
    return '';
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    const problem = validate();
    if (problem) {
      setError(problem);
      return;
    }
    setError('');
    setSubmitting(true);
    try {
      if (mode === 'login') await login(username.trim(), password);
      else await register(username.trim(), password);
      navigate(nextPath, { replace: true });
    } catch (submitError) {
      setError((submitError as Error).message);
    } finally {
      setSubmitting(false);
    }
  }

  const inputClass =
    'h-11 w-full rounded-[10px] border border-input bg-background px-3 text-[14px] text-foreground placeholder:text-muted-foreground/60 transition-colors focus:border-primary/60 focus:outline-none focus:ring-2 focus:ring-primary/20';

  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <header className="flex h-14 items-center justify-between px-5 sm:px-8">
        <button
          type="button"
          onClick={() => navigate('/')}
          className="flex items-center gap-1.5 rounded-md px-2 py-1 text-[12.5px] text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          返回主页
        </button>
        <ThemeSwitcher compact />
      </header>

      <main className="flex flex-1 items-center justify-center px-5 pb-16">
        <div className="w-full max-w-[400px]">
          <div className="flex flex-col items-center text-center">
            <Logo size={34} />
            <h1 className="mt-6 font-display text-[26px] font-semibold tracking-[-0.02em]">
              {mode === 'login' ? '欢迎回来' : '创建账号'}
            </h1>
            <p className="mt-1.5 text-[13px] text-muted-foreground">
              {mode === 'login' ? '使用用户名和密码登录，继续你的项目。' : '只需要用户名和密码，几秒就能开始构建。'}
            </p>
          </div>

          <div className="mt-7 rounded-[16px] border border-border bg-card p-5 shadow-overlay sm:p-6">
            <div role="tablist" aria-label="登录或注册" className="grid grid-cols-2 gap-1 rounded-[10px] bg-secondary p-1">
              {(['login', 'register'] as const).map((item) => (
                <button
                  key={item}
                  type="button"
                  role="tab"
                  aria-selected={mode === item}
                  onClick={() => switchMode(item)}
                  className={cn(
                    'h-9 rounded-[8px] text-[13px] font-medium transition-colors',
                    mode === item ? 'bg-card text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {item === 'login' ? '登录' : '注册'}
                </button>
              ))}
            </div>

            <form onSubmit={handleSubmit} noValidate className="mt-5 space-y-4">
              <div>
                <label htmlFor="username" className="mb-1.5 block text-[12.5px] font-medium">
                  用户名
                </label>
                <input
                  id="username"
                  value={username}
                  onChange={(event) => setUsername(event.target.value)}
                  autoComplete="username"
                  autoFocus
                  maxLength={24}
                  placeholder={mode === 'register' ? '3-24 位，字母、数字、下划线或中文' : '请输入用户名'}
                  className={inputClass}
                />
              </div>

              <div>
                <label htmlFor="password" className="mb-1.5 block text-[12.5px] font-medium">
                  密码
                </label>
                <div className="relative">
                  <input
                    id="password"
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                    maxLength={64}
                    placeholder={mode === 'register' ? '至少 6 位' : '请输入密码'}
                    className={cn(inputClass, 'pr-10')}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? '隐藏密码' : '显示密码'}
                    className="absolute right-1.5 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground hover:text-foreground"
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              {mode === 'register' && (
                <div>
                  <label htmlFor="confirm" className="mb-1.5 block text-[12.5px] font-medium">
                    确认密码
                  </label>
                  <input
                    id="confirm"
                    type={showPassword ? 'text' : 'password'}
                    value={confirm}
                    onChange={(event) => setConfirm(event.target.value)}
                    autoComplete="new-password"
                    maxLength={64}
                    placeholder="再输入一次密码"
                    className={inputClass}
                  />
                </div>
              )}

              {error && (
                <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/[0.07] px-3 py-2 text-[12.5px] text-destructive">
                  {error}
                </p>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="flex h-11 w-full items-center justify-center gap-2 rounded-[10px] bg-primary text-[14px] font-semibold text-primary-foreground transition-colors hover:bg-primary-hover disabled:opacity-60"
              >
                {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
                {mode === 'login' ? '登录' : '注册并登录'}
              </button>
            </form>
          </div>

          <p className="mt-5 text-center text-[12.5px] text-muted-foreground">
            {mode === 'login' ? '还没有账号？' : '已经有账号了？'}
            <button
              type="button"
              onClick={() => switchMode(mode === 'login' ? 'register' : 'login')}
              className="ml-1 font-medium text-primary underline-offset-4 hover:underline"
            >
              {mode === 'login' ? '立即注册' : '去登录'}
            </button>
          </p>
        </div>
      </main>
    </div>
  );
}
