import { CamerasService } from '../cameras/cameras.service';
import { EventsService } from '../events/events.service';
import { IngestService } from './ingest.module';

const wire = () => {
  const events = new EventsService(null);
  const cameras = new CamerasService(null);
  const ingest = new IngestService(events, cameras, null);
  return { events, ingest };
};

describe('IngestService classification (FR-EIS-02/03)', () => {
  it('treats frigate/stats as ephemeral (never persisted)', async () => {
    const { events, ingest } = wire();
    expect(await ingest.handle('frigate/stats', '{}')).toEqual({ ephemeral: true });
    expect(await events.list({})).toEqual([]);
  });

  it('persists person detections as durable events (before any enqueue)', async () => {
    const { events, ingest } = wire();
    const res = (await ingest.handle('frigate/events', JSON.stringify({ id: 'evt1', camera: 'porch', label: 'person', type: 'person' }))) as {
      durable: boolean;
      event: { eventId: string };
    };
    expect(res.durable).toBe(true);
    expect(await events.get('evt1')).not.toBeNull();
  });

  it('ignores unknown non-durable kinds', async () => {
    const { events, ingest } = wire();
    expect(await ingest.handle('frigate/events', JSON.stringify({ id: 'x', camera: 'c', type: 'heartbeat_stuff' }))).toEqual({
      ephemeral: true,
      kind: 'heartbeat_stuff',
    });
    expect(await events.list({})).toEqual([]);
  });

  it('auto-registers unknown frigate cameras as placeholders', async () => {
    const { events, ingest } = wire();
    await ingest.handle('frigate/events', JSON.stringify({ id: 'evt9', camera: 'new_cam', label: 'car', type: 'car' }));
    const evt = await events.get('evt9');
    expect(evt?.cameraId).toMatch(/^cam_/);
  });

  it('rejects malformed payloads without crashing', async () => {
    const { ingest } = wire();
    expect(await ingest.handle('frigate/events', 'not-json{{{')).toEqual({ error: true });
  });
});
