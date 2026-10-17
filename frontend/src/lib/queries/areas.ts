import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiJson, apiList } from '../api-client';
import { qk } from '../query-keys';

export interface Area {
  id: string;
  name: string;
  siteId?: string | null;
  cameras: Array<{ id: string; name: string }>;
}

export function useAreas() {
  return useQuery({ queryKey: qk.areas, queryFn: () => apiList<Area>('/areas') });
}

export function useCreateArea() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { name: string }) => apiJson<Area>('/areas', { method: 'POST', body: JSON.stringify(input) }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: qk.areas });
      qc.invalidateQueries({ queryKey: qk.cameras });
    },
  });
}

export function useUpdateArea() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, name }: { id: string; name: string }) =>
      apiJson<Area>(`/areas/${id}`, { method: 'PUT', body: JSON.stringify({ name }) }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: qk.areas });
      qc.invalidateQueries({ queryKey: qk.cameras });
    },
  });
}

export function useDeleteArea() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiJson<unknown>(`/areas/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: qk.areas });
      qc.invalidateQueries({ queryKey: qk.cameras });
    },
  });
}

export function useAddAreaCamera() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ areaId, cameraId }: { areaId: string; cameraId: string }) =>
      apiJson<unknown>(`/areas/${areaId}/cameras`, { method: 'POST', body: JSON.stringify({ cameraId }) }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: qk.areas });
      qc.invalidateQueries({ queryKey: qk.cameras });
    },
  });
}

export function useRemoveAreaCamera() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ areaId, cameraId }: { areaId: string; cameraId: string }) =>
      apiJson<unknown>(`/areas/${areaId}/cameras/${cameraId}`, { method: 'DELETE' }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: qk.areas });
      qc.invalidateQueries({ queryKey: qk.cameras });
    },
  });
}
