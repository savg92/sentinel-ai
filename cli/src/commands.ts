import { req, q, type Ctx } from './client';

export type Args = Record<string, string | undefined>;

const need = (args: Args, ...keys: string[]): void => {
  const missing = keys.filter((k) => !args[k]);
  if (missing.length > 0) throw new Error(`missing required argument: ${missing.map((k) => `--${k}`).join(', ')}`);
};

export const ops: Record<string, (ctx: Ctx, a: Args) => Promise<unknown>> = {
  events_search: (ctx, a) =>
    req(ctx, 'GET', `/events${q({ camera: a.camera, zone: a.zone, faceProfileId: a.face, threatScoreMin: a['min-threat'], dateFrom: a.from, dateTo: a.to })}`),
  events_get: (ctx, a) => {
    need(a, 'id');
    return req(ctx, 'GET', `/events/${encodeURIComponent(a.id as string)}`);
  },
  events_bookmark: (ctx, a) => {
    need(a, 'id');
    return req(ctx, 'POST', `/events/${encodeURIComponent(a.id as string)}/bookmark`, { note: a.note ?? null });
  },
  faces_unassigned: (ctx) => req(ctx, 'GET', '/faces/unassigned'),
  faces_assign: (ctx, a) => {
    need(a, 'id', 'profile');
    return req(ctx, 'POST', `/faces/recognitions/${encodeURIComponent(a.id as string)}/assign`, { profileId: a.profile });
  },
  faces_reject: (ctx, a) => {
    need(a, 'id');
    return req(ctx, 'POST', `/faces/recognitions/${encodeURIComponent(a.id as string)}/reject`, {});
  },
  faces_history: (ctx, a) => {
    need(a, 'id');
    return req(ctx, 'GET', `/faces/profiles/${encodeURIComponent(a.id as string)}/history`);
  },
  faces_profiles: (ctx) => req(ctx, 'GET', '/faces/profiles'),
  faces_create: (ctx, a) => {
    need(a, 'name');
    return req(ctx, 'POST', '/faces/profiles', { name: a.name, role: a.role, notes: a.notes });
  },
  faces_update: (ctx, a) => {
    need(a, 'id');
    return req(ctx, 'PUT', `/faces/profiles/${encodeURIComponent(a.id as string)}`, { name: a.name, role: a.role, notes: a.notes });
  },
  faces_delete: (ctx, a) => {
    need(a, 'id');
    return req(ctx, 'DELETE', `/faces/profiles/${encodeURIComponent(a.id as string)}`);
  },
  faces_enroll: async (ctx, a) => {
    need(a, 'id', 'image');
    const form = new FormData();
    form.append('image', Bun.file(a.image as string));
    return req(ctx, 'POST', `/faces/profiles/${encodeURIComponent(a.id as string)}/enroll`, undefined, form);
  },
  cameras_list: (ctx) => req(ctx, 'GET', '/cameras'),
  cameras_create: (ctx, a) => {
    need(a, 'name', 'rtsp');
    return req(ctx, 'POST', '/cameras', { name: a.name, rtspUrl: a.rtsp, sourceType: a.source, retentionDays: a.retention ? Number(a.retention) : undefined });
  },
  cameras_update: (ctx, a) => {
    need(a, 'id');
    return req(ctx, 'PUT', `/cameras/${encodeURIComponent(a.id as string)}`, { name: a.name, rtspUrl: a.rtsp, retentionDays: a.retention ? Number(a.retention) : undefined });
  },
  cameras_delete: (ctx, a) => {
    need(a, 'id');
    return req(ctx, 'DELETE', `/cameras/${encodeURIComponent(a.id as string)}`);
  },
  cameras_ptz: (ctx, a) => {
    need(a, 'id', 'action');
    return req(ctx, 'POST', `/cameras/${encodeURIComponent(a.id as string)}/ptz`, { action: a.action, preset: a.preset, speed: a.speed ? Number(a.speed) : undefined });
  },
  zones_list: (ctx, a) => {
    need(a, 'camera');
    return req(ctx, 'GET', `/cameras/${encodeURIComponent(a.camera as string)}/zones`);
  },
  zones_create: (ctx, a) => {
    need(a, 'camera', 'name', 'polygon');
    return req(ctx, 'POST', `/cameras/${encodeURIComponent(a.camera as string)}/zones`, {
      name: a.name,
      polygonCoords: JSON.parse(a.polygon as string),
      threatMultiplier: a.multiplier ? Number(a.multiplier) : undefined,
    });
  },
  zones_update: (ctx, a) => {
    need(a, 'id');
    return req(ctx, 'PUT', `/zones/${encodeURIComponent(a.id as string)}`, {
      name: a.name,
      polygonCoords: a.polygon ? JSON.parse(a.polygon) : undefined,
      threatMultiplier: a.multiplier ? Number(a.multiplier) : undefined,
    });
  },
  zones_delete: (ctx, a) => {
    need(a, 'id');
    return req(ctx, 'DELETE', `/zones/${encodeURIComponent(a.id as string)}`);
  },
  rules_list: (ctx, a) => req(ctx, 'GET', `/rules${q({ camera: a.camera, zone: a.zone, enabled: a.enabled })}`),
  rules_create: (ctx, a) => {
    need(a, 'name', 'object');
    return req(ctx, 'POST', '/rules', {
      name: a.name,
      cameraId: a.camera,
      zoneId: a.zone,
      objectType: a.object,
      timeStart: a.start,
      timeEnd: a.end,
      minThreatScore: a['min-threat'] ? Number(a['min-threat']) : undefined,
    });
  },
  rules_update: (ctx, a) => {
    need(a, 'id');
    return req(ctx, 'PUT', `/rules/${encodeURIComponent(a.id as string)}`, { name: a.name, objectType: a.object, minThreatScore: a['min-threat'] ? Number(a['min-threat']) : undefined });
  },
  rules_enable: (ctx, a) => {
    need(a, 'id', 'enabled');
    return req(ctx, 'PATCH', `/rules/${encodeURIComponent(a.id as string)}/enable`, { enabled: a.enabled === 'true' });
  },
  rules_disable: (ctx, a) => {
    need(a, 'id');
    return req(ctx, 'PATCH', `/rules/${encodeURIComponent(a.id as string)}/enable`, { enabled: false });
  },
  rules_delete: (ctx, a) => {
    need(a, 'id');
    return req(ctx, 'DELETE', `/rules/${encodeURIComponent(a.id as string)}`);
  },
  channels_list: (ctx) => req(ctx, 'GET', '/notifications/channels'),
  channels_configure: (ctx, a) => {
    need(a, 'channel');
    return req(ctx, 'PUT', `/notifications/channels/${encodeURIComponent(a.channel as string)}`, {
      enabled: a.enabled ? a.enabled === 'true' : undefined,
      config: a.config ? JSON.parse(a.config) : undefined,
      threshold: a.threshold ? Number(a.threshold) : undefined,
    });
  },
  channels_test: (ctx, a) => {
    need(a, 'channel');
    return req(ctx, 'POST', `/notifications/channels/${encodeURIComponent(a.channel as string)}/test`, {});
  },
  system_health: (ctx) => req(ctx, 'GET', '/system/health'),
  system_hardware_profile: (ctx) => req(ctx, 'GET', '/system/hardware-profile'),
  system_storage_estimate: (ctx, a) => {
    need(a, 'camera');
    return req(ctx, 'GET', `/cameras/${encodeURIComponent(a.camera as string)}/storage-estimate`);
  },
  audit_query: (ctx, a) => req(ctx, 'GET', `/audit-log${q({ user: a.user, action: a.action })}`),
  analytics_summary: (ctx) => req(ctx, 'GET', '/analytics/summary'),
  users_list: (ctx) => req(ctx, 'GET', '/users'),
  users_create: (ctx, a) => {
    need(a, 'name', 'password');
    return req(ctx, 'POST', '/users', { username: a.name, password: a.password });
  },
  users_delete: (ctx, a) => {
    need(a, 'id');
    return req(ctx, 'DELETE', `/users/${encodeURIComponent(a.id as string)}`);
  },
  users_reset_mfa: (ctx, a) => {
    need(a, 'id');
    return req(ctx, 'POST', `/users/${encodeURIComponent(a.id as string)}/reset-mfa`, {});
  },
  users_set_role: (ctx, a) => {
    need(a, 'user', 'role');
    const site = a.site;
    if (!site) throw new Error('missing required argument: --site');
    return req(ctx, 'PUT', `/users/sites/${encodeURIComponent(site)}/members/${encodeURIComponent(a.user as string)}`, { rbacRole: a.role });
  },
  users_remove_member: (ctx, a) => {
    need(a, 'user');
    const site = a.site;
    if (!site) throw new Error('missing required argument: --site');
    return req(ctx, 'DELETE', `/users/sites/${encodeURIComponent(site)}/members/${encodeURIComponent(a.user as string)}`);
  },
  sites_list: (ctx) => req(ctx, 'GET', '/sites'),
  sites_create: (ctx, a) => {
    need(a, 'name');
    return req(ctx, 'POST', '/sites', { name: a.name, org: a.org });
  },
  sites_invite: (ctx, a) => {
    need(a, 'user', 'role');
    const site = a.site;
    if (!site) throw new Error('missing required argument: --site');
    return req(ctx, 'POST', '/sites/invite', { userId: a.user, siteId: site, rbacRole: a.role });
  },
};

