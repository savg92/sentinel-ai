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
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.cameras }),
  });
}

export function useUpdateCamera(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: Record<string, string>) =>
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
