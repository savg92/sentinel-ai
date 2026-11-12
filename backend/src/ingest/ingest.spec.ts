import { CamerasService } from '../cameras/cameras.service';
import { EventsService } from '../events/events.service';
import { FacesService } from '../faces/faces.module';
import { IngestService } from './ingest.module';

const wire = (faces?: FacesService) => {
  const events = new EventsService(null);
  const cameras = new CamerasService(null);
  const ingest = new IngestService(events, cameras, faces ?? new FacesService(null), null);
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

  it('resolves (never rejects) when persistence fails — poison messages cannot kill the process', async () => {
    const events = new EventsService(null);
    (events as unknown as { memory: Map<string, never> }).memory.set = () => {
      throw new Error('no partition of relation "events" found for row');
    };
    const ingest = new IngestService(events, new CamerasService(null), new FacesService(null), null);
    await expect(
      ingest.handle('frigate/events', JSON.stringify({ id: 'evt1', camera: 'porch', label: 'person', type: 'person' })),
    ).resolves.toEqual({ error: true });
  });

  it('treats remote stats as ephemeral with node attribution', async () => {
    const { ingest } = wire();
    expect(await ingest.handle('frigate-remote/garage/events', 'not-json{{{')).toEqual({ error: true });
    expect(await ingest.handle('frigate-remote/garage/stats', '{}')).toEqual({ ephemeral: true, node: 'garage' });
  });

  it('namespaces remote cameras per node to avoid collisions', async () => {
    const { events, ingest } = wire();
    const local = (await ingest.handle('frigate/events', JSON.stringify({ id: 'evt8', camera: 'porch', label: 'person', type: 'person' }))) as {
      event: { cameraId: string };
    };
    const remote = (await ingest.handle('frigate-remote/garage/events', JSON.stringify({ id: 'evt9', camera: 'porch', label: 'person', type: 'person' }))) as {
      durable: boolean;
      event: { cameraId: string };
    };
    expect(remote.durable).toBe(true);
    expect(remote.event.cameraId).not.toBe(local.event.cameraId);
    expect(await events.get('evt9')).not.toBeNull();
  });

  it('fans a LightNVR payload out into one durable event per mapped label', async () => {
    const { events, ingest } = wire();
    const payload = {
      stream: 'front_door',
      timestamp: 1_700_000_000,
      snapshot_url: '/api/snapshots/front_door/1700000000.jpg',
      detections: [
        { label: 'person', x: 0.1, y: 0.2, width: 0.3, height: 0.4, zone_id: 'door' },
        { label: 'motion' },
        { label: 'vehicle', x: 0.5, y: 0.5, width: 0.2, height: 0.2 },
      ],
    };
    const res = (await ingest.handle('lightnvr/detections/front_door', JSON.stringify(payload))) as {
      durable: boolean;
      events: Array<{ eventId: string; label: string }>;
    };
    expect(res.durable).toBe(true);
    expect(res.events.map((e) => e.label)).toEqual(['person', 'car']);
    expect((await events.get('lightnvr:front_door:1700000000:0:person'))?.objectType).toBe('person');
    expect((await events.get('lightnvr:front_door:1700000000:2:car'))?.objectType).toBe('car');
    expect((await events.list({})).length).toBe(2);
  });

  it('deduplicates redelivered LightNVR detections by deterministic id', async () => {
    const { events, ingest } = wire();
    const raw = JSON.stringify({ stream: 'porch', timestamp: 1_700_000_100, detections: [{ label: 'person' }] });
    await ingest.handle('lightnvr/detections/porch', raw);
    await ingest.handle('lightnvr/detections/porch', raw);
    expect((await events.list({})).length).toBe(1);
  });

  it('ignores the binary LightNVR snapshot topic and non-durable detections', async () => {
    const { events, ingest } = wire();
    expect(await ingest.handle('lightnvr/detections/porch/snapshot', 'jpeg')).toEqual({ ephemeral: true });
    expect(
      await ingest.handle('lightnvr/detections/porch', JSON.stringify({ stream: 'porch', timestamp: 1, detections: [{ label: 'motion' }] })),
    ).toEqual({ ephemeral: true, kind: 'lightnvr' });
    expect(await events.list({})).toEqual([]);
  });

  it('rejects reindex commands without a site_id', async () => {
    const { ingest } = wire();
    expect(await ingest.handle('sentinel/site-a/commands/face_reindex', '{}')).toEqual({ error: true, reason: 'missing site_id' });
  });

  it('rejects reindex commands whose topic and payload sites disagree', async () => {
    const { ingest } = wire();
    expect(await ingest.handle('sentinel/site-a/commands/face_reindex', JSON.stringify({ site_id: 'site-b' }))).toEqual({
      error: true,
      reason: 'topic/payload site mismatch',
    });
  });

  it('skips reindex commands pinned to another site', async () => {
    process.env.SENTINEL_SITE_ID = 'site-a';
    try {
      const { ingest } = wire();
      expect(await ingest.handle('sentinel/site-b/commands/face_reindex', JSON.stringify({ site_id: 'site-b' }))).toEqual({
        skipped: true,
        reason: 'site pin mismatch',
      });
    } finally {
      delete process.env.SENTINEL_SITE_ID;
    }
  });

  it('runs reindex for the pinned site', async () => {
    process.env.SENTINEL_SITE_ID = 'site-a';
    try {
      const faces = new FacesService(null);
      faces.reindexSite = async (siteId: string) => ({ siteId, examined: 2, assigned: 1 });
      const { ingest } = wire(faces);
      expect(await ingest.handle('sentinel/site-a/commands/face_reindex', JSON.stringify({ site_id: 'site-a' }))).toEqual({
        siteId: 'site-a',
        examined: 2,
        assigned: 1,
      });
    } finally {
      delete process.env.SENTINEL_SITE_ID;
    }
  });
});