/** CLI argv words (group + op) map onto op keys; MCP tool names equal op keys. */
export const cliIndex: Record<string, string> = {
  'events list': 'events_search',
  'events get': 'events_get',
  'events bookmark': 'events_bookmark',
  'faces unassigned': 'faces_unassigned',
  'faces assign': 'faces_assign',
  'faces reject': 'faces_reject',
  'faces history': 'faces_history',
  'faces profiles': 'faces_profiles',
  'faces create': 'faces_create',
  'faces update': 'faces_update',
  'faces delete': 'faces_delete',
  'faces enroll': 'faces_enroll',
  'cameras list': 'cameras_list',
  'cameras create': 'cameras_create',
  'cameras update': 'cameras_update',
  'cameras delete': 'cameras_delete',
  'cameras ptz': 'cameras_ptz',
  'zones list': 'zones_list',
  'zones create': 'zones_create',
  'zones update': 'zones_update',
  'zones delete': 'zones_delete',
  'rules list': 'rules_list',
  'rules create': 'rules_create',
  'rules update': 'rules_update',
  'rules enable': 'rules_enable',
  'rules disable': 'rules_disable',
  'rules delete': 'rules_delete',
  'channels list': 'channels_list',
  'channels configure': 'channels_configure',
  'channels test': 'channels_test',
  health: 'system_health',
  'hardware-profile': 'system_hardware_profile',
  'storage-estimate': 'system_storage_estimate',
  'audit-log': 'audit_query',
  'analytics summary': 'analytics_summary',
  'users list': 'users_list',
  'users create': 'users_create',
  'users delete': 'users_delete',
  'users reset-mfa': 'users_reset_mfa',
  'users set-role': 'users_set_role',
  'users remove-member': 'users_remove_member',
  'sites list': 'sites_list',
  'sites create': 'sites_create',
  'sites invite': 'sites_invite',
};

