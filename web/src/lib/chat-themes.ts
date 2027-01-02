import type { Locale } from './i18n';

export type ChatThemeId =
  | 'classic'
  | 'ocean'
  | 'lavender'
  | 'sunset'
  | 'forest'
  | 'berry'
  | 'midnight'
  | 'mono';

export interface ChatThemeDef {
  id: ChatThemeId;
  swatch: string;
  labels: Record<Locale, string>;
}

export const CHAT_THEMES: readonly ChatThemeDef[] = [
  {
    id: 'classic',
    swatch: 'linear-gradient(135deg, #2563eb 0%, #3b82f6 100%)',
    labels: { 'zh-TW': '經典藍', en: 'Classic', ja: 'クラシック', ko: '클래식 블루' },
  },
  {
    id: 'ocean',
    swatch: 'linear-gradient(135deg, #0284c7 0%, #0d9488 100%)',
    labels: { 'zh-TW': '海洋青', en: 'Ocean', ja: 'オーシャン', ko: '오션' },
  },
  {
    id: 'lavender',
    swatch: 'linear-gradient(135deg, #7c3aed 0%, #6366f1 100%)',
    labels: { 'zh-TW': '薰衣草', en: 'Lavender', ja: 'ラベンダー', ko: '라벤더' },
  },
  {
    id: 'sunset',
    swatch: 'linear-gradient(135deg, #ea580c 0%, #db2777 100%)',
    labels: { 'zh-TW': '日落橘', en: 'Sunset', ja: 'サンセット', ko: '선셋' },
  },
  {
    id: 'forest',
    swatch: 'linear-gradient(135deg, #059669 0%, #16a34a 100%)',
    labels: { 'zh-TW': '森林綠', en: 'Forest', ja: 'フォレスト', ko: '포레스트' },
  },
  {
    id: 'berry',
    swatch: 'linear-gradient(135deg, #e11d48 0%, #9333ea 100%)',
    labels: { 'zh-TW': '莓果粉', en: 'Berry', ja: 'ベリー', ko: '베리' },
  },
  {
    id: 'midnight',
    swatch: 'linear-gradient(135deg, #4338ca 0%, #1d4ed8 100%)',
    labels: { 'zh-TW': '午夜星', en: 'Midnight', ja: 'ミッドナイト', ko: '미드나잇' },
  },
  {
    id: 'mono',
    swatch: 'linear-gradient(135deg, #27272a 0%, #52525b 100%)',
    labels: { 'zh-TW': '極簡灰', en: 'Monochrome', ja: 'モノクロ', ko: '모노크롬' },
  },
] as const;

const THEME_MAP = new Map<string, ChatThemeDef>(CHAT_THEMES.map((t) => [t.id, t]));

export function resolveChatThemeId(
  sessionTheme?: string | null,
  defaultTheme?: string | null,
): ChatThemeId {
  if (sessionTheme && THEME_MAP.has(sessionTheme)) return sessionTheme as ChatThemeId;
  if (defaultTheme && THEME_MAP.has(defaultTheme)) return defaultTheme as ChatThemeId;
  return 'classic';
}

export function getChatThemeDef(id: ChatThemeId): ChatThemeDef {
  return THEME_MAP.get(id) || CHAT_THEMES[0];
}

export function getChatThemeLabel(id: ChatThemeId, locale: Locale): string {
  const def = getChatThemeDef(id);
  return def.labels[locale] || def.labels.en;
}
