/**
 * Cross-browser helpers for reliable drag-and-drop file uploads (Chrome, Safari, Firefox, macOS Finder).
 */
export function hasDraggedFiles(dt: DataTransfer | null | undefined): boolean {
  if (!dt) return false;
  if (dt.files && dt.files.length > 0) return true;
  if (dt.items && dt.items.length > 0) {
    for (let i = 0; i < dt.items.length; i += 1) {
      if (dt.items[i]?.kind === 'file') return true;
    }
  }
  const types = dt.types ? Array.from(dt.types) : [];
  return types.includes('Files') || types.includes('application/x-moz-file') || types.includes('public.file-url');
}

export function extractDroppedFiles(dt: DataTransfer | null | undefined): File[] {
  if (!dt) return [];
  const out: File[] = [];
  if (dt.files && dt.files.length > 0) {
    for (let i = 0; i < dt.files.length; i += 1) {
      const f = dt.files[i];
      if (f) out.push(f);
    }
    if (out.length > 0) return out;
  }
  if (dt.items && dt.items.length > 0) {
    for (let i = 0; i < dt.items.length; i += 1) {
      const item = dt.items[i];
      if (item && item.kind === 'file') {
        const f = item.getAsFile();
        if (f) out.push(f);
      }
    }
  }
  return out;
}
