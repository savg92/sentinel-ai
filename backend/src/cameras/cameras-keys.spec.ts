import { ConflictException } from '@nestjs/common';
import { CamerasService, inferSourceType } from './cameras.service';

const base = {
  name: 'phone',
  frigateId: 'phone',
  rtspUrl: 'rtsp://example/stream',
  sourceType: 'rtsp',
  retentionDays: 90,
  siteId: '38d99320-c9d2-4d06-a19f-1b58d3bf218f',
};

function rowFor(frigateId: string) {
  return { id: 'cam-1', name: 'phone', frigateId, rtspUrl: 'rtsp://example/stream', sourceType: 'rtsp', retentionDays: 90, siteId: base.siteId, onvifHost: null, onvifPort: null, onvifUser: null, onvifPass: null, width: null, height: null, fps: null, bitrateKbps: null };
}

function mock(taken: string[]) {
  const creates: string[] = [];
  const prisma = {
    camera: {
      findUnique: async ({ where }: { where: { frigateId: string } }) =>
        taken.includes(where.frigateId) ? rowFor(where.frigateId) : null,
      create: async ({ data }: { data: { frigateId: string } }) => {
        creates.push(data.frigateId);
        return rowFor(data.frigateId);
      },
    },
    cameraArea: { findMany: async () => [] },
  };
  return { prisma: prisma as never, creates };
}

describe('camera site-scoped keys', () => {
  it('keeps the clean key when unused', async () => {
    const { prisma, creates } = mock([]);
    const cam = await new CamerasService(prisma).create({ ...base });
    expect(cam.frigateId).toBe('phone');
    expect(creates).toEqual(['phone']);
  });

  it('slugifies hyphens and accents to valid frigate keys', async () => {
    const { frigateSlug } = await import('./cameras.service');
    expect(frigateSlug('test-mjpeg')).toBe('test_mjpeg');
    expect(frigateSlug('a52 2')).toBe('a52_2');
    expect(frigateSlug('  Frente  ')).toBe('frente');
    expect(frigateSlug('!!!')).toBe('cam');
  });

  it('falls back to a site-scoped key when the slug is taken elsewhere', async () => {
    const { prisma, creates } = mock(['phone']);
    const cam = await new CamerasService(prisma).create({ ...base });
    expect(cam.frigateId).toBe('38d99320_phone');
    expect(creates).toEqual(['38d99320_phone']);
  });

  it('returns 409 only when the scoped key is also taken', async () => {
    const { prisma, creates } = mock(['phone', '38d99320_phone']);
    await expect(new CamerasService(prisma).create({ ...base })).rejects.toBeInstanceOf(ConflictException);
    expect(creates).toEqual([]);
  });

  it('marks list entries known to Frigate', async () => {
    const row = {
      id: 'cam-1', name: 'phone', frigateId: 'phone', rtspUrl: 'rtsp://x', sourceType: 'rtsp',
      retentionDays: 90, siteId: null, onvifHost: null, onvifPort: null, onvifUser: null,
      onvifPass: null, width: null, height: null, fps: null, bitrateKbps: null,
    };
    const prisma = {
      camera: { findMany: async () => [row, { ...row, id: 'cam-2', frigateId: 'ghost' }] },
      cameraArea: { findMany: async () => [] },
    };
    (globalThis as unknown as { fetch: unknown }).fetch = async () => ({
      ok: true,
      json: async () => ({ cameras: { phone: {} } }),
    });
    try {
      const list = await new CamerasService(prisma as never).list();
      expect(list.find((c) => c.id === 'cam-1')?.inFrigate).toBe(true);
      expect(list.find((c) => c.id === 'cam-2')?.inFrigate).toBe(false);
    } finally {
      delete (globalThis as unknown as { fetch: unknown }).fetch;
    }
  });
});

describe('camera source type', () => {
  it('labels HTTP/MJPEG feeds from the URL even when the row says rtsp', () => {
    expect(inferSourceType('http://192.168.1.20:8080/video', 'rtsp')).toBe('mjpeg');
    expect(inferSourceType('https://cam.local/snapshot.jpg', 'rtsp')).toBe('mjpeg');
    expect(inferSourceType('http://cam.local/stream', 'rtsp')).toBe('mjpeg');
    expect(inferSourceType('http://cam.local/control', 'rtsp')).toBe('http');
  });

  it('keeps RTSP as RTSP', () => {
    expect(inferSourceType('rtsp://cam.local/h264', 'rtsp')).toBe('rtsp');
    expect(inferSourceType('rtsps://cam.local/h264', 'rtsp')).toBe('rtsp');
  });
});
