export type CoiState = 'isolated' | 'reloading' | 'pending' | 'unsupported';

export interface CoiStatus {
  state: CoiState;
  crossOriginIsolated: boolean;
  sharedArrayBuffer: boolean;
  serviceWorkerReady: boolean;
  error?: string;
}

const RELOAD_STORAGE_KEY = 'pocket-ide:coi-reload';
const CONTROLLER_WAIT_TIMEOUT_MS = 1500;

function getBaseUrl(): string {
  const raw = import.meta.env.BASE_URL || '/';
  return raw.endsWith('/') ? raw : `${raw}/`;
}

function isCrossOriginIsolated(): boolean {
  return typeof window !== 'undefined' && window.crossOriginIsolated === true;
}

function hasSharedArrayBuffer(): boolean {
  return typeof SharedArrayBuffer !== 'undefined';
}

function isServiceWorkerSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    window.isSecureContext &&
    'serviceWorker' in navigator
  );
}

function hasServiceWorkerController(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    'serviceWorker' in navigator &&
    navigator.serviceWorker.controller !== null
  );
}

function getReloadFlag(): string | null {
  try {
    return window.sessionStorage.getItem(RELOAD_STORAGE_KEY);
  } catch {
    return null;
  }
}

function setReloadFlag(): void {
  try {
    window.sessionStorage.setItem(RELOAD_STORAGE_KEY, '1');
  } catch {
    // Ignore storage errors in restricted browsing contexts.
  }
}

function clearReloadFlag(): void {
  try {
    window.sessionStorage.removeItem(RELOAD_STORAGE_KEY);
  } catch {
    // Ignore storage errors in restricted browsing contexts.
  }
}

async function waitForController(
  registration: ServiceWorkerRegistration,
  timeoutMs = CONTROLLER_WAIT_TIMEOUT_MS,
): Promise<boolean> {
  if (navigator.serviceWorker.controller) {
    return true;
  }

  return new Promise<boolean>((resolve) => {
    let settled = false;

    const finish = (ready: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      navigator.serviceWorker.removeEventListener('controllerchange', onControllerChange);
      resolve(ready);
    };

    const onControllerChange = () => {
      if (navigator.serviceWorker.controller) {
        finish(true);
      }
    };

    const timer = setTimeout(() => {
      finish(Boolean(navigator.serviceWorker.controller || registration.active));
    }, timeoutMs);

    navigator.serviceWorker.addEventListener('controllerchange', onControllerChange);

    if (navigator.serviceWorker.controller) {
      finish(true);
    }
  });
}

export function getCoiStatus(): CoiStatus {
  const crossOriginIsolated = isCrossOriginIsolated();
  const sharedArrayBuffer = hasSharedArrayBuffer();
  const serviceWorkerReady = hasServiceWorkerController();

  if (crossOriginIsolated) {
    return {
      state: 'isolated',
      crossOriginIsolated: true,
      sharedArrayBuffer,
      serviceWorkerReady,
    };
  }

  if (!isServiceWorkerSupported()) {
    const error =
      typeof window !== 'undefined' && !window.isSecureContext
        ? 'Cross-origin isolation requires a secure context (HTTPS or localhost).'
        : 'Service Workers are not supported in this browser.';
    return {
      state: 'unsupported',
      crossOriginIsolated: false,
      sharedArrayBuffer,
      serviceWorkerReady: false,
      error,
    };
  }

  return {
    state: 'pending',
    crossOriginIsolated: false,
    sharedArrayBuffer,
    serviceWorkerReady,
  };
}

export async function initCoi(
  onUpdate?: (status: CoiStatus) => void,
): Promise<CoiStatus> {
  const emit = (status: CoiStatus): CoiStatus => {
    onUpdate?.(status);
    return status;
  };

  const base = getBaseUrl();
  const swUrl = `${base}sw.js`;

  if (isCrossOriginIsolated()) {
    clearReloadFlag();

    const initial = emit({
      state: 'isolated',
      crossOriginIsolated: true,
      sharedArrayBuffer: hasSharedArrayBuffer(),
      serviceWorkerReady: hasServiceWorkerController(),
    });

    if (isServiceWorkerSupported()) {
      void navigator.serviceWorker
        .register(swUrl, { scope: base })
        .then(async () => {
          await navigator.serviceWorker.ready;
          if (!initial.serviceWorkerReady) {
            onUpdate?.({
              state: 'isolated',
              crossOriginIsolated: true,
              sharedArrayBuffer: hasSharedArrayBuffer(),
              serviceWorkerReady: true,
            });
          }
        })
        .catch(() => {
          // Page is already cross-origin isolated; ignore background registration failures.
        });
    }

    return initial;
  }

  if (!isServiceWorkerSupported()) {
    return emit(getCoiStatus());
  }

  emit({
    state: 'pending',
    crossOriginIsolated: false,
    sharedArrayBuffer: hasSharedArrayBuffer(),
    serviceWorkerReady: hasServiceWorkerController(),
  });

  try {
    const registration = await navigator.serviceWorker.register(swUrl, {
      scope: base,
    });
    const readyRegistration = await navigator.serviceWorker.ready;
    const swReady = await waitForController(readyRegistration || registration);

    if (isCrossOriginIsolated()) {
      clearReloadFlag();
      return emit({
        state: 'isolated',
        crossOriginIsolated: true,
        sharedArrayBuffer: hasSharedArrayBuffer(),
        serviceWorkerReady: swReady,
      });
    }

    if (getReloadFlag() !== '1') {
      setReloadFlag();
      const reloadingStatus = emit({
        state: 'reloading',
        crossOriginIsolated: false,
        sharedArrayBuffer: hasSharedArrayBuffer(),
        serviceWorkerReady: swReady,
      });
      setTimeout(() => {
        window.location.reload();
      }, 60);
      return reloadingStatus;
    }

    return emit({
      state: 'pending',
      crossOriginIsolated: false,
      sharedArrayBuffer: hasSharedArrayBuffer(),
      serviceWorkerReady: swReady,
      error: navigator.serviceWorker.controller
        ? 'Cross-origin isolation did not activate after reloading with the Service Worker.'
        : 'Service Worker is registered but not controlling this page. Please reload normally.',
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return emit({
      state: 'pending',
      crossOriginIsolated: false,
      sharedArrayBuffer: hasSharedArrayBuffer(),
      serviceWorkerReady: hasServiceWorkerController(),
      error: `Failed to register cross-origin isolation Service Worker: ${message}`,
    });
  }
}
