'use client';
import { useEffect, useState } from 'react';
import { UserRound } from 'lucide-react';
import { api } from '../lib/api';

/** Recognition photos need the Authorization header, which <img> cannot send,
 *  so they are fetched through the API client and turned into blob URLs. */
export function FaceThumb({ recognitionId, alt, className = 'h-20 w-20' }: { recognitionId: string; alt: string; className?: string }) {
  const [url, setUrl] = useState('');
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let objectUrl = '';
    let cancelled = false;
    setUrl('');
    setFailed(false);
    api(`/faces/recognitions/${encodeURIComponent(recognitionId)}/photo`)
      .then(async (res) => {
        if (!res.ok) throw new Error(`photo ${res.status}`);
        const blob = await res.blob();
        if (cancelled) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [recognitionId]);

  if (failed || !url) {
    return (
      <span className={`${className} flex shrink-0 items-center justify-center rounded border border-border bg-muted text-muted-foreground`} aria-label={alt}>
        <UserRound className="h-5 w-5" />
      </span>
    );
  }
  return <img src={url} alt={alt} className={`${className} shrink-0 rounded border border-border object-cover`} />;
}
