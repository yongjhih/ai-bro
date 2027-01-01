import { useEffect, useState } from 'react';
import { FolderGit2, Loader2, SquarePen, Terminal } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { cn } from '@/lib/utils';
import { api } from '@/lib/api';
import { getMessages, type Locale } from '@/lib/i18n';
import { useImeGuard } from '@/lib/ime';
import type { ProjectNode } from '@/lib/types';

export type LaunchableAdapterId = 'claude-code' | 'agy' | 'codex' | 'opencode';

export interface NewSessionPreset {
  projectPath?: string;
  projectName?: string;
  adapterId?: LaunchableAdapterId;
  source?: 'global' | 'project';
}

const ADAPTER_OPTIONS: Array<{ id: LaunchableAdapterId; label: string }> = [
  { id: 'agy', label: 'Antigravity' },
  { id: 'claude-code', label: 'Claude Code' },
  { id: 'codex', label: 'Codex' },
  { id: 'opencode', label: 'opencode' },
];

export function NewSessionDialog({
  open,
  preset,
  projects,
  locale,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  preset: NewSessionPreset | null;
  projects: ProjectNode[];
  locale: Locale;
  onOpenChange: (open: boolean) => void;
  onCreated?: () => void;
}) {
  const t = getMessages(locale);
  const { compositionProps, isComposingEvent } = useImeGuard();
  const [projectPath, setProjectPath] = useState('');
  const [adapterId, setAdapterId] = useState<LaunchableAdapterId>('claude-code');
  const [prompt, setPrompt] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const realProjects = projects.filter((p) => p.path && p.path.startsWith('/'));

  useEffect(() => {
    if (!open) return;
    setError(null);
    setNotice(null);
    setPrompt('');

    const defaultProj =
      preset?.projectPath && preset.projectPath.startsWith('/')
        ? preset.projectPath
        : realProjects[0]?.path || '';
    setProjectPath(defaultProj);

    if (preset?.adapterId) {
      setAdapterId(preset.adapterId);
    } else {
      const matched = projects.find((p) => p.path === defaultProj);
      const topAdapter = matched?.sessions[0]?.adapterId;
      if (topAdapter === 'agy' || topAdapter === 'claude-code' || topAdapter === 'codex' || topAdapter === 'opencode') {
        setAdapterId(topAdapter);
      } else {
        setAdapterId('claude-code');
      }
    }
  }, [open, preset, projects]);

  const handleSubmit = async () => {
    const trimmedPath = projectPath.trim();
    if (!trimmedPath || busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.createSession({
        projectPath: trimmedPath,
        adapterId,
        prompt: prompt.trim() || undefined,
      });
      setNotice(t.newSessionLaunched(res.launchedIn || 'terminal'));
      onCreated?.();
      window.setTimeout(() => {
        onOpenChange(false);
      }, 900);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg" data-testid="new-session-dialog">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <SquarePen className="size-4 text-primary" />
            <span>{t.newSessionTitle}</span>
          </DialogTitle>
          <DialogDescription className="text-xs">{t.newSessionDesc}</DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-3.5 py-1">
          {/* Project selector + custom directory input */}
          <div className="flex flex-col gap-1.5">
            <label htmlFor="new-session-project-path" className="text-xs font-medium text-foreground">
              {t.newSessionProjectLabel}
            </label>
            {realProjects.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {realProjects.slice(0, 8).map((p) => {
                  const active = projectPath === p.path;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => {
                        setProjectPath(p.path);
                        const a = p.sessions[0]?.adapterId;
                        if (a === 'agy' || a === 'claude-code' || a === 'codex' || a === 'opencode') {
                          setAdapterId(a);
                        }
                      }}
                      className={cn(
                        'inline-flex max-w-44 items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition-colors',
                        active
                          ? 'border-primary bg-primary/10 text-primary'
                          : 'border-border bg-muted/40 text-muted-foreground hover:bg-accent hover:text-foreground',
                      )}
                      title={p.path}
                    >
                      <FolderGit2 className="size-3 shrink-0" />
                      <span className="truncate">{p.name}</span>
                    </button>
                  );
                })}
              </div>
            )}
            <Input
              id="new-session-project-path"
              value={projectPath}
              onChange={(e) => setProjectPath(e.target.value)}
              placeholder={t.newSessionProjectPlaceholder}
              className="font-mono text-xs"
            />
          </div>

          {/* Adapter / AI coding tool */}
          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-foreground">{t.newSessionToolLabel}</span>
            <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
              {ADAPTER_OPTIONS.map((opt) => {
                const active = adapterId === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setAdapterId(opt.id)}
                    className={cn(
                      'flex items-center justify-center gap-1 rounded-md border px-2 py-1.5 text-xs font-medium transition-colors',
                      active
                        ? 'border-primary bg-primary text-primary-foreground'
                        : 'border-border bg-background text-muted-foreground hover:bg-accent hover:text-foreground',
                    )}
                  >
                    <Terminal className="size-3 shrink-0" />
                    <span className="truncate">{opt.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Optional initial prompt */}
          <div className="flex flex-col gap-1.5">
            <label htmlFor="new-session-prompt" className="text-xs font-medium text-foreground">
              {t.newSessionPromptLabel}
            </label>
            <Textarea
              id="new-session-prompt"
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              {...compositionProps}
              onKeyDown={(e) => {
                if (isComposingEvent(e)) return;
                if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                  e.preventDefault();
                  handleSubmit();
                }
              }}
              placeholder={t.newSessionPromptPlaceholder}
              rows={3}
              className="resize-none text-xs"
            />
          </div>

          {notice && (
            <Alert>
              <AlertDescription className="text-xs">{notice}</AlertDescription>
            </Alert>
          )}
          {error && (
            <Alert variant="destructive">
              <AlertDescription className="text-xs">{error}</AlertDescription>
            </Alert>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
            {t.cancel}
          </Button>
          <Button onClick={handleSubmit} disabled={!projectPath.trim() || busy} className="gap-1.5">
            {busy ? <Loader2 className="size-3.5 animate-spin" /> : <SquarePen className="size-3.5" />}
            <span>{busy ? t.newSessionStarting : t.newSessionStart}</span>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
