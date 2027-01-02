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
  name: string;
  palette: SessionAvatarPalette;
  variant: SessionAvatarVariant;
  hash: number;
}

const PERSONA_NAMES = [
  'Nova',
  'Milo',
  'Kira',
  'Orion',
  'Luna',
  'Atlas',
  'Sora',
  'Taro',
  'Cleo',
  'Riku',
  'Vega',
  'Mochi',
  'Zoe',
  'Kai',
  'Iris',
  'Theo',
  'Nori',
  'Echo',
  'Juno',
  'Leo',
  'Yuki',
  'Finn',
  'Maya',
  'Hana',
  'Sol',
  'Pip',
  'Cora',
  'Kenji',
  'Neko',
  'Skye',
  'Aria',
  'Boba',
] as const;

const AVATAR_PALETTES: readonly SessionAvatarPalette[] = [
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
 * avatar & companion display name across sidebar, header, and message stream.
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

export function getSessionPersona(sessionId: string): SessionPersona {
  const seed = String(sessionId || 'ai-chat');
  const hash = hashSessionSeed(seed);
  const hash2 = hashSessionSeed(`${seed}:style`);
  const hash3 = hashSessionSeed(`${seed}:palette`);

  const name = PERSONA_NAMES[hash % PERSONA_NAMES.length];
  const palette = AVATAR_PALETTES[hash3 % AVATAR_PALETTES.length];
  const variant = (hash2 % 8) as SessionAvatarVariant;

  return {
    seed,
    name,
    palette,
    variant,
    hash,
  };
}
