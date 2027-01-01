import type { UploadedAttachment } from './types';

export interface ParsedAttachment {
  id: string;
  filename: string;
  localPath: string;
  url: string | null;
  isImage: boolean;
  size?: number;
}

const IMAGE_EXT_RE = /\.(png|jpe?g|gif|webp|bmp|avif|svg)$/i;
const ATTACHMENT_LINE_RE = /^\[Attachment:\s*(.+?)\]\s*$/;

function parseUploadPath(localPath: string): ParsedAttachment {
  const cleanPath = localPath.trim();
  const base = cleanPath.split(/[\\/]/).filter(Boolean).pop() || cleanPath;
  const uploadMatch = base.match(/^([a-f0-9]{8}-[a-f0-9]{3})-(.+)$/i);
  const isImage = IMAGE_EXT_RE.test(base);

  if (uploadMatch) {
    const id = uploadMatch[1];
    const filename = uploadMatch[2];
    return {
      id,
      filename,
      localPath: cleanPath,
      url: `/api/uploads/${encodeURIComponent(id)}/${encodeURIComponent(filename)}`,
      isImage,
    };
  }

  return {
    id: cleanPath,
    filename: base,
    localPath: cleanPath,
    url: null,
    isImage,
  };
}

/**
 * Extracts `[Attachment: <path>]` lines from a message (queued or historical)
 * and merges them with any explicit attachment metadata on the payload.
 */
export function parseMessageAttachments(
  text: string,
  explicitAttachments?: UploadedAttachment[] | null,
): { cleanText: string; attachments: ParsedAttachment[] } {
  const explicitByPath = new Map<string, UploadedAttachment>();
  for (const att of explicitAttachments || []) {
    if (att?.localPath) explicitByPath.set(att.localPath, att);
  }

  const found: ParsedAttachment[] = [];
  const seenKeys = new Set<string>();
  const keptLines: string[] = [];

  for (const line of String(text || '').split('\n')) {
    const m = line.trim().match(ATTACHMENT_LINE_RE);
    if (m) {
      const localPath = m[1].trim();
      const explicit = explicitByPath.get(localPath);
      const parsed: ParsedAttachment = explicit
        ? {
            id: explicit.id,
            filename: explicit.filename,
            localPath: explicit.localPath,
            url: explicit.url,
            isImage: explicit.isImage,
            size: explicit.size,
          }
        : parseUploadPath(localPath);
      const key = parsed.url || parsed.localPath;
      if (!seenKeys.has(key)) {
        seenKeys.add(key);
        found.push(parsed);
      }
      continue;
    }
    keptLines.push(line);
  }

  // Include any explicit attachments that weren't referenced as text lines
  for (const att of explicitAttachments || []) {
    const key = att.url || att.localPath;
    if (!seenKeys.has(key)) {
      seenKeys.add(key);
      found.push({
        id: att.id,
        filename: att.filename,
        localPath: att.localPath,
        url: att.url,
        isImage: att.isImage,
        size: att.size,
      });
    }
  }

  return {
    cleanText: keptLines.join('\n').trim(),
    attachments: found,
  };
}

/**
 * Safely enriches plain-text segments (outside fenced code blocks, inline code,
 * and existing Markdown links) so:
 * 1. Bare `https://...` URLs next to CJK punctuation (e.g. `（https://...）`) become clickable links.
 * 2. Plain `PR #15` mentions become clickable GitHub PR links (with hover preview) when `githubRepo` is known.
 */
export function enrichMarkdownLinks(markdown: string, githubRepo?: string | null): string {
  if (!markdown) return markdown;

  // Split by fenced code blocks first so we NEVER touch code blocks
  const fenceParts = markdown.split(/(```[\s\S]*?```)/g);
  return fenceParts
    .map((segment, idx) => {
      if (idx % 2 === 1) return segment; // fenced code block

      // Split by inline code spans and existing Markdown links `[text](url)`
      const inlineParts = segment.split(/(`[^`\n]+`|\[[^\]]+\]\([^)]+\))/g);
      return inlineParts
        .map((chunk, cIdx) => {
          if (cIdx % 2 === 1) return chunk; // inline code or existing link

          // 1. Auto-link bare http(s):// URLs cleanly stopping before CJK punctuation/brackets
          let out = chunk.replace(
            /(https?:\/\/[^\s<>()「」『』（）【】，。、；：！？"'`]+)/g,
            (rawUrl) => {
              const cleaned = rawUrl.replace(/[.,;:!?)]+$/, '');
              const trail = rawUrl.slice(cleaned.length);
              return `[${cleaned}](${cleaned})${trail}`;
            },
          );

          // 2. Link shorthand `PR #15` when project's GitHub repo is known
          if (githubRepo) {
            const subParts = out.split(/(\[[^\]]+\]\([^)]+\))/g);
            out = subParts
              .map((sub, sIdx) => {
                if (sIdx % 2 === 1) return sub;
                return sub.replace(
                  /\b(PR\s*#(\d+))\b/gi,
                  (_m, label, num) => `[${label}](https://github.com/${githubRepo}/pull/${num})`,
                );
              })
              .join('');
          }

          return out;
        })
        .join('');
    })
    .join('');
}
