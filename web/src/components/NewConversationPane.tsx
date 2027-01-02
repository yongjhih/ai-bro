import { type DragEvent, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  Cpu,
  FolderGit2,
  Loader2,
  Paperclip,
  PanelLeft,
  Send,
  Shield,
  Sparkles,
  Terminal,
  Upload,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Separator } from '@/components/ui/separator';
import { InlineCodeComposer } from './InlineCodeComposer';
import { LiveActivityFeed } from './LiveActivityFeed';
import { RichMessageContent } from './RichMessageContent';
import type { LaunchableAdapterId, NewSessionPreset } from './NewSessionDialog';
import { api } from '@/lib/api';
import {
  handleFenceEnter,
  insertCodeIndent,
  isCursorInsideCodeFence,
  wrapSelectionWithBacktick,
} from '@/lib/code-fence';
import { resolveChatThemeId } from '@/lib/chat-themes';
import { getMessages, type Locale } from '@/lib/i18n';
import { useImeGuard } from '@/lib/ime';
import { shouldEnterInsertNewline } from '@/lib/use-viewport';
import {
  getAdapterList,
  getModelOptions,
  getPermissionModeOptions,
  subscribeRuntimeAdapters,
} from '@/lib/model-options';
import { applyReadlineKey, type ReadlineHistoryState } from '@/lib/readline';
import { applyVimNormalKey, type VimMode, type VimPendingOp, type VimUndoEntry } from '@/lib/vim-mode';
import type { AppSettings, ProjectNode, UploadedAttachment } from '@/lib/types';
import { cn } from '@/lib/utils';

function resolveInitialProjectPath(
  preset: NewSessionPreset | null,
  settings: AppSettings | null | undefined,
  knownProjects: ProjectNode[],
): string {
  if (preset?.source === 'project' && preset.projectPath) {
    return preset.projectPath;
  }
  if (preset?.projectPath) {
    return preset.projectPath;
  }
  if (settings) {
    if (settings.defaultWorkdirMode === 'fixed' && settings.defaultWorkdirPath) {
      return settings.defaultWorkdirPath;
    }
    if (settings.lastUsedWorkdir) {
      return settings.lastUsedWorkdir;
    }
    if (settings.defaultWorkdirPath) {
      return settings.defaultWorkdirPath;
    }
  }
  return knownProjects[0]?.path || '';
}

