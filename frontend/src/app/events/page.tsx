'use client';
import { useEvents } from '../../lib/queries/events';
import { EventTimeline } from '../../components/EventTimeline';
import { useLocale } from '../../components/LocaleProvider';
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/card';

export default function EventsPage() {
  const { data: events = [], isLoading } = useEvents();
  const { tr } = useLocale();
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold tracking-tight">{tr('events.title')}</h1>
      <Card>
        <CardHeader>
          <CardTitle>{tr('events.title')}</CardTitle>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <p className="text-sm text-muted-foreground">{tr('events.loading')}</p>
          ) : (
            <EventTimeline events={events} />
          )}
        </CardContent>
      </Card>
    </div>
  );
}
