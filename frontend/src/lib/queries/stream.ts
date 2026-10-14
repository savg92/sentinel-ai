import { useQuery } from '@tanstack/react-query';
import { apiJson } from '../api-client';

// Short-lived MJPEG view token (10min, camera+site bound). <img> tags can't
// send Authorization headers, so the token goes in ?t=.
export function useMjpegToken(cameraId: string) {
  return useQuery({
    queryKey: ['cameras', cameraId, 'mjpeg-token'],
    queryFn: () => apiJson<{ token?: string }>(`/cameras/${cameraId}/mjpeg-token`),
    enabled: !!cameraId,
    staleTime: 8 * 60_000,
    retry: 1,
  });
}
