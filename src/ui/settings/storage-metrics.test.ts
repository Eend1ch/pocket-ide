import { describe, expect, it } from 'vitest';
import { computeStorageBarMetrics } from './storage-metrics';

describe('computeStorageBarMetrics', () => {
  it('uses quotaBytes when quota is known even if usage is tiny (prevents 100% full bar at 0.14%)', () => {
    const metrics = computeStorageBarMetrics({
      enginesBytes: 0,
      buildCacheBytes: 0,
      projectsBytes: 4096,
      quotaBytes: 1_000_000_000,
    });

    expect(metrics.projectsPct).toBeGreaterThan(0);
    expect(metrics.projectsPct).toBeLessThan(1);
    expect(metrics.enginesPct).toBe(0);
    expect(metrics.cachePct).toBe(0);
  });

  it('falls back to trackedTotal when quota is unavailable (0)', () => {
    const metrics = computeStorageBarMetrics({
      enginesBytes: 75,
      buildCacheBytes: 0,
      projectsBytes: 25,
      quotaBytes: 0,
    });

    expect(metrics.enginesPct).toBeCloseTo(75);
    expect(metrics.projectsPct).toBeCloseTo(25);
  });
});