export function NewConversationPane({
  preset,
  settings,
  projects,
  locale,
  isPhone = false,
  isTouchOnly = false,
  sidebarOpen,
  onToggleSidebar,
  onSessionStarted,
}: {
  preset: NewSessionPreset | null;
  settings?: AppSettings | null;
  projects: ProjectNode[];
  locale: Locale;
  isPhone?: boolean;
  isTouchOnly?: boolean;
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
  onBack?: () => void;
  onForward?: () => void;
  onSessionStarted: (sessionId: string | null) => void;
}) {
  const t = getMessages(locale);
  const { isComposingEvent, compositionProps } = useImeGuard();
  const [adapterOptions, setAdapterOptions] = useState(() => getAdapterList());
  useEffect(() => subscribeRuntimeAdapters(() => setAdapterOptions(getAdapterList())), []);
  const ADAPTER_OPTIONS = adapterOptions;

  const knownProjects = useMemo(
    () =>
      projects.filter(
        (p) => p.path && p.path !== 'antigravity' && (p.path.startsWith('/') || /^[A-Za-z]:[\\/]/.test(p.path)),
      ),
    [projects],
  );

  const [projectPath, setProjectPath] = useState(() =>
    resolveInitialProjectPath(preset, settings, knownProjects),
  );
  const [customPathOpen, setCustomPathOpen] = useState(false);
  const [adapterId, setAdapterId] = useState<LaunchableAdapterId>(
    () => preset?.adapterId || settings?.defaultAdapter || 'agy',
  );
  const [model, setModel] = useState(() => settings?.defaultModel || '');
  const [permissionMode, setPermissionMode] = useState(
    () => settings?.defaultPermissionMode || 'default',
  );

  const [draft, setDraft] = useState(() => {
    try {
      const saved = window.sessionStorage.getItem('ai-chat:new-chat-draft');
      if (saved) return JSON.parse(saved).draft || '';
    } catch {
      // ignore
    }
    return '';
  });
  const [attachments, setAttachments] = useState<UploadedAttachment[]>(() => {
    try {
      const saved = window.sessionStorage.getItem('ai-chat:new-chat-draft');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed.attachments)) return parsed.attachments;
      }
    } catch {
      // ignore
    }
    return [];
  });
  const [uploading, setUploading] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [starting, setStarting] = useState(false);
  const [startingTerminal, setStartingTerminal] = useState(false);
  const [submittedPrompt, setSubmittedPrompt] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [vimMode, setVimMode] = useState<VimMode>('insert');
  const [vimPending, setVimPending] = useState<VimPendingOp>('');
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const pendingCursorRef = useRef<number | null>(null);
  const killRingRef = useRef('');
  const registerLinewiseRef = useRef(false);
  const vimUndoRef = useRef<VimUndoEntry[]>([]);
  const readlineHistoryRef = useRef<ReadlineHistoryState>({ index: -1, savedDraft: '' });
  const dragDepthRef = useRef(0);
  const handledDropsRef = useRef(new WeakSet<Event>());
  const handleFilesRef = useRef<(fileList: FileList | File[]) => Promise<void>>(async () => {});

  useEffect(() => {
    const resolved = resolveInitialProjectPath(preset, settings, knownProjects);
    if (resolved) setProjectPath(resolved);
    setAdapterId(preset?.adapterId || settings?.defaultAdapter || 'agy');
    setModel(settings?.defaultModel || '');
    setPermissionMode(settings?.defaultPermissionMode || 'default');
  }, [preset, settings, knownProjects]);

  useEffect(() => {
    try {
      if (draft || attachments.length > 0) {
        window.sessionStorage.setItem(
          'ai-chat:new-chat-draft',
          JSON.stringify({ draft, attachments }),
        );
      } else {
        window.sessionStorage.removeItem('ai-chat:new-chat-draft');
      }
    } catch {
      // ignore
    }
  }, [draft, attachments]);

  useEffect(() => {
    textareaRef.current?.focus();
  }, [preset]);

  useLayoutEffect(() => {
    const pos = pendingCursorRef.current;
    if (pos === null) return;
    pendingCursorRef.current = null;
    const el = textareaRef.current;
    if (el) {
      el.focus();
      el.setSelectionRange(pos, pos);
    }
  }, [draft]);

  const applyDraftWithCursor = (nextText: string, nextCursor: number) => {
    pendingCursorRef.current = nextCursor;
    setDraft(nextText);
  };

  const handleFiles = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (files.length === 0) return;
    setUploading(true);
    setError(null);
    try {
      const uploaded: UploadedAttachment[] = [];
      for (const file of files) {
        if (file.size > 15 * 1024 * 1024) {
          setError(`${file.name}: max 15 MB`);
          continue;
        }
        const dataBase64 = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => {
            const res = String(reader.result || '');
            resolve(res.includes(',') ? res.split(',')[1] : res);
          };
          reader.onerror = () => reject(new Error('Failed to read file'));
          reader.readAsDataURL(file);
        });
        const res = await api.uploadFile({
          filename: file.name,
          mimeType: file.type || 'application/octet-stream',
          dataBase64,
        });
        uploaded.push(res.upload);
      }
      if (uploaded.length > 0) setAttachments((prev) => [...prev, ...uploaded]);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setUploading(false);
    }
  };

  const isFileDrag = (dt: DataTransfer | null | undefined) => {
    if (!dt) return false;
    if (dt.files && dt.files.length > 0) return true;
    const types = Array.from(dt.types || []);
    return types.includes('Files') || types.includes('application/x-moz-file');
  };

  handleFilesRef.current = handleFiles;

  useEffect(() => {
    const hasBlockingDialog = () =>
      Boolean(document.querySelector('[role="dialog"], [role="alertdialog"]'));
    const onWinDragEnter = (e: globalThis.DragEvent) => {
      if (!isFileDrag(e.dataTransfer)) return;
      e.preventDefault();
      if (hasBlockingDialog()) return;
      if (document.querySelector('[role="menu"]')) {
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      }
      dragDepthRef.current += 1;
      setDragActive(true);
    };
    const onWinDragOver = (e: globalThis.DragEvent) => {
      if (!isFileDrag(e.dataTransfer)) return;
      e.preventDefault();
      if (e.dataTransfer && !hasBlockingDialog()) e.dataTransfer.dropEffect = 'copy';
    };
    const onWinDragLeave = (e: globalThis.DragEvent) => {
      if (!isFileDrag(e.dataTransfer)) return;
      if (hasBlockingDialog()) return;
      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
      if (dragDepthRef.current === 0) setDragActive(false);
    };
    const onWinDrop = (e: globalThis.DragEvent) => {
      if (!isFileDrag(e.dataTransfer)) return;
      e.preventDefault();
      dragDepthRef.current = 0;
      setDragActive(false);
      if (hasBlockingDialog()) return;
      if (handledDropsRef.current.has(e)) return;
      handledDropsRef.current.add(e);
      const files = extractDroppedFiles(e.dataTransfer);
      if (files.length > 0) handleFilesRef.current(files);
    };
    window.addEventListener('dragenter', onWinDragEnter, true);
    window.addEventListener('dragover', onWinDragOver, true);
    window.addEventListener('dragleave', onWinDragLeave, true);
    window.addEventListener('drop', onWinDrop, true);
    return () => {
      window.removeEventListener('dragenter', onWinDragEnter, true);
      window.removeEventListener('dragover', onWinDragOver, true);
      window.removeEventListener('dragleave', onWinDragLeave, true);
      window.removeEventListener('drop', onWinDrop, true);
    };
  }, []);

  const extractDroppedFiles = (dt: DataTransfer | null | undefined): File[] => {
    if (!dt) return [];
    if (dt.files && dt.files.length > 0) return Array.from(dt.files);
    if (dt.items && dt.items.length > 0) {
      const out: File[] = [];
      for (const item of Array.from(dt.items)) {
        if (item.kind === 'file') {
          const f = item.getAsFile();
          if (f) out.push(f);
        }
      }
      return out;
    }
    return [];
  };

  const onDragEnter = (e: DragEvent) => {
    if (!isFileDrag(e.dataTransfer)) return;
    e.preventDefault();
    dragDepthRef.current += 1;
    setDragActive(true);
  };

  const onDragOver = (e: DragEvent) => {
    if (!isFileDrag(e.dataTransfer)) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
  };

  const onDragLeave = (e: DragEvent) => {
    if (!isFileDrag(e.dataTransfer)) return;
    e.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setDragActive(false);
  };

  const onDrop = (e: DragEvent) => {
    if (!isFileDrag(e.dataTransfer)) return;
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = 0;
    setDragActive(false);
    if (handledDropsRef.current.has(e.nativeEvent)) return;
    handledDropsRef.current.add(e.nativeEvent);
    const files = extractDroppedFiles(e.dataTransfer);
    if (files.length > 0) handleFiles(files);
  };

  const handleSend = async () => {
    const cleanText = draft.trim();
    if ((!cleanText && attachments.length === 0) || starting) return;
    const targetPath = projectPath.trim();
    if (!targetPath) {
      setError(locale === 'zh-TW' ? '請先選擇專案目錄' : 'Please select a project directory');
      return;
    }

    const attachmentLines = attachments.map((a) => `[Attachment: ${a.localPath}]`);
    const finalPrompt = [cleanText, ...attachmentLines].filter(Boolean).join('\n');

    setStarting(true);
    setError(null);
    setNotice(null);
    setSubmittedPrompt(finalPrompt);
    setDraft('');
    setAttachments([]);
    setVimMode('insert');
    setVimPending('');

    try {
      const res = await api.createSession({
        projectPath: targetPath,
        adapterId,
        prompt: finalPrompt,
        mode: 'headless',
        model: model || undefined,
        permissionMode: permissionMode || undefined,
      });
      if (!res.ok) {
        setError(res.error || 'Failed to start conversation');
        setDraft(cleanText);
        setSubmittedPrompt(null);
        return;
      }
      if (res.sessionId) {
        onSessionStarted(res.sessionId);
      } else {
        setNotice(t.newSessionLaunched(res.launchedIn || adapterId));
        onSessionStarted(null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setDraft(cleanText);
      setSubmittedPrompt(null);
    } finally {
      setStarting(false);
    }
  };

  const handleOpenInTerminal = async () => {
    const targetPath = projectPath.trim();
    if (!targetPath || startingTerminal) return;
    setStartingTerminal(true);
    setError(null);
    try {
      const res = await api.createSession({
        projectPath: targetPath,
        adapterId,
        prompt: draft.trim() || undefined,
        mode: 'terminal',
        model: model || undefined,
        permissionMode: permissionMode || undefined,
      });
      if (!res.ok) {
        setError(res.error || 'Failed to open terminal');
      } else {
        setNotice(t.newSessionLaunched(res.launchedIn || 'terminal'));
        setDraft('');
        onSessionStarted(null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setStartingTerminal(false);
    }
  };

  const selectedProjectName =
    knownProjects.find((p) => p.path === projectPath)?.name ||
    projectPath.split(/[\\/]/).filter(Boolean).pop() ||
    (locale === 'zh-TW' ? '選擇專案' : 'Select project');

  const activeChatTheme = resolveChatThemeId(null, settings?.defaultChatTheme);

  return (
    <div
      data-testid="new-conversation-pane"
      data-chat-theme={activeChatTheme}
      className="relative flex min-w-0 flex-1 flex-col bg-background"
      onDragEnter={onDragEnter}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      {dragActive && (
        <div className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center bg-background/85 backdrop-blur-xs">
          <div className="flex flex-col items-center gap-2 rounded-xl border-2 border-dashed border-primary bg-card px-8 py-6 text-center shadow-lg">
            <Upload className="size-8 text-primary" />
            <div className="text-sm font-semibold">{t.dropFilesHint}</div>
            <div className="text-xs text-muted-foreground">{t.dropFilesSub}</div>
          </div>
        </div>
      )}

      {/* Messenger Top Bar — inline Project & AI Tool selectors, zero modal! */}
      <header className="flex h-13 shrink-0 items-center justify-between gap-2 border-b px-3">
        <div className="flex min-w-0 items-center gap-1.5">
          <Button
            variant="ghost"
            size="icon"
            className="ai-chat-touch-target size-8 shrink-0"
            onClick={onToggleSidebar}
            title={t.toggleSidebar}
            aria-label={t.toggleSidebar}
          >
            {isPhone ? (
              <ChevronLeft className="size-5" />
            ) : (
              <PanelLeft className={cn('size-4', !sidebarOpen && 'text-primary')} />
            )}
          </Button>
          <Separator orientation="vertical" className="mx-1 h-5" />
          <Sparkles className="size-4 shrink-0 text-primary" />
          <h1 className="truncate text-sm font-semibold">{t.newSession}</h1>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {/* Compact Project selector */}
          <div className="flex items-center gap-1 rounded-md border bg-muted/40 px-2 py-1 text-xs">
            <FolderGit2 className="size-3.5 shrink-0 text-muted-foreground" />
            {customPathOpen || knownProjects.length === 0 ? (
              <Input
                data-testid="new-chat-project-input"
                value={projectPath}
                onChange={(e) => setProjectPath(e.target.value)}
                onBlur={() => {
                  if (knownProjects.some((p) => p.path === projectPath)) setCustomPathOpen(false);
                }}
                placeholder={t.newSessionProjectPlaceholder}
                className="h-6 w-48 border-0 bg-transparent px-1 font-mono text-xs shadow-none focus-visible:ring-0"
              />
            ) : (
              <select
                data-testid="new-chat-project-select"
                aria-label={t.newSessionProjectLabel}
                value={knownProjects.some((p) => p.path === projectPath) ? projectPath : '__custom__'}
                onChange={(e) => {
                  if (e.target.value === '__custom__') {
                    setCustomPathOpen(true);
                  } else {
                    setProjectPath(e.target.value);
                  }
                }}
                className="h-6 max-w-[180px] bg-transparent pr-1 text-xs font-medium text-foreground outline-none"
              >
                {knownProjects.map((p) => (
                  <option key={p.id} value={p.path}>
                    {p.name}
                  </option>
                ))}
                <option value="__custom__">{locale === 'zh-TW' ? '自訂路徑…' : 'Custom path…'}</option>
              </select>
            )}
          </div>

          {/* Compact AI Tool selector */}
          <select
            data-testid="new-chat-adapter-select"
            aria-label={t.newSessionToolLabel}
            value={adapterId}
            onChange={(e) => setAdapterId(e.target.value as LaunchableAdapterId)}
            className="h-8 rounded-md border bg-muted/40 px-2 text-xs font-medium text-foreground outline-none transition-colors hover:bg-muted"
          >
            {ADAPTER_OPTIONS.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.label}
              </option>
            ))}
          </select>

          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8 gap-1 text-xs"
            disabled={startingTerminal || !projectPath.trim()}
            onClick={handleOpenInTerminal}
            title={locale === 'zh-TW' ? '在終端機開啟互動分頁' : 'Open interactive terminal tab'}
          >
            {startingTerminal ? <Loader2 className="size-3.5 animate-spin" /> : <Terminal className="size-3.5" />}
            <span className="hidden md:inline">{locale === 'zh-TW' ? '終端開啟' : 'Terminal'}</span>
          </Button>
        </div>
      </header>

      {/* Main thread canvas */}
      <div className="chat-themed-canvas flex min-h-0 flex-1 flex-col overflow-y-auto px-4 py-6">
        {submittedPrompt ? (
          <div className="flex flex-1 flex-col gap-4">
            <div className="flex justify-end">
              <div className="chat-user-bubble max-w-[78%] rounded-2xl rounded-br-sm px-3.5 py-2.5 text-sm shadow-xs">
                <RichMessageContent text={submittedPrompt} variant="user" locale={locale} />
              </div>
            </div>
            {starting && (
              <LiveActivityFeed
                locale={locale}
                liveActivity={{
                  kind: 'thinking',
                  detail: `${ADAPTER_OPTIONS.find((a) => a.id === adapterId)?.label || adapterId} · ${selectedProjectName}`,
                }}
              />
            )}
          </div>
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 text-center">
            <div className="flex size-11 items-center justify-center rounded-2xl bg-primary/10 text-primary">
              <Sparkles className="size-5" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-foreground">
                {t.newSessionInProject(selectedProjectName)}
              </h2>
              <p className="mt-1 max-w-md text-xs text-muted-foreground">
                {locale === 'zh-TW'
                  ? '直接在下方輸入訊息即可開始對話（不需另外開終端機視窗），對話建立後會自動同步至此聊天串。'
                  : 'Type your first message below to start immediately — no modal or terminal window required.'}
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-1.5 pt-1">
              {ADAPTER_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setAdapterId(opt.id)}
                  className={cn(
                    'rounded-full border px-2.5 py-1 text-xs transition-colors',
                    adapterId === opt.id
                      ? 'border-primary/60 bg-primary/12 font-medium text-primary'
                      : 'border-border/80 bg-card text-muted-foreground hover:border-foreground/25 hover:text-foreground',
                  )}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Notices / Errors */}
      {error && (
        <div className="mx-3 mb-2 flex items-center justify-between gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-1.5 text-xs text-destructive">
          <span className="min-w-0 truncate">{error}</span>
          <button type="button" onClick={() => setError(null)} aria-label="Dismiss">
            <X className="size-3.5" />
          </button>
        </div>
      )}
      {notice && (
        <div className="mx-3 mb-2 flex items-center justify-between gap-2 rounded-md border border-primary/30 bg-primary/10 px-3 py-1.5 text-xs text-primary">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice(null)} aria-label="Dismiss">
            <X className="size-3.5" />
          </button>
        </div>
      )}

      {/* Full Messenger Composer (Model/Permission + Readline + Vim + Inline Code + Uploads) */}
      <div className="shrink-0 border-t bg-background px-3 py-2.5">
        <div className="mb-2 flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
          <label className="inline-flex items-center gap-1 rounded-md border border-border/75 bg-muted/35 px-2 py-0.5 transition-colors hover:border-foreground/25">
            <Cpu className="size-3 shrink-0 text-muted-foreground" />
            <select
              data-testid="composer-model-select"
              aria-label={t.modelLabel}
              value={model}
              onChange={(e) => setModel(e.target.value)}
              className="max-w-[180px] bg-transparent pr-1 text-[11px] font-medium text-foreground outline-none"
            >
              {getModelOptions(adapterId, model, locale).map((opt) => (
                <option key={opt.value || '__default'} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>
          <label className="inline-flex items-center gap-1 rounded-md border border-border/75 bg-muted/35 px-2 py-0.5 transition-colors hover:border-foreground/25">
            <Shield className="size-3 shrink-0 text-muted-foreground" />
            <select
              data-testid="composer-permission-select"
              aria-label={t.modeLabel}
              value={permissionMode}
              onChange={(e) => setPermissionMode(e.target.value)}
              className="max-w-[160px] bg-transparent pr-1 text-[11px] font-medium text-foreground outline-none"
            >
              {getPermissionModeOptions(adapterId, locale).map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>
        </div>

        {attachments.length > 0 && (
          <div className="mb-2 flex flex-wrap gap-2">
            {attachments.map((att) => (
              <div
                key={att.id}
                className="flex items-center gap-2 rounded-lg border bg-muted/60 px-2 py-1 text-xs"
              >
                {att.isImage ? (
                  <img
                    src={api.resolveUploadUrl(att.url)}
                    alt={att.filename}
                    className="size-7 rounded object-cover"
                  />
                ) : (
                  <Paperclip className="size-3.5 text-muted-foreground" />
                )}
                <span className="max-w-[160px] truncate">{att.filename}</span>
                <button
                  type="button"
                  onClick={() => setAttachments((prev) => prev.filter((a) => a.id !== att.id))}
                  aria-label={t.removeAttachment}
                  className="rounded p-0.5 text-muted-foreground hover:bg-background hover:text-foreground"
                >
                  <X className="size-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}

        <div className="flex items-end gap-2">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => {
              if (e.target.files?.length) handleFiles(e.target.files);
              e.target.value = '';
            }}
          />
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="size-11 shrink-0"
            disabled={uploading || starting}
            onClick={() => fileInputRef.current?.click()}
            title={uploading ? t.uploading : t.uploadFile}
            aria-label={uploading ? t.uploading : t.uploadFile}
          >
            <Paperclip className={cn('size-4', uploading && 'animate-pulse')} />
          </Button>
          <InlineCodeComposer
            textareaRef={textareaRef}
            value={draft}
            maxHeightPx={settings?.composerMaxHeight}
            enterKeyHint={
              shouldEnterInsertNewline({
                sendShortcut: settings?.sendShortcut || 'enter',
                isPhone,
                hasCoarsePointer: isTouchOnly,
                hasFinePointer: !isTouchOnly,
              })
                ? 'enter'
                : 'send'
            }
            placeholder={
              isPhone || isTouchOnly
                ? locale === 'zh-TW'
                  ? '輸入訊息…'
                  : locale === 'ja'
                    ? 'メッセージを入力…'
                    : locale === 'ko'
                      ? '메시지 입력…'
                      : 'Message…'
                : settings?.sendShortcut === 'shift_enter'
                  ? t.composerPlaceholderShiftEnter
                  : t.composerPlaceholder
            }
            vimMode={vimMode}
            vimPending={vimPending}
            onExitNormalMode={() => {
              setVimMode('insert');
              setVimPending('');
              textareaRef.current?.focus();
            }}
            onChange={(next) => {
              readlineHistoryRef.current = { index: -1, savedDraft: '' };
              setDraft(next);
            }}
            onPaste={(e) => {
              const files = extractDroppedFiles(e.clipboardData);
              if (files.length > 0) {
                e.preventDefault();
                handleFiles(files);
              }
            }}
            onCompositionStart={compositionProps.onCompositionStart}
            onCompositionEnd={compositionProps.onCompositionEnd}
            onKeyDown={(e) => {
              if (isComposingEvent(e)) return;
              const el = e.currentTarget;
              const currentText = el.value;
              const start = el.selectionStart ?? currentText.length;
              const end = el.selectionEnd ?? currentText.length;

              if (e.key === '`' && start !== end && !e.metaKey && !e.ctrlKey && !e.altKey) {
                const wrapped = wrapSelectionWithBacktick(currentText, start, end);
                if (wrapped) {
                  e.preventDefault();
                  setDraft(wrapped.nextText);
                  window.requestAnimationFrame(() => {
                    const ta = textareaRef.current;
                    if (ta) {
                      ta.focus();
                      ta.setSelectionRange(wrapped.nextCursorStart, wrapped.nextCursorEnd);
                    }
                  });
                  return;
                }
              }

              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                handleSend();
                return;
              }

              if (vimMode === 'normal') {
                const vr = applyVimNormalKey(e, currentText, start, {
                  pending: vimPending,
                  registerText: killRingRef.current,
                  registerLinewise: registerLinewiseRef.current,
                });
                if (vr?.handled) {
                  e.preventDefault();
                  e.stopPropagation();
                  setVimMode(vr.nextMode);
                  setVimPending(vr.nextPending);
                  if (vr.yankedText !== undefined) {
                    killRingRef.current = vr.yankedText;
                    registerLinewiseRef.current = Boolean(vr.yankedLinewise);
                  }
                  if (vr.submit) {
                    handleSend();
                    return;
                  }
                  if (vr.popUndo) {
                    const prev = vimUndoRef.current.pop();
                    if (prev) applyDraftWithCursor(prev.text, prev.cursor);
                    return;
                  }
                  if (vr.pushUndo) {
                    vimUndoRef.current.push({ text: currentText, cursor: start });
                    if (vimUndoRef.current.length > 50) vimUndoRef.current.shift();
                  }
                  if (vr.nextText !== undefined && vr.nextText !== currentText) {
                    applyDraftWithCursor(vr.nextText, vr.nextCursor);
                  } else {
                    el.setSelectionRange(vr.nextCursor, vr.nextCursor);
                  }
                  return;
                }
              }

              if (e.key === 'Escape' && !e.metaKey && !e.ctrlKey && !e.altKey) {
                e.preventDefault();
                e.stopPropagation();
                setVimMode('normal');
                setVimPending('');
                const lineStart = currentText.lastIndexOf('\n', Math.max(0, start - 1)) + 1;
                const nextPos = start > lineStart ? start - 1 : start;
                el.setSelectionRange(nextPos, nextPos);
                return;
              }

              const rl = applyReadlineKey(e, currentText, start, end, {
                killRing: killRingRef.current,
                history: [],
                historyState: readlineHistoryRef.current,
              });
              if (rl?.handled) {
                e.preventDefault();
                e.stopPropagation();
                if (rl.killedText !== undefined) {
                  killRingRef.current = rl.killedText;
                  registerLinewiseRef.current = false;
                }
                if (rl.nextHistory) readlineHistoryRef.current = rl.nextHistory;
                if (rl.nextText !== undefined && rl.nextText !== currentText) {
                  applyDraftWithCursor(rl.nextText, rl.nextCursor);
                } else {
                  el.setSelectionRange(rl.nextCursor, rl.nextCursor);
                }
                return;
              }

              if (e.key === 'Tab' && isCursorInsideCodeFence(currentText, start)) {
                e.preventDefault();
                const res = insertCodeIndent(currentText, start, end);
                applyDraftWithCursor(res.nextText, res.nextCursor);
                return;
              }

              if (e.key === 'Enter') {
                const enterInsertsNewline = shouldEnterInsertNewline({
                  sendShortcut: settings?.sendShortcut || 'enter',
                  isPhone,
                  hasCoarsePointer: isTouchOnly,
                  hasFinePointer: !isTouchOnly,
                });
                if (enterInsertsNewline) {
                  if (e.shiftKey) {
                    e.preventDefault();
                    handleSend();
                    return;
                  }
                  const fenceResult = handleFenceEnter(currentText, start, end);
                  if (fenceResult) {
                    e.preventDefault();
                    applyDraftWithCursor(fenceResult.nextText, fenceResult.nextCursor);
                  }
                  return;
                }
                if (!e.shiftKey) {
                  const fenceResult = handleFenceEnter(currentText, start, end);
                  if (fenceResult) {
                    e.preventDefault();
                    applyDraftWithCursor(fenceResult.nextText, fenceResult.nextCursor);
                    return;
                  }
                  e.preventDefault();
                  handleSend();
                }
              }
            }}
          />
          <Button
            type="button"
            data-testid="new-chat-send-btn"
            className="chat-accent-btn h-11 shrink-0 gap-1.5 border-0 px-4"
            disabled={starting || (!draft.trim() && attachments.length === 0)}
            onClick={handleSend}
          >
            {starting ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
            <span>{t.send}</span>
          </Button>
        </div>
      </div>
    </div>
  );
}
