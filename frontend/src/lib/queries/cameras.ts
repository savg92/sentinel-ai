import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiJson, apiList } from '../api-client';
import { qk } from '../query-keys';
import type { Camera } from '../types';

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
        sourceType: 'rtsp',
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
    mutationFn: (body: Record<string, string | null>) =>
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
