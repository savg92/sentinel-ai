import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiJson, apiList } from '../api-client';
import { qk } from '../query-keys';
import type { FaceProfile } from '../types';

export function useFaceProfiles() {
  return useQuery({ queryKey: qk.faces, queryFn: () => apiList<FaceProfile>('/faces/profiles') });
}

export function useCreateFaceProfile() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { name: string; role: string }) =>
      apiJson<FaceProfile>('/faces/profiles', { method: 'POST', body: JSON.stringify(input) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.faces }),
  });
}

export function useFaceHistory(id: string) {
  return useQuery({
    queryKey: qk.faceHistory(id),
    queryFn: () => apiList<unknown>(`/faces/profiles/${id}/history`),
    enabled: !!id,
  });
}

export function useFaceQueue() {
  return useQuery({
    queryKey: qk.faceQueue,
    queryFn: async () => {
      const [queue, profiles] = await Promise.all([
        apiList<unknown>('/faces/unassigned'),
        apiList<FaceProfile>('/faces/profiles'),
      ]);
      return { queue, profiles };
    },
  });
}

export function useAssignFace() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, profileId }: { id: string; profileId: string }) =>
      apiJson<unknown>(`/faces/recognitions/${id}/assign`, {
        method: 'POST',
        body: JSON.stringify({ profileId }),
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.faceQueue }),
  });
}

export function useRejectFace() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiJson<unknown>(`/faces/recognitions/${id}/reject`, { method: 'POST' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.faceQueue }),
  });
}

/** "Add this person": creates the profile from the stored face crop and enrolls it. */
export function usePromoteFace() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, name, role }: { id: string; name: string; role: string }) =>
      apiJson<FaceProfile>(`/faces/recognitions/${id}/promote`, {
        method: 'POST',
        body: JSON.stringify({ name, role }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: qk.faceQueue });
      qc.invalidateQueries({ queryKey: qk.faces });
    },
  });
}
