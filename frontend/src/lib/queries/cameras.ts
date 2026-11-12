import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiJson, apiList } from '../api-client';
import { qk } from '../query-keys';
import type { Camera, OnvifEncoder, OnvifEncoderOptions, OnvifProfile } from '../types';

export function useCameras() {
  return useQuery({ queryKey: qk.cameras, queryFn: () => apiList<Camera>('/cameras') });
}

export function useCamera(id: string) {
  return useQuery({
    queryKey: qk.camera(id),
    queryFn: () => apiJson<Camera>(`/cameras/${id}`),
    enabled: !!id,
  });
}

export function inferSourceType(url: string): string {
  if (/^https?:\/\//i.test(url)) {
    return /mjpe?g|mjpg|video|stream|snapshot|\.jpe?g(\?|$)/i.test(url) ? 'mjpeg' : 'http';
  }
  if (/^rtsps?:\/\//i.test(url)) return 'rtsp';
  return 'rtsp';
}

export function useCreateCamera() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { name: string; rtspUrl: string }) =>
      apiJson<Camera>('/cameras', { method: 'POST', body: JSON.stringify(input) }),
    // Optimistic: the row appears instantly. Provisioning behind the POST can
    // take a minute or more (preflight → Frigate restart → frame wait), and
    // waiting that long before showing anything feels broken. Rollback on
    // failure restores the exact previous list.
    onMutate: async (input) => {
      await qc.cancelQueries({ queryKey: qk.cameras });
      const previous = qc.getQueryData<Camera[]>(qk.cameras);
      const optimistic: Camera = {
        id: `optimistic_${Date.now()}`,
        name: input.name,
        sourceType: inferSourceType(input.rtspUrl),
        rtspUrl: input.rtspUrl,
        areaIds: [],
        provisioning: { ok: true, reason: 'provisioning…' },
      };
      qc.setQueryData<Camera[]>(qk.cameras, (old = []) => [optimistic, ...old]);
      return { previous };
    },
    onError: (_err, _input, ctx) => {
      if (ctx?.previous) qc.setQueryData(qk.cameras, ctx.previous);
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.cameras }),
    onSettled: () => qc.invalidateQueries({ queryKey: qk.cameras }),
  });
}

export function useUpdateCamera(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: Record<string, string | number | null>) =>
      apiJson<Camera>(`/cameras/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: qk.cameras });
      qc.invalidateQueries({ queryKey: qk.camera(id) });
    },
  });
}

export function useDeleteCamera() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiJson<unknown>(`/cameras/${id}`, { method: 'DELETE' }),
    // Optimistic: the row disappears at once, restored verbatim if the
    // request fails. The delete path also restarts Frigate and waits for the
    // camera to leave /api/stats, which is slow enough to feel frozen.
    onMutate: async (id) => {
      await qc.cancelQueries({ queryKey: qk.cameras });
      const previous = qc.getQueryData<Camera[]>(qk.cameras);
      qc.setQueryData<Camera[]>(qk.cameras, (old = []) => old.filter((c) => c.id !== id));
      return { previous };
    },
    onError: (_err, _id, ctx) => {
      if (ctx?.previous) qc.setQueryData(qk.cameras, ctx.previous);
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.cameras }),
    onSettled: () => qc.invalidateQueries({ queryKey: qk.cameras }),
  });
}

export function useReprovisionCamera() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiJson<Camera>(`/cameras/${id}/provision`, { method: 'POST' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.cameras }),
  });
}

export function useDiscoverCamera() {
  return useMutation({
    mutationFn: (input: { host: string; port?: number; username?: string; password?: string }) =>
      apiJson<{ rtspUrl?: string }>('/cameras/discover/onvif', {
        method: 'POST',
        body: JSON.stringify(input),
      }),
  });
}

export function usePtzCamera(id: string) {
  return useMutation({
    mutationFn: (input: { action: string } & Record<string, unknown>) =>
      apiJson<unknown>(`/cameras/${id}/ptz`, { method: 'POST', body: JSON.stringify(input) }),
  });
}

/** ONVIF media profiles + encoders: loaded on demand (the camera may be
 * offline, and this is a LAN round-trip, not dashboard data). */
export function useOnvifProfiles(cameraId: string, enabled: boolean) {
  return useQuery({
    queryKey: qk.cameraOnvif(cameraId),
    queryFn: () => apiJson<{ profiles: OnvifProfile[]; encoders: OnvifEncoder[] }>(`/cameras/${cameraId}/onvif/profiles`),
    enabled: !!cameraId && enabled,
    retry: 0,
  });
}

/** Legal values for one encoder — loaded when the configure panel opens. */
export function useOnvifEncoderOptions(cameraId: string, token: string, enabled: boolean) {
  return useQuery({
    queryKey: qk.cameraOnvifOptions(cameraId, token),
    queryFn: () =>
      apiJson<OnvifEncoderOptions>(`/cameras/${cameraId}/onvif/encoders/${encodeURIComponent(token)}/options`),
    enabled: !!cameraId && !!token && enabled,
    retry: 0,
  });
}

export function useApplyOnvifProfile(cameraId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (token: string) =>
      apiJson<Camera>(`/cameras/${cameraId}/onvif/profiles/${encodeURIComponent(token)}/apply`, { method: 'POST' }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: qk.cameras });
      qc.invalidateQueries({ queryKey: qk.camera(cameraId) });
    },
  });
}

export function useSetOnvifEncoder(cameraId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ token, patch }: { token: string; patch: Record<string, number> }) =>
      apiJson<{ encoders: OnvifEncoder[] }>(`/cameras/${cameraId}/onvif/encoders/${encodeURIComponent(token)}`, {
        method: 'PUT',
        body: JSON.stringify(patch),
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.cameraOnvif(cameraId) }),
  });
}
