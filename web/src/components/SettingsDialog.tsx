import { useEffect, useMemo, useState } from 'react';
import { ArrowUpDown, Check, CornerDownLeft, FolderGit2, Languages, Moon, Palette, Settings, ShieldCheck, Smile, Sun, Wifi } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Separator } from '@/components/ui/separator';
import { SessionAvatar } from '@/components/SessionAvatar';
import {
  CHAT_THEMES,
  getChatThemeLabel,
  resolveChatThemeId,
  type ChatThemeId,
} from '@/lib/chat-themes';
import {
  clampComposerMaxHeight,
  MAX_COMPOSER_MAX_HEIGHT,
  MIN_COMPOSER_MAX_HEIGHT,
} from '@/components/InlineCodeComposer';
import { getMessages, SUPPORTED_LOCALES, type Locale } from '@/lib/i18n';
import {
  getAdapterList,
  getModelOptions,
  getPermissionModeOptions,
  subscribeRuntimeAdapters,
  type SupportedAdapterId,
} from '@/lib/model-options';
import type { AppSettings, LanAccessPolicy, ProjectNode, SendShortcut } from '@/lib/types';
import { cn } from '@/lib/utils';

export function SettingsDialog({
  open,
  settings,
  projects,
  locale,
  dark,
  isRemote,
  onOpenChange,
  onUpdateSettings,
  onChangeLocale,
  onToggleLocale,
  onToggleTheme,
  onOpenClients,
}: {
  open: boolean;
  settings: AppSettings;
  projects: ProjectNode[];
  locale: Locale;
  dark: boolean;
  isRemote: boolean;
  onOpenChange: (open: boolean) => void;
  onUpdateSettings: (patch: Partial<AppSettings>) => Promise<void>;
  onChangeLocale?: (locale: Locale) => void;
  onToggleLocale?: () => void;
  onToggleTheme: () => void;
  onOpenClients: () => void;
}) {
  const t = getMessages(locale);
  const [defaultAdapter, setDefaultAdapter] = useState<SupportedAdapterId>(settings.defaultAdapter);
  const [adapterList, setAdapterList] = useState(() => getAdapterList());
  useEffect(() => subscribeRuntimeAdapters(() => setAdapterList(getAdapterList())), []);
  const [workdirMode, setWorkdirMode] = useState<'last_used' | 'fixed'>(settings.defaultWorkdirMode);
  const [workdirPath, setWorkdirPath] = useState(settings.defaultWorkdirPath);
  const [defaultModel, setDefaultModel] = useState(settings.defaultModel);
  const [defaultPermission, setDefaultPermission] = useState(settings.defaultPermissionMode);
  const [sendShortcut, setSendShortcut] = useState<SendShortcut>(settings.sendShortcut || 'enter');
  const [defaultChatTheme, setDefaultChatTheme] = useState<ChatThemeId>(() =>
    resolveChatThemeId(null, settings.defaultChatTheme),
  );
  const [lanAccessPolicy, setLanAccessPolicy] = useState<LanAccessPolicy>(
    settings.lanAccessPolicy === 'allow' ? 'allow' : 'ask',
  );
  const [composerMaxHeight, setComposerMaxHeight] = useState<number>(() =>
    clampComposerMaxHeight(settings.composerMaxHeight),
  );
  const [showSidebarAvatars, setShowSidebarAvatars] = useState<boolean>(
    settings.showSidebarAvatars !== false,
  );
  const [showChatAvatars, setShowChatAvatars] = useState<boolean>(
    settings.showChatAvatars !== false,
  );
  const [selectedLocale, setSelectedLocale] = useState<Locale>(locale);
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);

  const knownProjects = useMemo(
    () =>
      projects.filter(
        (p) => p.path && p.path !== 'antigravity' && (p.path.startsWith('/') || /^[A-Za-z]:[\\/]/.test(p.path)),
      ),
    [projects],
  );

  useEffect(() => {
    if (!open) return;
    setDefaultAdapter(settings.defaultAdapter);
    setWorkdirMode(settings.defaultWorkdirMode);
    setWorkdirPath(settings.defaultWorkdirPath);
    setDefaultModel(settings.defaultModel);
    setDefaultPermission(settings.defaultPermissionMode);
    setSendShortcut(settings.sendShortcut || 'enter');
    setDefaultChatTheme(resolveChatThemeId(null, settings.defaultChatTheme));
    setLanAccessPolicy(settings.lanAccessPolicy === 'allow' ? 'allow' : 'ask');
    setComposerMaxHeight(clampComposerMaxHeight(settings.composerMaxHeight));
    setShowSidebarAvatars(settings.showSidebarAvatars !== false);
    setShowChatAvatars(settings.showChatAvatars !== false);
    setSelectedLocale(locale);
    setSavedNotice(false);
  }, [open, settings, locale]);

  const modelOptions = useMemo(
    () => getModelOptions(defaultAdapter, defaultModel, selectedLocale),
    [defaultAdapter, defaultModel, selectedLocale],
  );
  const permOptions = useMemo(
    () => getPermissionModeOptions(defaultAdapter, selectedLocale),
    [defaultAdapter, selectedLocale],
  );

  const handleSave = async () => {
    setSaving(true);
    try {
      await onUpdateSettings({
        locale: selectedLocale,
        defaultAdapter,
        defaultWorkdirMode: workdirMode,
        defaultWorkdirPath: workdirPath.trim(),
        defaultModel: defaultModel.trim(),
        defaultPermissionMode: defaultPermission || 'default',
        sendShortcut,
        defaultChatTheme,
        composerMaxHeight: clampComposerMaxHeight(composerMaxHeight),
        showSidebarAvatars,
        showChatAvatars,
        ...(!isRemote ? { lanAccessPolicy } : {}),
      });
      if (selectedLocale !== locale) {
        if (onChangeLocale) onChangeLocale(selectedLocale);
        else onToggleLocale?.();
      }
      setSavedNotice(true);
      onOpenChange(false);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] sm:max-w-xl overflow-y-auto" data-testid="settings-dialog">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 pr-8">
            <Settings className="size-4 text-primary" />
            <span>{t.settingsTitle}</span>
          </DialogTitle>
          <DialogDescription>{t.settingsDesc}</DialogDescription>
        </DialogHeader>

        <div className="space-y-4 pt-1 text-xs">
          {/* Display Language (zh-TW / en / ja / ko) */}
          <div className="space-y-1.5">
            <label className="flex items-center gap-1.5 font-medium text-foreground">
              <Languages className="size-3.5 text-muted-foreground" />
              {t.settingsLanguage}
            </label>
            <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
              {SUPPORTED_LOCALES.map((loc) => (
                <button
                  key={loc.id}
                  type="button"
                  data-testid={`settings-locale-${loc.id}`}
                  onClick={() => {
                    setSelectedLocale(loc.id);
                    onChangeLocale?.(loc.id);
                  }}
                  className={cn(
                    'rounded-md border px-2.5 py-2 text-center text-xs transition-colors',
                    selectedLocale === loc.id
                      ? 'border-primary bg-primary/12 font-medium text-primary'
                      : 'border-border bg-card text-muted-foreground hover:text-foreground',
                  )}
                >
                  {loc.label}
                </button>
              ))}
            </div>
          </div>

          {/* Send Message Shortcut (Enter vs Shift+Enter) */}
          <div className="space-y-1.5">
            <label className="flex items-center gap-1.5 font-medium text-foreground">
              <CornerDownLeft className="size-3.5 text-muted-foreground" />
              {t.settingsSendShortcut}
            </label>
            <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
              <button
                type="button"
                data-testid="settings-send-enter"
                onClick={() => setSendShortcut('enter')}
                className={cn(
                  'rounded-md border px-3 py-2 text-left transition-colors',
                  sendShortcut === 'enter'
                    ? 'border-primary bg-primary/12 font-medium text-foreground'
                    : 'border-border bg-card text-muted-foreground hover:text-foreground',
                )}
              >
                {t.settingsSendEnter}
              </button>
              <button
                type="button"
                data-testid="settings-send-shift-enter"
                onClick={() => setSendShortcut('shift_enter')}
                className={cn(
                  'rounded-md border px-3 py-2 text-left transition-colors',
                  sendShortcut === 'shift_enter'
                    ? 'border-primary bg-primary/12 font-medium text-foreground'
                    : 'border-border bg-card text-muted-foreground hover:text-foreground',
                )}
              >
                {t.settingsSendShiftEnter}
              </button>
            </div>
            <p className="text-[11px] leading-relaxed text-muted-foreground">
              {t.settingsSendMobileNote}
            </p>
          </div>

          {/* Default AI Tool */}
          <div className="space-y-1.5">
            <label className="font-medium text-foreground">{t.settingsDefaultAdapter}</label>
            <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
              {adapterList.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  data-testid={`settings-adapter-${opt.id}`}
                  onClick={() => {
                    setDefaultAdapter(opt.id);
                    setDefaultModel('');
                    setDefaultPermission('default');
                  }}
                  className={cn(
                    'rounded-md border px-2.5 py-2 text-left text-xs transition-colors',
                    defaultAdapter === opt.id
                      ? 'border-primary bg-primary/12 font-medium text-primary'
                      : 'border-border bg-card text-muted-foreground hover:text-foreground',
                  )}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* Global New Chat Working Directory Mode */}
          <div className="space-y-2">
            <label className="font-medium text-foreground">{t.settingsWorkdirMode}</label>
            <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
              <button
                type="button"
                data-testid="settings-workdir-last-used"
                onClick={() => setWorkdirMode('last_used')}
                className={cn(
                  'rounded-md border px-3 py-2 text-left transition-colors',
                  workdirMode === 'last_used'
                    ? 'border-primary bg-primary/12 text-foreground'
                    : 'border-border bg-card text-muted-foreground hover:text-foreground',
                )}
              >
                <div className="font-medium">{t.settingsWorkdirLastUsed}</div>
                <div className="mt-0.5 truncate font-mono text-[10px] opacity-80">
                  {t.settingsLastUsedHint(settings.lastUsedWorkdir)}
                </div>
              </button>
              <button
                type="button"
                data-testid="settings-workdir-fixed"
                onClick={() => setWorkdirMode('fixed')}
                className={cn(
                  'rounded-md border px-3 py-2 text-left transition-colors',
                  workdirMode === 'fixed'
                    ? 'border-primary bg-primary/12 text-foreground'
                    : 'border-border bg-card text-muted-foreground hover:text-foreground',
                )}
              >
                <div className="font-medium">{t.settingsWorkdirFixed}</div>
                <div className="mt-0.5 truncate font-mono text-[10px] opacity-80">
                  {workdirPath || knownProjects[0]?.path || '/path/to/workspace'}
                </div>
              </button>
            </div>

            <div className="space-y-1.5 pt-0.5">
              <label className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                <FolderGit2 className="size-3.5" />
                {t.settingsFixedWorkdirLabel}
              </label>
              <Input
                data-testid="settings-workdir-input"
                value={workdirPath}
                onChange={(e) => setWorkdirPath(e.target.value)}
                placeholder={knownProjects[0]?.path || '/Users/you/works/project'}
                className="h-8 font-mono text-xs"
              />
              {knownProjects.length > 0 && (
                <div className="flex flex-wrap gap-1 pt-0.5">
                  {knownProjects.slice(0, 6).map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => setWorkdirPath(p.path)}
                      className={cn(
                        'rounded border px-2 py-0.5 text-[11px] transition-colors',
                        workdirPath === p.path
                          ? 'border-primary/60 bg-primary/10 text-primary'
                          : 'border-border/80 bg-muted/40 text-muted-foreground hover:text-foreground',
                      )}
                    >
                      {p.name}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Default Model & Permission Mode */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label className="font-medium text-foreground">{t.settingsDefaultModel}</label>
              <select
                data-testid="settings-default-model"
                value={defaultModel}
                onChange={(e) => setDefaultModel(e.target.value)}
                className="h-8 w-full rounded-md border bg-background px-2 text-xs text-foreground outline-none"
              >
                {modelOptions.map((m) => (
                  <option key={m.value || '__default'} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <label className="font-medium text-foreground">{t.settingsDefaultPermission}</label>
              <select
                data-testid="settings-default-permission"
                value={defaultPermission}
                onChange={(e) => setDefaultPermission(e.target.value)}
                className="h-8 w-full rounded-md border bg-background px-2 text-xs text-foreground outline-none"
              >
                {permOptions.map((p) => (
                  <option key={p.value} value={p.value}>
                    {p.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Default Chat Window Theme (FB Messenger style) */}
          <div className="space-y-1.5">
            <label className="flex items-center gap-1.5 font-medium text-foreground">
              <Palette className="size-3.5 text-muted-foreground" />
              {t.settingsDefaultChatTheme}
            </label>
            <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
              {CHAT_THEMES.map((theme) => {
                const active = defaultChatTheme === theme.id;
                return (
                  <button
                    key={theme.id}
                    type="button"
                    data-testid={`settings-chat-theme-${theme.id}`}
                    onClick={() => setDefaultChatTheme(theme.id)}
                    className={cn(
                      'flex items-center gap-2 rounded-md border px-2 py-1.5 text-left text-xs transition-colors',
                      active
                        ? 'border-primary bg-primary/12 font-medium text-foreground'
                        : 'border-border bg-card text-muted-foreground hover:text-foreground',
                    )}
                  >
                    <span
                      className="flex size-4 shrink-0 items-center justify-center rounded-full shadow-xs ring-1 ring-black/15"
                      style={{ background: theme.swatch }}
                    >
                      {active && <Check className="size-2.5 text-white" />}
                    </span>
                    <span className="truncate">{getChatThemeLabel(theme.id, selectedLocale)}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Session Avatars & Persona Names toggles */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label className="flex items-center gap-1.5 font-medium text-foreground">
                <Smile className="size-3.5 text-muted-foreground" />
                {t.settingsSessionAvatars}
              </label>
              <div className="flex items-center gap-1">
                <SessionAvatar sessionId="preview-nova" size="xs" />
                <SessionAvatar sessionId="preview-milo" size="xs" />
                <SessionAvatar sessionId="preview-luna" size="xs" />
              </div>
            </div>
            <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
              <button
                type="button"
                role="switch"
                aria-checked={showSidebarAvatars}
                data-testid="settings-toggle-sidebar-avatars"
                onClick={() => setShowSidebarAvatars((v) => !v)}
                className={cn(
                  'flex items-center justify-between gap-2 rounded-md border px-2.5 py-2 text-left text-xs transition-colors',
                  showSidebarAvatars
                    ? 'border-primary bg-primary/12 font-medium text-foreground'
                    : 'border-border bg-card text-muted-foreground hover:text-foreground',
                )}
              >
                <span>{t.settingsShowSidebarAvatars}</span>
                <span
                  className={cn(
                    'flex size-4 shrink-0 items-center justify-center rounded border transition-colors',
                    showSidebarAvatars
                      ? 'border-primary bg-primary text-primary-foreground'
                      : 'border-border bg-background',
                  )}
                >
                  {showSidebarAvatars && <Check className="size-3" />}
                </span>
              </button>
              <button
                type="button"
                role="switch"
                aria-checked={showChatAvatars}
                data-testid="settings-toggle-chat-avatars"
                onClick={() => setShowChatAvatars((v) => !v)}
                className={cn(
                  'flex items-center justify-between gap-2 rounded-md border px-2.5 py-2 text-left text-xs transition-colors',
                  showChatAvatars
                    ? 'border-primary bg-primary/12 font-medium text-foreground'
                    : 'border-border bg-card text-muted-foreground hover:text-foreground',
                )}
              >
                <span>{t.settingsShowChatAvatars}</span>
                <span
                  className={cn(
                    'flex size-4 shrink-0 items-center justify-center rounded border transition-colors',
                    showChatAvatars
                      ? 'border-primary bg-primary text-primary-foreground'
                      : 'border-border bg-background',
                  )}
                >
                  {showChatAvatars && <Check className="size-3" />}
                </span>
              </button>
            </div>
            <p className="text-[11px] text-muted-foreground">{t.settingsAvatarsHint}</p>
          </div>

          {/* Composer Auto-Grow Max Height */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label className="flex items-center gap-1.5 font-medium text-foreground">
                <ArrowUpDown className="size-3.5 text-muted-foreground" />
                {t.settingsComposerMaxHeight}
              </label>
              <span className="font-mono text-[11px] font-medium text-primary tabular-nums">
                {composerMaxHeight}px
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1">
                {[140, 220, 340, 480].map((px) => (
                  <button
                    key={px}
                    type="button"
                    data-testid={`settings-composer-max-height-${px}`}
                    onClick={() => setComposerMaxHeight(px)}
                    className={cn(
                      'rounded-md border px-2 py-1 font-mono text-[11px] tabular-nums transition-colors',
                      composerMaxHeight === px
                        ? 'border-primary bg-primary/12 font-medium text-foreground'
                        : 'border-border bg-card text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {px}px
                  </button>
                ))}
              </div>
              <input
                type="range"
                data-testid="settings-composer-max-height-slider"
                min={MIN_COMPOSER_MAX_HEIGHT}
                max={MAX_COMPOSER_MAX_HEIGHT}
                step={20}
                value={composerMaxHeight}
                onChange={(e) => setComposerMaxHeight(clampComposerMaxHeight(Number(e.target.value)))}
                className="h-1.5 min-w-[120px] flex-1 cursor-pointer accent-primary"
                aria-label={t.settingsComposerMaxHeight}
              />
            </div>
            <p className="text-[11px] text-muted-foreground">
              {t.settingsComposerMaxHeightHint(composerMaxHeight)}
            </p>
          </div>

          {/* Server LAN Remote Access Policy (localhost owner only) */}
          {!isRemote && (
            <div className="space-y-1.5">
              <label className="flex items-center gap-1.5 font-medium text-foreground">
                <Wifi className="size-3.5 text-muted-foreground" />
                {t.settingsLanPolicy}
              </label>
              <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                <button
                  type="button"
                  data-testid="settings-lan-policy-ask"
                  onClick={() => setLanAccessPolicy('ask')}
                  className={cn(
                    'rounded-md border px-3 py-2 text-left transition-colors',
                    lanAccessPolicy === 'ask'
                      ? 'border-primary bg-primary/12 text-foreground'
                      : 'border-border bg-card text-muted-foreground hover:text-foreground',
                  )}
                >
                  <div className="font-medium">{t.settingsLanPolicyAsk}</div>
                  <div className="mt-0.5 text-[10px] opacity-80">{t.settingsLanPolicyAskDesc}</div>
                </button>
                <button
                  type="button"
                  data-testid="settings-lan-policy-allow"
                  onClick={() => setLanAccessPolicy('allow')}
                  className={cn(
                    'rounded-md border px-3 py-2 text-left transition-colors',
                    lanAccessPolicy === 'allow'
                      ? 'border-primary bg-primary/12 text-foreground'
                      : 'border-border bg-card text-muted-foreground hover:text-foreground',
                  )}
                >
                  <div className="font-medium">{t.settingsLanPolicyAllow}</div>
                  <div className="mt-0.5 text-[10px] opacity-80">{t.settingsLanPolicyAllowDesc}</div>
                </button>
              </div>
            </div>
          )}

          <Separator />

          {/* Theme & Web Client Auth Management */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Button type="button" variant="outline" size="sm" className="h-8 gap-1.5 text-xs" onClick={onToggleTheme}>
              {dark ? <Sun className="size-3.5" /> : <Moon className="size-3.5" />}
              {dark
                ? locale === 'zh-TW'
                  ? '切換亮色'
                  : locale === 'ja'
                    ? 'ライトテーマ'
                    : locale === 'ko'
                      ? '라이트 모드'
                      : 'Light theme'
                : locale === 'zh-TW'
                  ? '切換暗色'
                  : locale === 'ja'
                    ? 'ダークテーマ'
                    : locale === 'ko'
                      ? '다크 모드'
                      : 'Dark theme'}
            </Button>

            {!isRemote && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 gap-1.5 text-xs"
                onClick={() => {
                  onOpenChange(false);
                  onOpenClients();
                }}
              >
                <ShieldCheck className="size-3.5 text-primary" />
                {t.settingsClientsEntry}
              </Button>
            )}
          </div>

          <div className="flex items-center justify-end gap-2 pt-1">
            {savedNotice && (
              <span className="text-xs font-medium text-[var(--status-active)]">{t.settingsSaved}</span>
            )}
            <Button type="button" variant="ghost" size="sm" onClick={() => onOpenChange(false)}>
              {t.cancel}
            </Button>
            <Button type="button" size="sm" data-testid="settings-save-btn" disabled={saving} onClick={handleSave}>
              {t.save}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
