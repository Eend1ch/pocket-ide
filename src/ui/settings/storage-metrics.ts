export interface StorageBarInput {
  enginesBytes: number;
  buildCacheBytes: number;
  projectsBytes: number;
  quotaBytes: number;
}

export interface StorageBarMetrics {
  enginesBytes: number;
  buildCacheBytes: number;
  projectsBytes: number;
  enginesPct: number;
  cachePct: number;
  projectsPct: number;
}

export function computeStorageBarMetrics(input: StorageBarInput): StorageBarMetrics {
  const enginesBytes = Math.max(0, input.enginesBytes);
  const buildCacheBytes = Math.max(0, input.buildCacheBytes);
  const projectsBytes = Math.max(0, input.projectsBytes);
  const quotaBytes = Math.max(0, input.quotaBytes);
  const trackedTotal = enginesBytes + buildCacheBytes + projectsBytes;

  // Always scale against quotaBytes when quota is known and >= trackedTotal
  // so small usage does not falsely appear 100% full.
  const useQuotaScale = quotaBytes > 0 && quotaBytes >= trackedTotal;
  const denominator = Math.max(useQuotaScale ? quotaBytes : trackedTotal, 1);

  const enginesPct = trackedTotal > 0 ? Math.min(100, (enginesBytes / denominator) * 100) : 0;
  const cachePct =
    trackedTotal > 0 ? Math.min(100 - enginesPct, (buildCacheBytes / denominator) * 100) : 0;
  const projectsPct =
    trackedTotal > 0
      ? Math.min(100 - enginesPct - cachePct, (projectsBytes / denominator) * 100)
      : 0;

  return {
    enginesBytes,
    buildCacheBytes,
    projectsBytes,
    enginesPct,
    cachePct,
    projectsPct,
  };
}
