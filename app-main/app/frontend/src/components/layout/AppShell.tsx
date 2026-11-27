import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { Menu, X } from 'lucide-react';
import Sidebar from './Sidebar';
import Logo from '@/components/brand/Logo';
import { useStoredFlag } from '@/hooks/useStoredFlag';
import { cn } from '@/lib/utils';

export default function AppShell({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const [railCollapsed, setRailCollapsed] = useStoredFlag('atomforge.rail-collapsed');
  const location = useLocation();

  useEffect(() => {
    setOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  return (
    <div className="min-h-screen bg-background text-foreground">
      <div
        className={cn(
          'fixed inset-y-0 left-0 z-30 hidden border-r border-border transition-[width] duration-300 ease-workbench lg:block',
          railCollapsed ? 'w-[60px]' : 'w-[248px] xl:w-[264px]',
        )}
      >
        <Sidebar compact={railCollapsed} onToggleRail={() => setRailCollapsed(!railCollapsed)} />
      </div>

      <header className="sticky top-0 z-20 flex h-12 items-center gap-3 border-b border-border bg-background/95 px-3 lg:hidden">
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label="打开导航菜单"
          className="flex h-9 w-9 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
        >
          <Menu className="h-4.5 w-4.5" />
        </button>
        <Logo size={20} />
      </header>

      {open && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <button
            type="button"
            aria-label="关闭导航菜单"
            onClick={() => setOpen(false)}
            className="absolute inset-0 bg-black/70"
          />
          <div className="absolute inset-y-0 left-0 w-[280px] border-r border-border shadow-overlay">
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="关闭导航菜单"
              className="absolute right-2 top-4 z-10 flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-secondary hover:text-foreground"
            >
              <X className="h-4 w-4" />
            </button>
            <Sidebar onNavigate={() => setOpen(false)} />
          </div>
        </div>
      )}

      <main
        className={cn(
          'transition-[padding] duration-300 ease-workbench',
          railCollapsed ? 'lg:pl-[60px]' : 'lg:pl-[248px] xl:pl-[264px]',
        )}
      >
        {children}
      </main>
    </div>
  );
}