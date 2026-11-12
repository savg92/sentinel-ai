import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiJson, apiList } from '../api-client';
import { qk } from '../query-keys';
import type { Rule } from '../types';

export function useRules() {
  return useQuery({ queryKey: qk.rules, queryFn: () => apiList<Rule>('/rules') });
}

export function useCreateRule() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: Record<string, unknown>) =>
      apiJson<Rule>('/rules', { method: 'POST', body: JSON.stringify(input) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.rules }),
  });
}

export function useToggleRule() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (rule: Rule) =>
      apiJson<unknown>(`/rules/${rule.id}/enable`, {
        method: 'PATCH',
        body: JSON.stringify({ enabled: !rule.enabled }),
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.rules }),
  });
}

export function useDeleteRule() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiJson<unknown>(`/rules/${id}`, { method: 'DELETE' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.rules }),
  });
}
