import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../lib/api';

export interface SentinelRosterEntry {
  id: string;
  username: string;
  mfaEnabled: boolean;
}

/**
 * MFA status for the native Frigate Users table. The roster is admin-only and
 * answers 401/403 when no Sentinel session exists; that is expected (a user
 * who never signed in has no Sentinel account) and must not surface as an
 * error in Frigate's page.
 */
export function useSentinelRoster() {
  const [entries, setEntries] = useState<SentinelRosterEntry[]>([]);
  const [loaded, setLoaded] = useState(false);

  const reload = useCallback(async () => {
    try {
      const res = await api('/users/roster');
      if (!res.ok) {
        setEntries([]);
        return;
      }
      const body = (await res.json()) as SentinelRosterEntry[];
      setEntries(Array.isArray(body) ? body : []);
    } catch {
      setEntries([]);
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  const reset = useCallback(
    async (username: string): Promise<boolean> => {
      const res = await api(
        `/users/by-username/${encodeURIComponent(username)}/reset-mfa`,
        { method: 'POST' },
      );
      if (res.ok) await reload();
      return res.ok;
    },
    [reload],
  );

  const byUsername = useMemo(
    () => new Map(entries.map((e) => [e.username, e])),
    [entries],
  );

  return { roster: byUsername, loaded, reset };
}
