// Central query-key factory — keeps invalidation consistent across hooks.
export const qk = {
  cameras: ['cameras'] as const,
  camera: (id: string) => ['cameras', id] as const,
  cameraZones: (cameraId: string) => ['cameras', cameraId, 'zones'] as const,
  areas: ['areas'] as const,
  events: ['events'] as const,
  event: (id: string) => ['events', id] as const,
  rules: ['rules'] as const,
  faces: ['faces', 'profiles'] as const,
  faceHistory: (id: string) => ['faces', 'profiles', id, 'history'] as const,
  faceQueue: ['faces', 'unassigned'] as const,
  sites: ['sites'] as const,
  users: ['users'] as const,
  channels: ['notifications', 'channels'] as const,
  analyticsSummary: ['analytics', 'summary'] as const,
  audit: (user: string, action: string) => ['audit-log', { user, action }] as const,
  mfaStatus: ['auth', 'mfa', 'status'] as const,
} as const;
