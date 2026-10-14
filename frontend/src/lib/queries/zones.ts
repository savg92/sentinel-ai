import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiJson, apiList } from '../api-client';
import { qk } from '../query-keys';
import type { Zone } from '../types';

export function useCameraZones(cameraId: string) {
  return useQuery({
    queryKey: qk.cameraZones(cameraId),
    queryFn: () => apiList<Zone>(`/cameras/${cameraId}/zones`),
    enabled: !!cameraId,
  });
}

export function useCreateZone(cameraId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { name: string; polygonCoords: Zone['polygonCoords']; threatMultiplier: number }) =>
      apiJson<Zone>(`/cameras/${cameraId}/zones`, { method: 'POST', body: JSON.stringify(input) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.cameraZones(cameraId) }),
  });
}

export function useDeleteZone(cameraId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiJson<unknown>(`/zones/${id}`, { method: 'DELETE' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.cameraZones(cameraId) }),
  });
}
