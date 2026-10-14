'use client';
import { useCameras } from '../../lib/queries/cameras';
import { WebRTCPlayer } from '../../components/WebRTCPlayer';
import { useLocale } from '../../components/LocaleProvider';
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/card';

export default function WatchPage() {
  const { data: cameras = [] } = useCameras();
  const { tr } = useLocale();

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold tracking-tight">{tr('watch.grid')}</h1>
      {cameras.length === 0 ? (
        <p className="text-sm text-muted-foreground">{tr('watch.empty')}</p>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {cameras.map((c) => {
            return (
              <Card key={c.id}>
                <CardHeader>
                  <CardTitle>
                    <a href={`/watch/${c.id}`} className="text-primary underline-offset-4 hover:underline">
                      {c.name}
                    </a>
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <WebRTCPlayer cameraId={c.id} />
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