export const DESTRUCTIVE = new Set([
  'cameras_delete',
  'zones_delete',
  'rules_delete',
  'rules_disable',
  'faces_delete',
  'faces_reject',
  'users_delete',
  'users_reset_mfa',
  'users_remove_member',
]);

export const TOOL_DESCRIPTIONS: Record<string, string> = {
  events_search: 'Search events (filters: camera, zone, face, min-threat, from, to)',
  events_get: 'Event detail with behavior and rule matches',
  events_bookmark: 'Bookmark an event recording',
  faces_unassigned: 'Unassigned face recognitions queue',
  faces_assign: 'Assign a recognition to a profile',
  faces_reject: 'Reject a recognition (destructive)',
  faces_history: 'Visitor history for a profile',
  faces_profiles: 'List face profiles',
  faces_create: 'Create a face profile',
  faces_update: 'Update a face profile',
  faces_delete: 'Delete a face profile (destructive)',
  faces_enroll: 'Enroll a photo for a profile',
  cameras_list: 'List cameras',
  cameras_create: 'Register a camera',
  cameras_update: 'Update a camera',
  cameras_delete: 'Remove a camera (destructive)',
  cameras_ptz: 'Drive a PTZ-capable ONVIF camera',
  zones_list: 'List zones for a camera',
  zones_create: 'Create a zone',
  zones_update: 'Update a zone',
  zones_delete: 'Delete a zone (destructive)',
  rules_list: 'List rules',
  rules_create: 'Create a rule',
  rules_update: 'Update a rule',
  rules_enable: 'Enable or disable a rule',
  rules_disable: 'Disable a rule (destructive)',
  rules_delete: 'Delete a rule (destructive)',
  channels_list: 'List notification channels',
  channels_configure: 'Configure a channel',
  channels_test: 'Test-send a channel',
  system_health: 'System health',
  system_hardware_profile: 'Hardware profile and feature flags',
  system_storage_estimate: 'Storage estimate for a camera',
  audit_query: 'Query the audit log',
  analytics_summary: 'Event volume trends and zone activity',
  users_list: 'List users with memberships',
  users_create: 'Create a login-capable user',
  users_delete: 'Delete a user (destructive)',
  users_reset_mfa: 'Clear MFA enrollment (destructive)',
  users_set_role: 'Set a membership RBAC role',
  users_remove_member: 'Remove a site membership (destructive)',
  sites_list: 'List sites',
  sites_create: 'Create a site',
  sites_invite: 'Invite a user to a site',
};
