import { useEffect, useState } from 'react';
import { Check, RotateCcw, Shuffle } from 'lucide-react';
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
import { SessionAvatar } from '@/components/SessionAvatar';
import {
  AVATAR_PALETTES,
  AVATAR_VARIANTS,
  QUICK_AVATAR_EMOJIS,
  getSessionPersona,
  type SessionAvatarVariant,
} from '@/lib/session-avatar';
import { getMessages, type Locale } from '@/lib/i18n';
import { useImeGuard } from '@/lib/ime';
import type { SessionAvatarOverride } from '@/lib/types';
import { cn } from '@/lib/utils';

interface AvatarPersonaDialogProps {
  open: boolean;
  sessionId: string;
  sessionTitle?: string | null;
  isRenamed?: boolean;
  avatar?: SessionAvatarOverride | null;
  locale: Locale;
  onOpenChange: (open: boolean) => void;
  onSave: (avatar: SessionAvatarOverride | null) => Promise<void> | void;
}

export function AvatarPersonaDialog({
  open,
  sessionId,
  sessionTitle,
  isRenamed = false,
  avatar,
  locale,
  onOpenChange,
  onSave,
}: AvatarPersonaDialogProps) {
  const t = getMessages(locale);
  const { compositionProps, isComposingEvent } = useImeGuard();
  const basePersona = getSessionPersona(sessionId, null, sessionTitle, isRenamed);
  const currentPersona = getSessionPersona(sessionId, avatar, sessionTitle, isRenamed);

  const initialInputName = (
    cur: ReturnType<typeof getSessionPersona>,
    base: ReturnType<typeof getSessionPersona>,
  ) => {
    if (cur.hasCustomName) return cur.name;
    // If session has a user-renamed title (distinct from shortId), prefill it so
    // editing color/emoji alone keeps the renamed title; deleting all text clears back to shortId.
    if (base.defaultName !== base.shortId) return base.defaultName;
    // Unrenamed session with no custom nickname: leave input empty so shortId shows as default placeholder.
    return '';
  };

  const [name, setName] = useState(() => initialInputName(currentPersona, basePersona));
  const [variant, setVariant] = useState<SessionAvatarVariant>(currentPersona.variant);
  const [paletteId, setPaletteId] = useState<string>(currentPersona.palette.id);
  const [emoji, setEmoji] = useState<string | null>(currentPersona.emoji);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    const base = getSessionPersona(sessionId, null, sessionTitle, isRenamed);
    const cur = getSessionPersona(sessionId, avatar, sessionTitle, isRenamed);
    setName(initialInputName(cur, base));
    setVariant(cur.variant);
    setPaletteId(cur.palette.id);
    setEmoji(cur.emoji);
  }, [open, sessionId, sessionTitle, isRenamed, avatar]);

  const previewOverride: SessionAvatarOverride = {
    name: name.trim() || basePersona.shortId,
    variant,
    palette: paletteId,
    emoji,
  };

  const handleRandomize = () => {
    const nextPalette = AVATAR_PALETTES[Math.floor(Math.random() * AVATAR_PALETTES.length)].id;
    const nextVariant = AVATAR_VARIANTS[Math.floor(Math.random() * AVATAR_VARIANTS.length)];
    setPaletteId(nextPalette);
    setVariant(nextVariant);
    setEmoji(null);
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const trimmedName = name.trim().slice(0, 32);
      // Clearing the nickname input always defaults to the short session ID.
      // For renamed sessions (where defaultName is the renamed title), explicitly
      // persist shortId so an empty input overrides the renamed title back to session ID.
      let customName: string | null = null;
      if (!trimmedName) {
        customName =
          basePersona.defaultName !== basePersona.shortId ? basePersona.shortId : null;
      } else if (trimmedName !== basePersona.defaultName) {
        customName = trimmedName;
      }
      const isDefault =
        !customName &&
        variant === basePersona.variant &&
        paletteId === basePersona.palette.id &&
        !emoji;

      await onSave(
        isDefault
          ? null
          : {
              name: customName,
              variant,
              palette: paletteId,
              emoji: emoji || null,
            },
      );
      onOpenChange(false);
    } finally {
      setSaving(false);
    }
  };

  const handleReset = async () => {
    setSaving(true);
    try {
      await onSave(null);
      onOpenChange(false);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md" data-testid="avatar-editor-dialog">
        <DialogHeader>
          <DialogTitle className="text-base">{t.avatarEditorTitle}</DialogTitle>
          <DialogDescription className="text-xs">{t.avatarEditorDesc}</DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-1">
          {/* Live Preview + Name Input */}
          <div className="flex items-center gap-3.5 rounded-xl border bg-muted/25 p-3">
            <SessionAvatar
              sessionId={sessionId}
              override={previewOverride}
              size="xl"
              testId="avatar-editor-preview"
            />
            <div className="min-w-0 flex-1 space-y-1.5">
              <label
                htmlFor="avatar-persona-name-input"
                className="block text-[11px] font-medium text-muted-foreground"
              >
                {t.avatarEditorNameLabel}
              </label>
              <Input
                id="avatar-persona-name-input"
                data-testid="avatar-persona-name-input"
                value={name}
                maxLength={32}
                onChange={(e) => setName(e.target.value)}
                {...compositionProps}
                onKeyDown={(e) => {
                  if (isComposingEvent(e)) return;
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleSave();
                  }
                }}
                placeholder={basePersona.shortId}
                className="h-8 text-xs"
              />
            </div>
          </div>

          {/* 8 Illustrated Companion Styles */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-foreground">{t.avatarEditorStyleLabel}</span>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                data-testid="avatar-editor-randomize-btn"
                onClick={handleRandomize}
                className="h-6 gap-1 px-2 text-[11px] text-muted-foreground hover:text-foreground"
              >
                <Shuffle className="size-3" />
                <span>{t.avatarEditorRandomize}</span>
              </Button>
            </div>
            <div className="grid grid-cols-4 gap-2 sm:grid-cols-8">
              {AVATAR_VARIANTS.map((v) => {
                const selected = !emoji && variant === v;
                return (
                  <button
                    key={v}
                    type="button"
                    data-testid={`avatar-style-option-${v}`}
                    onClick={() => {
                      setEmoji(null);
                      setVariant(v);
                    }}
                    className={cn(
                      'flex items-center justify-center rounded-lg border p-1.5 transition-all hover:scale-105',
                      selected
                        ? 'border-primary bg-primary/12 ring-2 ring-primary/30'
                        : 'border-border/70 bg-card hover:border-foreground/30',
                    )}
                    aria-label={`Style ${v + 1}`}
                  >
                    <SessionAvatar
                      sessionId={sessionId}
                      override={{ variant: v, palette: paletteId, emoji: null }}
                      size="md"
                    />
                  </button>
                );
              })}
            </div>
          </div>

          {/* 12 Gradient Color Palettes */}
          <div className="space-y-1.5">
            <span className="block text-xs font-medium text-foreground">{t.avatarEditorColorLabel}</span>
            <div className="grid grid-cols-6 justify-items-center gap-2">
              {AVATAR_PALETTES.map((p) => {
                const selected = paletteId === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    data-testid={`avatar-palette-option-${p.id}`}
                    onClick={() => setPaletteId(p.id)}
                    className={cn(
                      'flex size-7 items-center justify-center rounded-full shadow-xs ring-2 transition-transform hover:scale-110',
                      selected ? 'ring-primary ring-offset-2 ring-offset-background' : 'ring-black/15',
                    )}
                    style={{ background: `linear-gradient(135deg, ${p.bgFrom}, ${p.bgTo})` }}
                    aria-label={p.id}
                    title={p.id}
                  >
                    {selected && <Check className="size-3.5 text-white" />}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Quick Emoji Presets */}
          <div className="space-y-1.5">
            <span className="block text-xs font-medium text-foreground">{t.avatarEditorEmojiLabel}</span>
            <div className="grid grid-cols-6 justify-items-center gap-1.5">
              {QUICK_AVATAR_EMOJIS.map((em) => {
                const selected = emoji === em;
                return (
                  <button
                    key={em}
                    type="button"
                    data-testid={`avatar-emoji-option-${em}`}
                    onClick={() => setEmoji((cur) => (cur === em ? null : em))}
                    className={cn(
                      'flex size-8 items-center justify-center rounded-lg border text-base transition-all hover:scale-105',
                      selected
                        ? 'border-primary bg-primary/12 ring-2 ring-primary/30'
                        : 'border-border/70 bg-card hover:border-foreground/30',
                    )}
                    aria-label={em}
                  >
                    {em}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <DialogFooter className="flex-row items-center justify-between gap-2 sm:justify-between">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            data-testid="avatar-editor-reset-btn"
            disabled={saving}
            onClick={handleReset}
            className="gap-1.5 text-xs text-muted-foreground hover:text-foreground"
          >
            <RotateCcw className="size-3.5" />
            <span>{t.avatarEditorReset}</span>
          </Button>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={saving}
              onClick={() => onOpenChange(false)}
              className="text-xs"
            >
              {t.cancel}
            </Button>
            <Button
              type="button"
              size="sm"
              data-testid="avatar-editor-save-btn"
              disabled={saving}
              onClick={handleSave}
              className="text-xs"
            >
              {t.save}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
