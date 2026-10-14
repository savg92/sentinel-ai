import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiJson, apiList } from '../api-client';
import { qk } from '../query-keys';
import type { SentinelEvent } from '../socket';

interface BehaviorEntry {
  behaviorType: string;
  dwellSeconds: number | null;
  crossingCount: number | null;
  at: string;
}
interface RuleMatch {
  ruleId: string;
  ruleName: string | null;
  matchedAt: string;
}
export interface EventDetail extends SentinelEvent {
  endTime?: string;
  threatScoreBreakdown?: Record<string, number>;
  behavior: BehaviorEntry[];
  ruleMatches: RuleMatch[];
}

export function useEvents() {
  return useQuery({ queryKey: qk.events, queryFn: () => apiList<SentinelEvent>('/events') });
}

export function useEvent(id: string) {
  return useQuery({
    queryKey: qk.event(id),
    queryFn: () => apiJson<EventDetail>(`/events/${id}`),
    enabled: !!id,
  });
}

export function useBookmarkEvent(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => apiJson<unknown>(`/events/${id}/bookmark`, { method: 'POST', body: JSON.stringify({}) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.event(id) }),
  });
}
