import type { CameraErrorCode, CameraErrorInfo } from './types';

export interface CameraCapabilities {
  secureContext: boolean;
  hasGetUserMedia: boolean;
  webgl: boolean;
}

export function detectCapabilities(): CameraCapabilities {
  let webgl = false;
  try {
    const canvas = document.createElement('canvas');
    const gl =
      canvas.getContext('webgl2', { failIfMajorPerformanceCaveat: false }) ||
      canvas.getContext('webgl', { failIfMajorPerformanceCaveat: false });
    webgl = !!gl;
    if (gl && 'getExtension' in gl) {
      (gl as WebGLRenderingContext).getExtension('WEBGL_lose_context')?.loseContext();
    }
  } catch {
    webgl = false;
  }

  return {
    secureContext: typeof window !== 'undefined' ? window.isSecureContext : false,
    hasGetUserMedia:
      typeof navigator !== 'undefined' &&
      !!navigator.mediaDevices &&
      typeof navigator.mediaDevices.getUserMedia === 'function',
    webgl,
  };
}

export async function detectXRSupport(): Promise<boolean> {
  try {
    const xr = (navigator as Navigator & { xr?: XRSystem }).xr;
    if (!xr || typeof xr.isSessionSupported !== 'function') return false;
    return await xr.isSessionSupported('immersive-ar');
  } catch {
    return false;
  }
}

export function isLikelyMobile(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  return /Android|iPhone|iPad|iPod|Mobile/i.test(ua) || (navigator.maxTouchPoints ?? 0) > 1;
}

export function getCameraError(
  error: unknown,
  fallbackCode: CameraErrorCode = 'unknown',
): CameraErrorInfo {
  if (error && typeof error === 'object') {
    const name = 'name' in error ? String((error as { name?: unknown }).name ?? '') : '';
    const message =
      'message' in error ? String((error as { message?: unknown }).message ?? '') : '';
    const detail = [name, message].filter(Boolean).join(': ').slice(0, 240);

    switch (name) {
      case 'NotAllowedError':
      case 'PermissionDeniedError':
      case 'SecurityError':
        return { code: 'permission-denied', detail };
      case 'NotFoundError':
      case 'DevicesNotFoundError':
      case 'OverconstrainedError':
        return { code: 'not-found', detail };
      case 'NotReadableError':
      case 'TrackStartError':
      case 'AbortError':
        return { code: 'busy', detail };
      case 'NotSupportedError':
      case 'TypeError':
        return { code: 'unsupported', detail };
      default:
        return { code: fallbackCode, detail };
    }
  }
  return { code: fallbackCode, detail: String(error ?? '') };
}

/**
 * Requests the rear ("environment") camera and gracefully relaxes constraints
 * when a device cannot satisfy the ideal resolution or frame rate.
 */
export async function requestCameraStream(): Promise<MediaStream> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    throw Object.assign(new Error('getUserMedia is not available'), {
      name: 'NotSupportedError',
    });
  }

  const attempts: MediaStreamConstraints[] = [
    {
      audio: false,
      video: {
        facingMode: { ideal: 'environment' },
        width: { ideal: 1920 },
        height: { ideal: 1080 },
        frameRate: { ideal: 30, max: 60 },
      },
    },
    {
      audio: false,
      video: {
        facingMode: { ideal: 'environment' },
        width: { ideal: 1280 },
        height: { ideal: 720 },
      },
    },
    {
      audio: false,
      video: { facingMode: 'environment' },
    },
    {
      audio: false,
      video: true,
    },
  ];

  let lastError: unknown;
  for (let i = 0; i < attempts.length; i++) {
    try {
      return await navigator.mediaDevices.getUserMedia(attempts[i]);
    } catch (error) {
      lastError = error;
      const name = (error as { name?: string })?.name ?? '';
      // Only constraint problems are worth retrying. A denied permission or a
      // busy device will fail the same way with looser constraints.
      if (name !== 'OverconstrainedError' && name !== 'ConstraintNotSatisfiedError') {
        throw error;
      }
    }
  }
  throw lastError ?? new Error('Unable to open camera');
}

export function stopMediaStream(stream: MediaStream | null | undefined): void {
  if (!stream) return;
  for (const track of stream.getTracks()) {
    try {
      track.stop();
    } catch {
      // no-op
    }
  }
}

export function isFrontCamera(stream: MediaStream): boolean {
  const track = stream.getVideoTracks()[0];
  const settings = track?.getSettings?.() as MediaTrackSettings | undefined;
  return settings?.facingMode === 'user';
}

export function waitForVideoReady(video: HTMLVideoElement, timeoutMs = 8000): Promise<void> {
  if (video.readyState >= 2 && video.videoWidth > 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    let timer = 0;
    const cleanup = () => {
      window.clearTimeout(timer);
      video.removeEventListener('loadeddata', onReady);
      video.removeEventListener('canplay', onReady);
      video.removeEventListener('error', onError);
    };
    const onReady = () => {
      if (video.videoWidth > 0) {
        cleanup();
        resolve();
      }
    };
    const onError = () => {
      cleanup();
      reject(
        Object.assign(new Error('Camera preview failed to load'), { name: 'NotReadableError' }),
      );
    };
    timer = window.setTimeout(() => {
      cleanup();
      reject(Object.assign(new Error('Camera preview timed out'), { name: 'NotReadableError' }));
    }, timeoutMs);
    video.addEventListener('loadeddata', onReady);
    video.addEventListener('canplay', onReady);
    video.addEventListener('error', onError);
  });
}
