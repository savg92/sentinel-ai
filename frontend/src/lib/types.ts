// Shared domain types — single source of truth for TanStack Query hooks.
// Previously each page re-declared these interfaces inline.

export interface Camera {
  id: string;
  name: string;
  sourceType: string;
  /** Frigate camera key (playback VOD paths are keyed by it, not by the Sentinel id). */
  frigateId?: string;
  inFrigate?: boolean;
  rtspUrl?: string;
  onvifHost?: string | null;
  onvifPort?: number | null;
  onvifUser?: string | null;
  retentionDays?: number | null;
  width?: number | null;
  height?: number | null;
  fps?: number | null;
  bitrateKbps?: number | null;
  areaIds: string[];
  provisioning?: { ok: boolean; reason: string };
}

export interface OnvifProfile {
  token: string;
  name: string | null;
  encoding: string | null;
  width: number | null;
  height: number | null;
  fps: number | null;
  bitrateKbps: number | null;
  quality: number | null;
  encoderToken: string | null;
}

export interface OnvifEncoder {
  token: string;
  name: string | null;
  encoding: string | null;
  width: number | null;
  height: number | null;
  fps: number | null;
  bitrateKbps: number | null;
  quality: number | null;
}

export interface OnvifRange {
  min: number;
  max: number;
}

export interface OnvifResolution {
  width: number;
  height: number;
}

/** Ranges the camera accepts for one encoder (GetVideoEncoderConfigurationOptions). */
export interface OnvifEncoderOptions {
  token: string;
  encoding: string | null;
  quality: OnvifRange | null;
  fps: OnvifRange | null;
  bitrateKbps: OnvifRange | null;
  govLength: OnvifRange | null;
  resolutions: OnvifResolution[];
  h264Profiles: string[];
}

export interface Zone {
  id: string;
  cameraId: string;
  name: string;
  polygonCoords: Array<[number, number]>;
  threatMultiplier: number;
}

export interface Rule {
  id: string;
  name: string;
  cameraId: string | null;
  zoneId: string | null;
  objectType: string;
  timeStart: string | null;
  timeEnd: string | null;
  minThreatScore: number;
  enabled: boolean;
}

export interface FaceProfile {
  id: string;
  name: string;
  role: string;
  identityTier: string;
  visitCount: number;
  lastSeen: string | null;
}

export interface Site {
  id: string;
  org: string;
  name: string;
}

export interface NotificationChannel {
  channel: string;
  enabled: boolean;
  threshold: number;
  configured: boolean;
  requiredConfig?: string[];
}

export interface AppUser {
  id: string;
  username: string;
  mfaEnabled: boolean;
  createdAt: string;
  memberships: Array<{ siteId: string; rbacRole: string }>;
}

export interface AuditEntry {
  action: string;
  targetType?: string;
  userId?: string;
  at: string;
}

export interface AnalyticsSummary {
  trend: Array<{ day: string; events: number; avgThreat: number }>;
  byCamera: Array<{ cameraId: string; name: string; events: number; avgThreat: number }>;
  zones: Array<{ zoneId: string; name: string; cameraId: string; rules: number; threatMultiplier: number }>;
  totals: { events: number; avgThreat: number };
}
