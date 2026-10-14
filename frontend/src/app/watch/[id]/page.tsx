'use client';
import { useCamera } from '../../../lib/queries/cameras';
import { WebRTCPlayer } from '../../../components/WebRTCPlayer';
import { useLocale } from '../../../components/LocaleProvider';
import { Card, CardContent, CardHeader, CardTitle } from '../../../components/ui/card';

export default function WatchDetail({ params }: { params: { id: string } }) {
  const { data: camera } = useCamera(params.id);
  const { tr } = useLocale();

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold tracking-tight">{camera ? camera.name : tr('watch.title')}</h1>
      <Card>
        <CardHeader>
          <CardTitle>{camera ? camera.name : tr('watch.title')}</CardTitle>
        </CardHeader>
        <CardContent>
          <WebRTCPlayer cameraId={params.id} />
        </CardContent>
      </Card>
    </div>
  );
}
