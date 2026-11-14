import { useEffect, useState } from 'react';
import useSWR from 'swr';
import { ShieldAlert } from 'lucide-react';
import type { ReviewSegment } from '@/types/review';
import { api, getAccessToken, tryRefresh } from '../lib/api';

type ThreatEvent = {
  threatScore?: number;
  threatScoreBreakdown?: Record<string, number>;
  objectType?: string;
};

const COLORS = (score: number) =>
  score >= 85
    ? 'bg-red-500/15 text-red-600 dark:text-red-400'
    : score >= 50
      ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
      : 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400';

/**
 * Threat score from Sentinel, rendered on Frigate's own review cards. The
 * first detection id in a review segment is the Frigate event id, which
 * Sentinel's /events/:id accepts directly.
 */
export function SentinelThreatBadge({ review }: { review: ReviewSegment }) {
  const detectionId = review.data?.detections?.[0];
  const [ready, setReady] = useState(() => !!getAccessToken());

  useEffect(() => {
    if (ready) return;
    let cancelled = false;
    // Silent refresh only: a badge must never open a login dialog.
    tryRefresh().then((ok) => {
      if (!cancelled && ok) setReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, [ready]);

  const { data } = useSWR<ThreatEvent | null>(
    ready && detectionId ? ['sentinel-threat', detectionId] : null,
    async () => {
      const res = await api(`/events/${encodeURIComponent(detectionId)}`);
      if (!res.ok) return null;
      // A detection Frigate has but Sentinel has not scored answers 200 with an
      // empty body; JSON.parse('') would throw inside SWR.
      const text = await res.text();
      if (!text) return null;
      try {
        return JSON.parse(text) as ThreatEvent;
      } catch {
        return null;
      }
    },
    { revalidateOnFocus: false, shouldRetryOnError: false },
  );

  if (!data || typeof data.threatScore !== 'number') return null;

  const breakdown = data.threatScoreBreakdown ?? {};
  const detail = Object.entries(breakdown)
    .map(([k, v]) => `${k} ${v}`)
    .join(' · ');

  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${COLORS(data.threatScore)}`}
      title={detail ? `Threat ${data.threatScore} — ${detail}` : `Threat ${data.threatScore}`}
    >
      <ShieldAlert className="size-3" />
      {data.threatScore}
    </span>
  );
}
