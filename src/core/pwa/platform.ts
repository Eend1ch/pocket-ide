export interface NavigatorPlatformLike {
  userAgent?: string;
  platform?: string;
  maxTouchPoints?: number;
  standalone?: boolean;
}

export interface WindowMediaLike {
  matchMedia?: (query: string) => Pick<MediaQueryList, 'matches'>;
}

/**
 * Returns true when running on an iOS/iPadOS device in Safari browser mode
 * (not yet installed to the Home Screen as a standalone PWA).
 */
export function isIosNonStandalone(
  nav: NavigatorPlatformLike | undefined = typeof navigator !== 'undefined'
    ? (navigator as NavigatorPlatformLike)
    : undefined,
  win: WindowMediaLike | undefined = typeof window !== 'undefined'
    ? window
    : undefined,
): boolean {
  if (!nav) return false;
  const ua = nav.userAgent ?? '';
  const platform = nav.platform ?? '';
  const touchPoints = nav.maxTouchPoints ?? 0;

  const isIosUa = /iPhone|iPad|iPod/i.test(ua);
  const isIpadDesktopMode = platform === 'MacIntel' && touchPoints > 1;
  if (!isIosUa && !isIpadDesktopMode) {
    return false;
  }

  if (nav.standalone === true) {
    return false;
  }

  try {
    if (win?.matchMedia?.('(display-mode: standalone)')?.matches) {
      return false;
    }
  } catch {
    // Ignore matchMedia failures
  }

  return true;
}
