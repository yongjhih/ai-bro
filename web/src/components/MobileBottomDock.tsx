import { BarChart3, Bot, MessageSquare } from 'lucide-react';
import { cn } from '@/lib/utils';
import { getMessages, type Locale } from '@/lib/i18n';
import type { AppView } from './SidebarTree';

export interface MobileBottomDockProps {
  activeView: AppView;
  locale: Locale;
  waitingCount?: number;
  onSelectView: (view: AppView) => void;
}

/**
 * Floating translucent capsule navigation dock for mobile (< 640px).
 * Three primary destinations (Sessions, Usage, AI Chat) — Search lives inline in the Sessions
 * search bar with a one-tap "Advanced" escalation when typing a query.
 * Automatically hidden inside an open conversation thread so the composer stays flush.
 */
export function MobileBottomDock({
  activeView,
  locale,
  waitingCount = 0,
  onSelectView,
}: MobileBottomDockProps) {
  const t = getMessages(locale);

  const items: Array<{
    view: AppView;
    label: string;
    Icon: typeof MessageSquare;
    badge?: number;
  }> = [
    { view: 'chat', label: t.navChats, Icon: MessageSquare, badge: waitingCount },
    { view: 'usage', label: t.navUsage, Icon: BarChart3 },
    { view: 'ai-chat', label: t.navAiChat, Icon: Bot },
  ];

  // Search and Hibernation are secondary flows entered from Sessions, so keep Sessions active
  const resolvedActive: AppView =
    activeView === 'hibernation' || activeView === 'search' ? 'chat' : activeView;

  return (
    <div
      data-testid="mobile-bottom-dock-wrap"
      className="pointer-events-none fixed inset-x-0 bottom-0 z-30 flex justify-center bg-gradient-to-t from-background/75 via-background/25 to-transparent px-4 pt-4 pb-[max(0.75rem,env(safe-area-inset-bottom,0px))] sm:hidden"
    >
      <nav
        aria-label={
          locale === 'zh-TW'
            ? '主要導覽'
            : locale === 'ja'
              ? 'メインナビゲーション'
              : locale === 'ko'
                ? '메인 내비게이션'
                : 'Primary navigation'
        }
        data-testid="mobile-bottom-dock"
        className="ai-chat-floating-dock pointer-events-auto grid w-full max-w-[304px] grid-cols-3 gap-1 rounded-full p-1.5"
      >
        {items.map(({ view, label, Icon, badge }) => {
          const active = resolvedActive === view;
          return (
            <button
              key={view}
              type="button"
              data-testid={`mobile-dock-tab-${view}`}
              aria-current={active ? 'page' : undefined}
              onClick={() => onSelectView(view)}
              className={cn(
                'relative flex min-h-12 flex-col items-center justify-center gap-0.5 rounded-full px-2 py-1.5 text-[11px] leading-none transition-[background-color,color,transform] duration-150 ease-out active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                active
                  ? 'ai-chat-floating-dock-active font-semibold text-primary dark:text-[oklch(0.76_0.16_256)]'
                  : 'font-medium text-muted-foreground hover:text-foreground',
              )}
            >
              <span className="relative inline-flex items-center justify-center">
                <Icon className={cn('size-[18px]', active && 'stroke-[2.25]')} />
                {badge !== undefined && badge > 0 && (
                  <span
                    data-testid="mobile-dock-waiting-badge"
                    className="pointer-events-none absolute -top-1.5 -right-2.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-[var(--status-waiting)] px-1 text-[9px] font-semibold leading-none text-white tabular-nums shadow-xs"
                  >
                    {badge > 99 ? '99+' : badge}
                  </span>
                )}
              </span>
              <span className="max-w-full truncate">{label}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
