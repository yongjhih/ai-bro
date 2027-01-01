import { useId } from 'react';
import { cn } from '@/lib/utils';

interface AiChatLogoProps {
  className?: string;
  decorative?: boolean;
}

/**
 * Brand mark for ai-chat: rounded cobalt-indigo squircle holding a
 * Messenger speech bubble with a coding prompt chevron (`>`) and AI spark (`✦`).
 */
export function AiChatLogo({ className, decorative = false }: AiChatLogoProps) {
  const uid = useId().replace(/:/g, '');
  const bgId = `aichat-bg-${uid}`;
  const sheenId = `aichat-sheen-${uid}`;
  const sparkId = `aichat-spark-${uid}`;

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 64 64"
      fill="none"
      className={cn('size-7 shrink-0', className)}
      role={decorative ? undefined : 'img'}
      aria-label={decorative ? undefined : 'ai-chat'}
      aria-hidden={decorative ? true : undefined}
    >
      <defs>
        <linearGradient id={bgId} x1="8" y1="4" x2="56" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#3B82F6" />
          <stop offset="52%" stopColor="#2563EB" />
          <stop offset="100%" stopColor="#3730A3" />
        </linearGradient>
        <radialGradient id={sheenId} cx="22%" cy="16%" r="65%">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.26" />
          <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={sparkId} x1="33" y1="22" x2="46" y2="37" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#2563EB" />
          <stop offset="100%" stopColor="#4F46E5" />
        </linearGradient>
      </defs>

      <rect x="2" y="2" width="60" height="60" rx="15" fill={`url(#${bgId})`} />
      <rect x="2" y="2" width="60" height="60" rx="15" fill={`url(#${sheenId})`} />
      <rect
        x="2.5"
        y="2.5"
        width="59"
        height="59"
        rx="14.5"
        stroke="#FFFFFF"
        strokeOpacity="0.2"
        strokeWidth="1"
      />
      <path
        d="M24 14.5H40C46.35 14.5 51.5 19.65 51.5 26V32.5C51.5 38.85 46.35 44 40 44H25.2L16.3 49.75C14.95 50.62 13.28 49.35 13.78 47.82L15.95 41.25C13.8 39.05 12.5 35.95 12.5 32.5V26C12.5 19.65 17.65 14.5 24 14.5Z"
        fill="#FFFFFF"
      />
      <path
        d="M20.5 23.8L27.8 29.25L20.5 34.7"
        stroke="#1E40AF"
        strokeWidth="4.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M39.5 21.4C40.55 25.85 42.4 28.2 46.85 29.25C42.4 30.3 40.55 32.65 39.5 37.1C38.45 32.65 36.6 30.3 32.15 29.25C36.6 28.2 38.45 25.85 39.5 21.4Z"
        fill={`url(#${sparkId})`}
      />
    </svg>
  );
}
