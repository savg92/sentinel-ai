'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Minimize, Maximize } from 'lucide-react';
import { useCamera } from '../../../lib/queries/cameras';
import { useAreas } from '../../../lib/queries/areas';
import { CameraFrame } from '../../../components/CameraFrame';
import { useLocale } from '../../../components/LocaleProvider';
import { Button } from '../../../components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '../../../components/ui/card';

export default function WatchDetail({ params }: { params: { id: string } }) {
  const { data: camera } = useCamera(params.id);
  const { data: areas = [] } = useAreas();
  const { tr } = useLocale();
  const ref = useRef<HTMLDivElement>(null);
  const [isFs, setIsFs] = useState(false);
  const [alive, setAlive] = useState(false);
  const areaNames = useMemo(() => {
    const byId = new Map(areas.map((a) => [a.id, a.name]));
    return (camera?.areaIds ?? []).map((id) => byId.get(id)).filter((n): n is string => !!n);
  }, [areas, camera]);

  useEffect(() => {
    const onChange = () => setIsFs(document.fullscreenElement === ref.current);
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  async function exit() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
    } catch {
      /* already out */
    }
  }

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold tracking-tight">{camera ? camera.name : tr('watch.title')}</h1>
      <div ref={ref} className={isFs ? 'relative h-full min-h-0 w-full bg-black' : undefined}>
        {isFs ? (
          <>
            <CameraFrame cameraId={params.id} name={camera?.name ?? ''} areaNames={areaNames} fill />
            <button type="button" title={tr('watch.exitFullscreen')} onClick={exit} className="absolute left-1/2 top-2 z-10 -translate-x-1/2 rounded bg-black/55 p-1.5 text-white opacity-70 transition-opacity hover:opacity-100">
              <Minimize className="h-4 w-4" />
            </button>
          </>
        ) : (
          <Card>
            <CardHeader className="flex flex-row items-center justify-between gap-2">
              <CardTitle>{camera ? camera.name : tr('watch.title')}</CardTitle>
              {/* Hidden while the stream is dead — nothing to fullscreen. */}
              {alive && (
                <Button
                  variant="ghost"
                  size="sm"
                  title={tr('watch.fullscreen')}
                  onClick={async () => {
                    try {
                      if (document.fullscreenElement) await document.exitFullscreen();
                      else await ref.current?.requestFullscreen();
                    } catch {
                      /* unavailable — stays inline */
                    }
                  }}
                >
                  <Maximize />
                </Button>
              )}
            </CardHeader>
            <CardContent>
              <CameraFrame
                cameraId={params.id}
                name={camera?.name ?? ''}
                areaNames={areaNames}
                onAliveChange={setAlive}
                onToggleFullscreen={alive ? () => ref.current?.requestFullscreen().catch(() => undefined) : undefined}
              />
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  );
}
