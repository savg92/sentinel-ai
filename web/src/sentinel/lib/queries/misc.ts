import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiJson, apiList } from '../api-client';
import { qk } from '../query-keys';
import type { AnalyticsSummary, AppUser, AuditEntry, NotificationChannel, Site } from '../types';

export function useSites() {
  return useQuery({ queryKey: qk.sites, queryFn: () => apiList<Site>('/sites') });
}

export function useCreateSite() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { name: string; org?: string }) =>
      apiJson<Site & { id: string }>('/sites', { method: 'POST', body: JSON.stringify(input) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.sites }),
  });
}

export function useUsers() {
  return useQuery({ queryKey: qk.users, queryFn: () => apiList<AppUser>('/users') });
}

export function useUserAction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ path, method, body }: { path: string; method: string; body?: unknown }) =>
      apiJson<{ id?: string }>(path, {
        method,
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: qk.users });
      qc.invalidateQueries({ queryKey: qk.sites });
    },
  });
}

export function useChannels() {
  return useQuery({
    queryKey: qk.channels,
    queryFn: () => apiList<NotificationChannel>('/notifications/channels'),
  });
}

export function useUpdateChannel() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ channel, body }: { channel: string; body: Record<string, unknown> }) =>
      apiJson<NotificationChannel[]>(`/notifications/channels/${channel}`, {
        method: 'PUT',
        body: JSON.stringify(body),
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.channels }),
  });
}

export function useTestChannel() {
  return useMutation({
    mutationFn: (channel: string) => apiJson<unknown>(`/notifications/channels/${channel}/test`, { method: 'POST' }),
  });
}

export function useAnalyticsSummary() {
  return useQuery({
    queryKey: qk.analyticsSummary,
    queryFn: () => apiJson<AnalyticsSummary | null>('/analytics/summary'),
  });
}

export function useAuditVerify() {
  return useMutation({
    mutationFn: () => apiJson<{ ok: boolean; checked: number; brokenAt?: string }>('/audit-log/verify'),
  });
}

export function useAuditLog(user: string, action: string, enabled = false) {
  return useQuery({
    queryKey: qk.audit(user, action),
    queryFn: () => {
      const q = new URLSearchParams();
      if (user) q.set('user', user);
      if (action) q.set('action', action);
      return apiList<AuditEntry>(`/audit-log?${q.toString()}`);
    },
    enabled,
  });
}
