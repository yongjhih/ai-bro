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
    };
  }
  const width = window.innerWidth || 1280;
  const height = window.innerHeight || 800;
  const formFactor = classifyFormFactor(width);
  let isDualScreen = false;
  try {
    isDualScreen = Boolean(
      window.matchMedia?.('(horizontal-viewport-segments: 2)').matches,
    );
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
        prev.isDualScreen === next.isDualScreen
          ? prev
          : next,
      );
    };
    window.addEventListener('resize', update);
    window.addEventListener('orientationchange', update);
    let mql: MediaQueryList | null = null;
    try {
      mql = window.matchMedia?.('(horizontal-viewport-segments: 2)') || null;
      mql?.addEventListener?.('change', update);
    } catch {
      // ignore on browsers without viewport segments media query
    }
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('orientationchange', update);
      mql?.removeEventListener?.('change', update);
    };
  }, []);

  return layout;
}
