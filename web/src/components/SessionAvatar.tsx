import { memo } from 'react';
import { getSessionPersona } from '@/lib/session-avatar';
import type { SessionAvatarOverride } from '@/lib/types';
import { cn } from '@/lib/utils';

interface SessionAvatarProps {
  sessionId: string;
  sessionTitle?: string | null;
  isRenamed?: boolean;
  override?: SessionAvatarOverride | null;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  className?: string;
  testId?: string;
  title?: string;
}

const SIZE_CLASSES: Record<NonNullable<SessionAvatarProps['size']>, string> = {
  xs: 'size-4.5 text-[10px]',
  sm: 'size-7 text-sm',
  md: 'size-8 text-base',
  lg: 'size-9 text-lg',
  xl: 'size-14 text-3xl',
};

/**
 * Deterministic (and user-customizable) Messenger-style circular companion portrait for a session.
 * Pure local inline SVG / emoji (zero network requests, crisp at all DPIs).
 */
export const SessionAvatar = memo(function SessionAvatar({
  sessionId,
  sessionTitle,
  isRenamed = false,
  override,
  size = 'md',
  className,
  testId,
  title,
}: SessionAvatarProps) {
  const persona = getSessionPersona(sessionId, override, sessionTitle, isRenamed);
  const gradId = `sa-g-${persona.hash.toString(36)}-${persona.palette.id}-${persona.variant}-${size}`;
  const { bgFrom, bgTo, accent, ink } = persona.palette;

  return (
    <span
      data-testid={testId}
      data-avatar-name={persona.name}
      data-avatar-palette={persona.palette.id}
      data-avatar-variant={persona.emoji ? `emoji:${persona.emoji}` : String(persona.variant)}
      title={title || persona.name}
      aria-label={title || persona.name}
      className={cn(
        'relative inline-flex shrink-0 select-none items-center justify-center overflow-hidden rounded-full ring-1 ring-black/10 dark:ring-white/15',
        SIZE_CLASSES[size],
        className,
      )}
      style={
        persona.emoji
          ? { background: `linear-gradient(135deg, ${bgFrom} 0%, ${bgTo} 100%)` }
          : undefined
      }
    >
      {persona.emoji ? (
        <span className="leading-none" aria-hidden="true">
          {persona.emoji}
        </span>
      ) : (
        <svg viewBox="0 0 40 40" className="size-full" fill="none" aria-hidden="true">
          <defs>
            <linearGradient id={gradId} x1="4" y1="2" x2="36" y2="38" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor={bgFrom} />
              <stop offset="100%" stopColor={bgTo} />
            </linearGradient>
          </defs>
          <rect width="40" height="40" rx="20" fill={`url(#${gradId})`} />
          <circle cx="13" cy="10" r="10" fill={accent} opacity="0.22" />

          {persona.variant === 0 && (
            <>
              <line x1="20" y1="7" x2="20" y2="12" stroke={accent} strokeWidth="2.2" strokeLinecap="round" />
              <circle cx="20" cy="6.5" r="2" fill={ink} />
              <rect x="9.5" y="12.5" width="21" height="16.5" rx="6" fill={ink} fillOpacity="0.94" />
              <circle cx="16" cy="20" r="2.1" fill={bgTo} />
              <circle cx="24" cy="20" r="2.1" fill={bgTo} />
              <path d="M16.5 24.5C17.6 25.8 22.4 25.8 23.5 24.5" stroke={bgTo} strokeWidth="2" strokeLinecap="round" />
            </>
          )}

          {persona.variant === 1 && (
            <>
              <path d="M10.5 16L13.5 9.5L18 14.5Z" fill={ink} fillOpacity="0.94" />
              <path d="M29.5 16L26.5 9.5L22 14.5Z" fill={ink} fillOpacity="0.94" />
              <circle cx="20" cy="21.5" r="10" fill={ink} fillOpacity="0.94" />
              <circle cx="16.2" cy="20.5" r="1.9" fill={bgTo} />
              <circle cx="23.8" cy="20.5" r="1.9" fill={bgTo} />
              <path d="M17.5 24.8Q20 26.8 22.5 24.8" stroke={bgTo} strokeWidth="1.9" strokeLinecap="round" />
            </>
          )}

          {persona.variant === 2 && (
            <>
              <circle cx="20" cy="20.5" r="10.5" fill={ink} fillOpacity="0.94" />
              <rect x="12" y="16" width="16" height="7" rx="3.5" fill={bgTo} />
              <circle cx="16.5" cy="19.5" r="1.6" fill={accent} />
              <circle cx="23.5" cy="19.5" r="1.6" fill={accent} />
              <line x1="17.5" y1="26" x2="22.5" y2="26" stroke={bgTo} strokeWidth="2" strokeLinecap="round" />
            </>
          )}

          {persona.variant === 3 && (
            <>
              <path d="M9.5 20C9.5 13.8 14.2 9.5 20 9.5C25.8 9.5 30.5 13.8 30.5 20" stroke={accent} strokeWidth="2.4" strokeLinecap="round" />
              <rect x="7.5" y="17.5" width="3.5" height="7" rx="1.7" fill={accent} />
              <rect x="29" y="17.5" width="3.5" height="7" rx="1.7" fill={accent} />
              <circle cx="20" cy="21" r="9.2" fill={ink} fillOpacity="0.94" />
              <path d="M14.8 20.5C15.4 19.2 17.2 19.2 17.8 20.5" stroke={bgTo} strokeWidth="2" strokeLinecap="round" />
              <path d="M22.2 20.5C22.8 19.2 24.6 19.2 25.2 20.5" stroke={bgTo} strokeWidth="2" strokeLinecap="round" />
              <path d="M17.2 24.6C18.5 26 21.5 26 22.8 24.6" stroke={bgTo} strokeWidth="1.9" strokeLinecap="round" />
            </>
          )}

          {persona.variant === 4 && (
            <>
              <rect x="10" y="11" width="20" height="19" rx="9.5" fill={ink} fillOpacity="0.94" />
              <circle cx="15.8" cy="19.5" r="3.4" stroke={bgTo} strokeWidth="1.8" />
              <circle cx="24.2" cy="19.5" r="3.4" stroke={bgTo} strokeWidth="1.8" />
              <circle cx="15.8" cy="19.5" r="1.4" fill={bgTo} />
              <circle cx="24.2" cy="19.5" r="1.4" fill={bgTo} />
              <path d="M18.6 23.8L20 25.8L21.4 23.8Z" fill={bgTo} />
            </>
          )}

          {persona.variant === 5 && (
            <>
              <circle cx="12.5" cy="12.5" r="3.8" fill={ink} fillOpacity="0.94" />
              <circle cx="27.5" cy="12.5" r="3.8" fill={ink} fillOpacity="0.94" />
              <circle cx="20" cy="21.5" r="10" fill={ink} fillOpacity="0.94" />
              <circle cx="16.2" cy="20" r="1.8" fill={bgTo} />
              <circle cx="23.8" cy="20" r="1.8" fill={bgTo} />
              <ellipse cx="20" cy="24.2" rx="3.4" ry="2.3" fill={accent} />
              <circle cx="20" cy="23.4" r="1.1" fill={bgTo} />
            </>
          )}

          {persona.variant === 6 && (
            <>
              <path
                d="M20 7.5C21.5 14.2 25.8 18.5 32.5 20C25.8 21.5 21.5 25.8 20 32.5C18.5 25.8 14.2 21.5 7.5 20C14.2 18.5 18.5 14.2 20 7.5Z"
                fill={ink}
                fillOpacity="0.94"
              />
              <circle cx="17.5" cy="19.4" r="1.5" fill={bgTo} />
              <circle cx="22.5" cy="19.4" r="1.5" fill={bgTo} />
              <path d="M18.2 22.8C19 23.7 21 23.7 21.8 22.8" stroke={bgTo} strokeWidth="1.6" strokeLinecap="round" />
            </>
          )}

          {persona.variant === 7 && (
            <>
              <rect x="9.5" y="10.5" width="21" height="20" rx="10" fill={ink} fillOpacity="0.94" />
              <rect x="13" y="15" width="14" height="10" rx="5" fill={bgFrom} fillOpacity="0.22" stroke={bgTo} strokeWidth="1.6" />
              <circle cx="17" cy="19.8" r="1.7" fill={bgTo} />
              <circle cx="23" cy="19.8" r="1.7" fill={bgTo} />
              <path d="M18.2 22.8C19 23.6 21 23.6 21.8 22.8" stroke={bgTo} strokeWidth="1.5" strokeLinecap="round" />
            </>
          )}
        </svg>
      )}
    </span>
  );
});
