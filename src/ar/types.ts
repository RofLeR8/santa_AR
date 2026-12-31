import type { ExperienceMode } from '../config';

export type ActiveARMode = 'xr' | 'camera' | 'demo';
export type TrackingSource = 'xr' | 'orientation' | 'touch';

export type EnginePhase =
  | 'starting'
  | 'intro'
  | 'scanning'
  | 'tuning'
  | 'observing'
  | 'noticed'
  | 'casting'
  | 'finale';

/** Santa's occupation while he has not noticed the camera yet. */
export type ObservationActivity = 'beard' | 'gifts' | 'snow' | 'look';

export interface ObservationState {
  activity: ObservationActivity;
}

export type EngineStatusStep = 'checking' | 'camera' | 'xr' | 'model' | 'ready';

export type CameraErrorCode =
  | 'insecure'
  | 'unsupported'
  | 'permission-denied'
  | 'not-found'
  | 'busy'
  | 'webgl'
  | 'model-load'
  | 'unknown';

export interface CameraErrorInfo {
  code: CameraErrorCode;
  /** Original error name/message for diagnostics, never shown raw to users. */
  detail?: string;
}

export interface EngineEvents {
  onStatus(step: EngineStatusStep): void;
  onReady(info: { mode: ActiveARMode; tracking: TrackingSource }): void;
  onPhase(phase: EnginePhase): void;
  onError(error: CameraErrorInfo): void;
  /** Fired whenever Santa switches to another activity/glance while observing. */
  onObservation(state: ObservationState): void;
  onSurface(available: boolean): void;
  onTrackingSource(source: TrackingSource): void;
}

export interface EngineOptions {
  mode: ExperienceMode;
  events: EngineEvents;
}

export interface MoveState {
  x: number;
  z: number;
  height: number;
}
