import { describe, expect, it } from 'vitest';
import { DEFAULT_APP_SETTINGS } from '../meta/types';
import {
  detectNetworkConnection,
  formatExactDownloadSize,
  getEngineConsentItem,
  shouldAskEngineConsent,
} from './consent';

describe('engine download consent helpers', () => {
  it('detects cellular network and saveData across connection fields', () => {
    expect(detectNetworkConnection(null)).toEqual({
      isCellular: false,
      saveData: false,
      warningKind: 'none',
    });

    expect(
      detectNetworkConnection({
        connection: { type: 'wifi', effectiveType: '4g', saveData: false },
      }),
    ).toMatchObject({
      isCellular: false,
      saveData: false,
      warningKind: 'none',
    });

    expect(
      detectNetworkConnection({
        connection: { type: 'cellular', effectiveType: '4g' },
      }),
    ).toMatchObject({
      isCellular: true,
      warningKind: 'cellular',
      connectionType: 'cellular',
    });

    expect(
      detectNetworkConnection({
        webkitConnection: { effectiveType: '3g' },
      }),
    ).toMatchObject({
      isCellular: true,
      warningKind: 'cellular',
      effectiveType: '3g',
    });

    expect(
      detectNetworkConnection({
        connection: { type: 'wifi', saveData: true },
      }),
    ).toMatchObject({
      isCellular: false,
      saveData: true,
      warningKind: 'save-data',
    });
  });

  it('respects per-engine engineConsentSkip preference', () => {
    expect(shouldAskEngineConsent('python', DEFAULT_APP_SETTINGS)).toBe(true);
    expect(shouldAskEngineConsent('cpp', DEFAULT_APP_SETTINGS)).toBe(true);
    expect(
      shouldAskEngineConsent('python', {
        engineConsentSkip: { python: true, cpp: false },
      }),
    ).toBe(false);
    expect(
      shouldAskEngineConsent('cpp', {
        engineConsentSkip: { python: true, cpp: false },
      }),
    ).toBe(true);
    expect(shouldAskEngineConsent('', DEFAULT_APP_SETTINGS)).toBe(false);
  });

  it('resolves exact byte sizes from manifest and formats them clearly', () => {
    const py = getEngineConsentItem('python');
    expect(py).toMatchObject({
      id: 'python',
      version: '0.29.5',
      heavy: true,
    });
    expect(py!.estimatedBytes).toBeGreaterThan(10_000_000);

    const cpp = getEngineConsentItem('cpp');
    expect(cpp).toMatchObject({
      id: 'cpp',
      version: '22.0.0-git20695-13',
      heavy: true,
    });
    expect(cpp!.estimatedBytes).toBeGreaterThan(100_000_000);

    expect(getEngineConsentItem('unknown')).toBeNull();
    expect(formatExactDownloadSize(12_285_657, 'en')).toBe('11.7 MB (12,285,657 B)');
  });
});
