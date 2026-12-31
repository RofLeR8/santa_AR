import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  getCameraError,
  isFrontCamera,
  requestCameraStream,
  stopMediaStream,
} from './camera';

afterEach(() => {
  vi.unstubAllGlobals();
});

function namedError(name: string, message = 'camera failure'): Error {
  const error = new Error(message);
  error.name = name;
  return error;
}

describe('getCameraError', () => {
  it.each([
    ['NotAllowedError', 'permission-denied'],
    ['PermissionDeniedError', 'permission-denied'],
    ['SecurityError', 'permission-denied'],
    ['NotFoundError', 'not-found'],
    ['DevicesNotFoundError', 'not-found'],
    ['OverconstrainedError', 'not-found'],
    ['NotReadableError', 'busy'],
    ['TrackStartError', 'busy'],
    ['AbortError', 'busy'],
    ['NotSupportedError', 'unsupported'],
    ['TypeError', 'unsupported'],
  ])('maps %s to %s', (name, code) => {
    const info = getCameraError(namedError(name));
    expect(info.code).toBe(code);
    expect(info.detail).toContain(name);
  });

  it('keeps a diagnostic detail and truncates long messages', () => {
    const longMessage = 'x'.repeat(400);
    const info = getCameraError(namedError('NotAllowedError', longMessage));
    expect(info.code).toBe('permission-denied');
    expect(info.detail!.length).toBeLessThanOrEqual(240);
    expect(info.detail!.startsWith('NotAllowedError: ')).toBe(true);
  });

  it('uses the provided fallback for unknown errors', () => {
    expect(getCameraError(namedError('WeirdError'))).toEqual({
      code: 'unknown',
      detail: 'WeirdError: camera failure',
    });
    expect(getCameraError(namedError('WeirdError'), 'busy').code).toBe('busy');
    expect(getCameraError(undefined, 'model-load').code).toBe('model-load');
    expect(getCameraError('plain string')).toEqual({ code: 'unknown', detail: 'plain string' });
    expect(getCameraError(null)).toEqual({ code: 'unknown', detail: '' });
  });
});

describe('requestCameraStream', () => {
  const fakeStream = { id: 'fake-stream' } as unknown as MediaStream;

  function stubGetUserMedia(implementation: (constraints: MediaStreamConstraints) => Promise<MediaStream>) {
    const getUserMedia = vi.fn(implementation);
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } });
    return getUserMedia;
  }

  it('requests the rear camera with an ideal 1080p profile', async () => {
    const getUserMedia = stubGetUserMedia(async () => fakeStream);
    await expect(requestCameraStream()).resolves.toBe(fakeStream);
    expect(getUserMedia).toHaveBeenCalledTimes(1);

    const constraints = getUserMedia.mock.calls[0][0];
    expect(constraints.audio).toBe(false);
    expect(constraints.video).toMatchObject({
      facingMode: { ideal: 'environment' },
      width: { ideal: 1920 },
      height: { ideal: 1080 },
    });
  });

  it('relaxes constraints step by step after OverconstrainedError', async () => {
    const getUserMedia = stubGetUserMedia(async () => fakeStream);
    getUserMedia
      .mockRejectedValueOnce(namedError('OverconstrainedError'))
      .mockRejectedValueOnce(namedError('ConstraintNotSatisfiedError'))
      .mockResolvedValueOnce(fakeStream);

    await expect(requestCameraStream()).resolves.toBe(fakeStream);
    expect(getUserMedia).toHaveBeenCalledTimes(3);

    const attempts = getUserMedia.mock.calls.map((call) => call[0]);
    expect(attempts[1].video).toMatchObject({
      facingMode: { ideal: 'environment' },
      width: { ideal: 1280 },
      height: { ideal: 720 },
    });
    expect(attempts[2].video).toEqual({ facingMode: 'environment' });
  });

  it('falls back to any camera when every constrained attempt fails', async () => {
    const getUserMedia = stubGetUserMedia(async () => {
      throw namedError('OverconstrainedError');
    });

    await expect(requestCameraStream()).rejects.toMatchObject({ name: 'OverconstrainedError' });
    expect(getUserMedia).toHaveBeenCalledTimes(4);
    expect(getUserMedia.mock.calls[3][0]).toEqual({ audio: false, video: true });
  });

  it('does not retry when permission is denied', async () => {
    const denied = namedError('NotAllowedError', 'Permission denied');
    const getUserMedia = stubGetUserMedia(async () => {
      throw denied;
    });

    await expect(requestCameraStream()).rejects.toBe(denied);
    expect(getUserMedia).toHaveBeenCalledTimes(1);
  });

  it('does not retry when the camera is missing or busy', async () => {
    for (const name of ['NotFoundError', 'NotReadableError']) {
      const error = namedError(name);
      const getUserMedia = stubGetUserMedia(async () => {
        throw error;
      });
      await expect(requestCameraStream()).rejects.toBe(error);
      expect(getUserMedia).toHaveBeenCalledTimes(1);
    }
  });

  it('rejects with NotSupportedError when getUserMedia is unavailable', async () => {
    vi.stubGlobal('navigator', {});
    await expect(requestCameraStream()).rejects.toMatchObject({ name: 'NotSupportedError' });
  });
});

describe('stopMediaStream', () => {
  it('stops every track and tolerates null or throwing tracks', () => {
    const stopA = vi.fn();
    const stopB = vi.fn(() => {
      throw new Error('already stopped');
    });
    const stream = {
      getTracks: () => [{ stop: stopA }, { stop: stopB }],
    } as unknown as MediaStream;

    expect(() => stopMediaStream(stream)).not.toThrow();
    expect(stopA).toHaveBeenCalledTimes(1);
    expect(stopB).toHaveBeenCalledTimes(1);
    expect(() => stopMediaStream(null)).not.toThrow();
    expect(() => stopMediaStream(undefined)).not.toThrow();
  });
});

describe('isFrontCamera', () => {
  function streamWithSettings(settings: MediaTrackSettings | undefined): MediaStream {
    return {
      getVideoTracks: () => (settings ? [{ getSettings: () => settings }] : []),
    } as unknown as MediaStream;
  }

  it('detects a user-facing camera', () => {
    expect(isFrontCamera(streamWithSettings({ facingMode: 'user' }))).toBe(true);
    expect(isFrontCamera(streamWithSettings({ facingMode: 'environment' }))).toBe(false);
    expect(isFrontCamera(streamWithSettings(undefined))).toBe(false);
  });
});
