import { describe, expect, it } from 'vitest';
import { isIosNonStandalone } from './platform';

describe('isIosNonStandalone', () => {
  const noStandaloneMatch = {
    matchMedia: () => ({ matches: false }),
  };

  it('returns true for iPhone/iPad Safari not in standalone mode', () => {
    expect(
      isIosNonStandalone(
        {
          userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15',
          platform: 'iPhone',
          maxTouchPoints: 5,
          standalone: false,
        },
        noStandaloneMatch,
      ),
    ).toBe(true);

    expect(
      isIosNonStandalone(
        {
          userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)',
          platform: 'MacIntel',
          maxTouchPoints: 5,
        },
        noStandaloneMatch,
      ),
    ).toBe(true);
  });

  it('returns false when running in standalone mode (navigator.standalone or display-mode media query)', () => {
    expect(
      isIosNonStandalone(
        {
          userAgent: 'iPhone',
          platform: 'iPhone',
          maxTouchPoints: 5,
          standalone: true,
        },
        noStandaloneMatch,
      ),
    ).toBe(false);

    expect(
      isIosNonStandalone(
        {
          userAgent: 'iPhone',
          platform: 'iPhone',
          maxTouchPoints: 5,
          standalone: false,
        },
        {
          matchMedia: (q) => ({ matches: q === '(display-mode: standalone)' }),
        },
      ),
    ).toBe(false);
  });

  it('returns false on non-iOS platforms (Android/Linux/Desktop)', () => {
    expect(
      isIosNonStandalone(
        {
          userAgent: 'Mozilla/5.0 (Linux; Android 14) Chrome/125.0.0.0',
          platform: 'Linux armv8l',
          maxTouchPoints: 5,
        },
        noStandaloneMatch,
      ),
    ).toBe(false);
  });
});
