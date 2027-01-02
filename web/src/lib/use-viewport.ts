import { useEffect, useState } from 'react';

export type ViewportFormFactor = 'phone' | 'foldable' | 'tablet' | 'desktop';

export interface ViewportLayout {
  width: number;
  height: number;
  formFactor: ViewportFormFactor;
  isPhone: boolean;
  isFoldable: boolean;
  isTablet: boolean;
  isDesktop: boolean;
  isDualScreen: boolean;
  hasCoarsePointer: boolean;
  hasFinePointer: boolean;
}

/**
 * Resolves whether pressing plain `Enter` in the composer should insert a newline
 * instead of submitting:
 * - Explicit `shift_enter` user setting always makes Enter insert a newline.
 * - Desktop / wide screen with a physical keyboard (non-phone, fine pointer or non-touch)
 *   defaults to Enter = Send.
 * - Mobile Web UI (phone viewport width < 640px, or touch-only device with no fine pointer)
 *   defaults to Enter = Newline so virtual keyboards never accidentally submit mid-message.
 */
export function shouldEnterInsertNewline({
  sendShortcut = 'enter',
  isPhone = false,
  hasCoarsePointer = false,
  hasFinePointer = false,
}: {
  sendShortcut?: 'enter' | 'shift_enter';
  isPhone?: boolean;
  hasCoarsePointer?: boolean;
  hasFinePointer?: boolean;
} = {}): boolean {
  if (sendShortcut === 'shift_enter') return true;
  return Boolean(isPhone || (hasCoarsePointer && !hasFinePointer));
}

export function classifyFormFactor(width: number): ViewportFormFactor {
  if (width < 640) return 'phone';
  if (width < 768) return 'foldable';
  if (width < 1024) return 'tablet';
  return 'desktop';
}

export function computeEffectiveSidebarWidth(
  preferredWidth: number,
  viewportWidth: number,
  formFactor: ViewportFormFactor,
): number {
  if (formFactor === 'phone') return viewportWidth;
  if (formFactor === 'foldable') {
    return Math.max(220, Math.min(preferredWidth, Math.floor(viewportWidth * 0.37)));
  }
  if (formFactor === 'tablet') {
    return Math.max(240, Math.min(preferredWidth, Math.floor(viewportWidth * 0.36)));
  }
  return preferredWidth;
}

function readViewportState(): ViewportLayout {
  if (typeof window === 'undefined') {
    return {
      width: 1280,
      height: 800,
      formFactor: 'desktop',
      isPhone: false,
      isFoldable: false,
      isTablet: false,
      isDesktop: true,
      isDualScreen: false,
      hasCoarsePointer: false,
      hasFinePointer: true,
    };
  }
  const width = window.innerWidth || 1280;
  const height = window.innerHeight || 800;
  const formFactor = classifyFormFactor(width);
  let isDualScreen = false;
  let hasCoarsePointer = false;
  let hasFinePointer = false;
  try {
    isDualScreen = Boolean(
      window.matchMedia?.('(horizontal-viewport-segments: 2)').matches,
    );
    hasCoarsePointer = Boolean(window.matchMedia?.('(pointer: coarse)').matches);
    hasFinePointer = Boolean(window.matchMedia?.('(any-pointer: fine)').matches);
  } catch {
    isDualScreen = false;
  }
  return {
    width,
    height,
    formFactor,
    isPhone: formFactor === 'phone',
    isFoldable: formFactor === 'foldable',
    isTablet: formFactor === 'tablet',
    isDesktop: formFactor === 'desktop',
    isDualScreen,
    hasCoarsePointer,
    hasFinePointer,
  };
}

export function useViewportLayout(): ViewportLayout {
  const [layout, setLayout] = useState<ViewportLayout>(readViewportState);

  useEffect(() => {
    const update = () => {
      const next = readViewportState();
      setLayout((prev) =>
        prev.width === next.width &&
        prev.height === next.height &&
        prev.formFactor === next.formFactor &&
        prev.isDualScreen === next.isDualScreen &&
        prev.hasCoarsePointer === next.hasCoarsePointer &&
        prev.hasFinePointer === next.hasFinePointer
          ? prev
          : next,
      );
    };
    window.addEventListener('resize', update);
    window.addEventListener('orientationchange', update);
    const mqls: MediaQueryList[] = [];
    for (const query of [
      '(horizontal-viewport-segments: 2)',
      '(pointer: coarse)',
      '(any-pointer: fine)',
    ]) {
      try {
        const mql = window.matchMedia?.(query);
        if (mql) {
          mql.addEventListener?.('change', update);
          mqls.push(mql);
        }
      } catch {
        // ignore unsupported media queries
      }
    }
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('orientationchange', update);
      for (const mql of mqls) {
        mql.removeEventListener?.('change', update);
      }
    };
  }, []);

  return layout;
}
