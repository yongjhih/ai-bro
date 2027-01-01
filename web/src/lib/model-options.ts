import type { Locale } from './i18n';

export type SupportedAdapterId = 'agy' | 'claude-code' | 'codex' | 'opencode';

export interface SelectOption {
  value: string;
  label: string;
}

export const ADAPTER_LIST: Array<{ id: SupportedAdapterId; label: string }> = [
  { id: 'agy', label: 'Antigravity (agy)' },
  { id: 'claude-code', label: 'Claude Code' },
  { id: 'codex', label: 'Codex' },
  { id: 'opencode', label: 'opencode' },
];

export function getModelOptions(adapterId: string, currentModel?: string | null, locale: Locale = 'zh-TW'): SelectOption[] {
  const defaultLabel = locale === 'zh-TW' ? '預設模型' : 'Default model';
  const base: SelectOption[] =
    adapterId === 'agy'
      ? [
          { value: '', label: defaultLabel },
          { value: 'Gemini Neon (High)', label: 'Gemini Neon (High)' },
          { value: 'Gemini Neon (Medium)', label: 'Gemini Neon (Medium)' },
          { value: 'Gemini Carbon (High)', label: 'Gemini Carbon (High)' },
          { value: 'Gemini Helium (High)', label: 'Gemini Helium (High)' },
          { value: 'Gemini Helium (Low)', label: 'Gemini Helium (Low)' },
          { value: 'Claude Opus 5.5 (High)', label: 'Claude Opus 5.5 (High)' },
          { value: 'Claude Sonnet 5.5 (High)', label: 'Claude Sonnet 5.5 (High)' },
        ]
      : adapterId === 'codex'
        ? [
            { value: '', label: defaultLabel },
            { value: 'o3', label: 'o3' },
            { value: 'o4-mini', label: 'o4-mini' },
            { value: 'gpt-5', label: 'gpt-5' },
          ]
        : [
            { value: '', label: defaultLabel },
            { value: 'claude-sonnet-4-5', label: 'Claude Sonnet 4.5' },
            { value: 'claude-opus-4-5', label: 'Claude Opus 4.5' },
            { value: 'claude-haiku-4-5', label: 'Claude Haiku 4.5' },
          ];

  if (currentModel && currentModel !== 'antigravity' && !base.some((o) => o.value === currentModel)) {
    return [base[0], { value: currentModel, label: currentModel }, ...base.slice(1)];
  }
  return base;
}

export function getPermissionModeOptions(adapterId: string, locale: Locale = 'zh-TW'): SelectOption[] {
  const zh = locale === 'zh-TW';
  if (adapterId === 'agy') {
    return [
      { value: 'default', label: zh ? '預設權限' : 'Default' },
      { value: 'auto', label: zh ? '自動模式 (auto)' : 'Auto' },
      { value: 'accept-edits', label: zh ? '自動接受編輯' : 'Accept edits' },
      { value: 'plan', label: zh ? '規劃模式 (plan)' : 'Plan mode' },
      { value: 'bypassPermissions', label: zh ? '略過權限檢查' : 'Skip permissions' },
    ];
  }
  return [
    { value: 'default', label: zh ? '預設權限' : 'Default' },
    { value: 'acceptEdits', label: zh ? '自動接受編輯' : 'Accept edits' },
    { value: 'plan', label: zh ? '規劃模式 (plan)' : 'Plan mode' },
    { value: 'bypassPermissions', label: zh ? '略過權限檢查' : 'Bypass permissions' },
  ];
}
