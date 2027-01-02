import type { SessionAvatarOverride } from './types';

export interface SessionAvatarPalette {
  id: string;
  bgFrom: string;
  bgTo: string;
  accent: string;
  ink: string;
}

export type SessionAvatarVariant = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7;

export interface SessionPersona {
  seed: string;
  shortId: string;
  defaultName: string;
  name: string;
  hasCustomName: boolean;
  palette: SessionAvatarPalette;
  variant: SessionAvatarVariant;
  emoji: string | null;
  isCustomized: boolean;
  hash: number;
}

export const AVATAR_VARIANTS: readonly SessionAvatarVariant[] = [0, 1, 2, 3, 4, 5, 6, 7];

export const QUICK_AVATAR_EMOJIS = [
  '🤖',
  '🦊',
  '🐱',
  '🦉',
  '🚀',
  '⚡',
  '🎨',
  '🧠',
  '🛠️',
  '🔮',
  '🐙',
  '🌟',
] as const;

export const AVATAR_PALETTES: readonly SessionAvatarPalette[] = [
  { id: 'ocean', bgFrom: '#0ea5e9', bgTo: '#2563eb', accent: '#bae6fd', ink: '#ffffff' },
  { id: 'sunset', bgFrom: '#fb7185', bgTo: '#ea580c', accent: '#fed7aa', ink: '#ffffff' },
  { id: 'violet', bgFrom: '#8b5cf6', bgTo: '#4f46e5', accent: '#ddd6fe', ink: '#ffffff' },
  { id: 'emerald', bgFrom: '#10b981', bgTo: '#0d9488', accent: '#a7f3d0', ink: '#ffffff' },
  { id: 'berry', bgFrom: '#ec4899', bgTo: '#be185d', accent: '#fbcfe8', ink: '#ffffff' },
  { id: 'amber', bgFrom: '#f59e0b', bgTo: '#d97706', accent: '#fef08a', ink: '#ffffff' },
  { id: 'indigo', bgFrom: '#6366f1', bgTo: '#312e81', accent: '#c7d2fe', ink: '#ffffff' },
  { id: 'teal', bgFrom: '#14b8a6', bgTo: '#0369a1', accent: '#99f6e4', ink: '#ffffff' },
  { id: 'coral', bgFrom: '#f97316', bgTo: '#e11d48', accent: '#fecdd3', ink: '#ffffff' },
  { id: 'cobalt', bgFrom: '#3b82f6', bgTo: '#1d4ed8', accent: '#bfdbfe', ink: '#ffffff' },
  { id: 'plum', bgFrom: '#a855f7', bgTo: '#7e22ce', accent: '#e9d5ff', ink: '#ffffff' },
  { id: 'sage', bgFrom: '#22c55e', bgTo: '#15803d', accent: '#bbf7d0', ink: '#ffffff' },
] as const;

/**
 * Deterministic 32-bit FNV-1a hash so every session ID always maps to the exact same
 * avatar portrait & palette across sidebar, header, and message stream.
 */
export function hashSessionSeed(seed: string): number {
  const str = String(seed || 'ai-chat');
  let h = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * Extracts a concise, human-readable short ID from a session ID
 * (e.g. `agy:132fd3ed-62fc-4145-a6a7-9a69b066b5bf` -> `132fd3ed`).
 */
export function formatShortSessionId(sessionId: string): string {
  const raw = String(sessionId || 'session').trim();
  const withoutAdapter = raw.includes(':') ? raw.slice(raw.indexOf(':') + 1) : raw;
  const clean = withoutAdapter.trim() || raw;
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(clean) || /^[0-9a-f]{16,}$/i.test(clean)) {
    return clean.slice(0, 8);
  }
  return clean.length > 16 ? clean.slice(0, 16) : clean;
}

/**
 * Default nickname uses the user-renamed session title ONLY when `isRenamed` is true;
 * otherwise falls back directly to the concise short session ID (never raw first-prompt text).
 */
export function formatDefaultSessionNickname(
  sessionId: string,
  sessionTitle?: string | null,
  isRenamed = false,
): string {
  if (isRenamed) {
    const title = typeof sessionTitle === 'string' ? sessionTitle.replace(/\s+/g, ' ').trim() : '';
    if (title) {
      return title.length > 28 ? `${title.slice(0, 27)}…` : title;
    }
  }
  return formatShortSessionId(sessionId);
}

export function getSessionPersona(
  sessionId: string,
  override?: SessionAvatarOverride | null,
  sessionTitle?: string | null,
  isRenamed = false,
): SessionPersona {
  const seed = String(sessionId || 'ai-chat');
  const hash = hashSessionSeed(seed);
  const hash2 = hashSessionSeed(`${seed}:style`);
  const hash3 = hashSessionSeed(`${seed}:palette`);

  const shortId = formatShortSessionId(seed);
  const defaultName = formatDefaultSessionNickname(seed, sessionTitle, isRenamed);
  const defaultPalette = AVATAR_PALETTES[hash3 % AVATAR_PALETTES.length];
  const defaultVariant = (hash2 % 8) as SessionAvatarVariant;

  const customName =
    typeof override?.name === 'string' && override.name.trim() ? override.name.trim() : null;
  const customPalette =
    typeof override?.palette === 'string'
      ? AVATAR_PALETTES.find((p) => p.id === override.palette) || null
      : null;
  const customVariant =
    typeof override?.variant === 'number' &&
    Number.isInteger(override.variant) &&
    override.variant >= 0 &&
    override.variant <= 7
      ? (override.variant as SessionAvatarVariant)
      : null;
  const customEmoji =
    typeof override?.emoji === 'string' && override.emoji.trim() ? override.emoji.trim() : null;

  return {
    seed,
    shortId,
    defaultName,
    name: customName || defaultName,
    hasCustomName: Boolean(customName),
    palette: customPalette || defaultPalette,
    variant: customVariant ?? defaultVariant,
    emoji: customEmoji,
    isCustomized: Boolean(customName || customPalette || customVariant !== null || customEmoji),
    hash,
  };
}
