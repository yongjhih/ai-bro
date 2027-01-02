import type { Locale } from './i18n';
import type { AdapterManifest } from './types';

export type SupportedAdapterId = string;

export interface SelectOption {
  value: string;
  label: string;
}

export interface AdapterChoice {
  id: SupportedAdapterId;
  label: string;
  source?: string;
  cliInstalled?: boolean;
}

export const ADAPTER_LIST: AdapterChoice[] = [
  { id: 'agy', label: 'Antigravity (agy)', source: 'builtin' },
  { id: 'claude-code', label: 'Claude Code', source: 'builtin' },
  { id: 'codex', label: 'Codex', source: 'builtin' },
  { id: 'opencode', label: 'opencode', source: 'builtin' },
  { id: 'grok', label: 'Grok CLI', source: 'builtin' },
];

let runtimeAdapters: AdapterManifest[] = [];
const listeners = new Set<() => void>();

export function registerRuntimeAdapters(manifests: AdapterManifest[]): void {
  if (!Array.isArray(manifests) || manifests.length === 0) return;
  runtimeAdapters = manifests;
  for (const fn of listeners) {
    try {
      fn();
    } catch {
      // ignore subscriber errors
    }
  }
}

export function subscribeRuntimeAdapters(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function getRuntimeAdapters(): AdapterManifest[] {
  return runtimeAdapters;
}

export function getAdapterList(): AdapterChoice[] {
  if (runtimeAdapters.length === 0) return ADAPTER_LIST;
  return runtimeAdapters.map((a) => ({
    id: a.id,
    label: a.id === 'agy' ? 'Antigravity (agy)' : a.displayName || a.id,
    source: a.source,
    cliInstalled: a.cliInstalled,
  }));
}

export function getModelOptions(
  adapterId: string,
  currentModel?: string | null,
  locale: Locale = 'zh-TW',
): SelectOption[] {
  const defaultLabel =
    locale === 'zh-TW'
      ? '預設模型'
      : locale === 'ja'
        ? 'デフォルトモデル'
        : locale === 'ko'
          ? '기본 모델'
          : 'Default model';

  const manifest = runtimeAdapters.find((a) => a.id === adapterId);
  let base: SelectOption[];

  if (manifest && Array.isArray(manifest.models) && manifest.models.length > 0) {
    base = [{ value: '', label: defaultLabel }, ...manifest.models];
  } else if (adapterId === 'agy') {
    base = [
      { value: '', label: defaultLabel },
      { value: 'Gemini Neon (High)', label: 'Gemini Neon (High)' },
      { value: 'Gemini Neon (Medium)', label: 'Gemini Neon (Medium)' },
      { value: 'Gemini Carbon (High)', label: 'Gemini Carbon (High)' },
      { value: 'Gemini Helium (High)', label: 'Gemini Helium (High)' },
      { value: 'Gemini Helium (Low)', label: 'Gemini Helium (Low)' },
      { value: 'Claude Opus 5.5 (High)', label: 'Claude Opus 5.5 (High)' },
      { value: 'Claude Sonnet 5.5 (High)', label: 'Claude Sonnet 5.5 (High)' },
    ];
  } else if (adapterId === 'codex') {
    base = [
      { value: '', label: defaultLabel },
      { value: 'o3', label: 'o3' },
      { value: 'o4-mini', label: 'o4-mini' },
      { value: 'gpt-5', label: 'gpt-5' },
    ];
  } else if (adapterId === 'grok') {
    base = [
      { value: '', label: defaultLabel },
      { value: 'grok-4', label: 'Grok 4' },
      { value: 'grok-3', label: 'Grok 3' },
      { value: 'grok-3-mini', label: 'Grok 3 Mini' },
    ];
  } else {
    base = [
      { value: '', label: defaultLabel },
      { value: 'claude-sonnet-4-5', label: 'Claude Sonnet 4.5' },
      { value: 'claude-opus-4-5', label: 'Claude Opus 4.5' },
      { value: 'claude-haiku-4-5', label: 'Claude Haiku 4.5' },
    ];
  }

  if (
    currentModel &&
    currentModel !== 'antigravity' &&
    currentModel !== adapterId &&
    !base.some((o) => o.value === currentModel)
  ) {
    return [base[0], { value: currentModel, label: currentModel }, ...base.slice(1)];
  }
  return base;
}

export function getPermissionModeOptions(
  adapterId: string,
  locale: Locale = 'zh-TW',
): SelectOption[] {
  const L =
    locale === 'zh-TW'
      ? { def: '預設權限', auto: '自動模式 (auto)', accept: '自動接受編輯', plan: '規劃模式 (plan)', skip: '略過權限檢查' }
      : locale === 'ja'
        ? { def: 'デフォルト権限', auto: '自動モード (auto)', accept: '編集を自動承認', plan: 'プランモード (plan)', skip: '権限確認をスキップ' }
        : locale === 'ko'
          ? { def: '기본 권한', auto: '자동 모드 (auto)', accept: '편집 자동 승인', plan: '플랜 모드 (plan)', skip: '권한 확인 건너뛰기' }
          : { def: 'Default', auto: 'Auto', accept: 'Accept edits', plan: 'Plan mode', skip: 'Bypass permissions' };

  const manifest = runtimeAdapters.find((a) => a.id === adapterId);
  if (manifest && Array.isArray(manifest.permissionModes) && manifest.permissionModes.length > 0 && manifest.source !== 'builtin') {
    return manifest.permissionModes.map((m) =>
      m.value === 'default' ? { value: 'default', label: L.def } : m,
    );
  }

  if (adapterId === 'agy') {
    return [
      { value: 'default', label: L.def },
      { value: 'auto', label: L.auto },
      { value: 'accept-edits', label: L.accept },
      { value: 'plan', label: L.plan },
      { value: 'bypassPermissions', label: L.skip },
    ];
  }
  return [
    { value: 'default', label: L.def },
    { value: 'acceptEdits', label: L.accept },
    { value: 'plan', label: L.plan },
    { value: 'bypassPermissions', label: L.skip },
  ];
}
