import { useCallback, useRef } from 'react';
import type React from 'react';

/**
 * Protects Escape, ArrowUp, ArrowDown, and Enter shortcuts from firing during
 * CJK / Zhuyin / Cangjie / Pinyin IME composition (and the immediate post-composition
 * keydown tick emitted by WebKit/macOS Safari & Chrome).
 */
export function isImeEvent(e: React.KeyboardEvent | KeyboardEvent, lastCompositionEndMs: number): boolean {
  const native = 'nativeEvent' in e ? e.nativeEvent : e;
  if (native.isComposing) return true;
  // Legacy keyCode 229 signals IME processing across Chromium/WebKit
  if ((native as KeyboardEvent & { keyCode?: number }).keyCode === 229) return true;
  if (native.key === 'Process') return true;
  // Grace window right after compositionend so committing a candidate with Enter/Escape never submits/dismisses
  if (Date.now() - lastCompositionEndMs < 120) return true;
  return false;
}

export function useImeGuard() {
  const composingRef = useRef(false);
  const lastEndRef = useRef(0);

  const onCompositionStart = useCallback(() => {
    composingRef.current = true;
  }, []);

  const onCompositionEnd = useCallback(() => {
    composingRef.current = false;
    lastEndRef.current = Date.now();
  }, []);

  const isComposingEvent = useCallback((e: React.KeyboardEvent | KeyboardEvent) => {
    if (composingRef.current) return true;
    return isImeEvent(e, lastEndRef.current);
  }, []);

  return {
    compositionProps: {
      onCompositionStart,
      onCompositionEnd,
    },
    isComposingEvent,
  };
}
