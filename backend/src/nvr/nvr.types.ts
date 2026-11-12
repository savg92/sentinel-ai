/** Provider-neutral NVR contract. Sentinel is an event/AI layer on top of a
 * recorder, so the backend only needs a small, boring surface: camera keys,
 * one live frame, recordings, a playable range, and provisioning hooks. */
export type NvrProviderId = 'frigate' | 'lightnvr';

export interface NvrSegment {
  start: string;
  end: string;
  duration: number;
  /** LightNVR plays whole recording rows; Frigate plays HLS ranges. */
  recordingId?: string;
}

export interface NvrTarget {
  upstream: string;
  key: string;
  /** Headers the upstream NVR needs (LightNVR auth); Frigate is internal. */
  headers?: Record<string, string>;
}

export interface ProvisionCamera {
  key: string;
  streamUrl: string;
  width?: number | null;
  height?: number | null;
  fps?: number | null;
  retentionDays?: number | null;
}

export interface ProvisionResult {
  ok: boolean;
  reason: string;
}

export interface SnapshotOptions {
  /** Downscale the frame to this height (no-op for recorders that ignore it). */
  height?: number;
  /** JPEG quality 1-100. */
  quality?: number;
}

export interface NvrProvider {
  readonly id: NvrProviderId;
  /** Camera keys currently configured, or null when the NVR is unreachable. */
  cameraKeys(): Promise<string[] | null>;
  snapshot(key: string, opts?: SnapshotOptions): Promise<Buffer>;
  recordings(key: string, after: number, before: number): Promise<NvrSegment[]>;
  playbackTarget(key: string, path: string): Promise<NvrTarget>;
  clipTarget(key: string, start: number, end: number): Promise<NvrTarget>;
  /** Fetch an NVR-hosted media path (event snapshots for face recognition). */
  fetchMedia(pathOrUrl: string): Promise<Buffer>;
  /** Providers with an API-driven camera model implement these. Frigate is
   * file-configured by CamerasService and leaves them undefined. */
  provision?(cam: ProvisionCamera): Promise<ProvisionResult>;
  deprovision?(key: string): Promise<void>;
}

export function nvrProviderId(): NvrProviderId {
  return (process.env.NVR_PROVIDER ?? 'frigate').trim().toLowerCase() === 'lightnvr' ? 'lightnvr' : 'frigate';
}
