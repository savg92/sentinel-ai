import { LightNvrProvider } from './lightnvr.provider';

/** Minimal fetch stub: returns a JSON response and records the URL. */
function stubFetch(body: unknown, status = 200): { calls: string[]; restore: () => void } {
  const real = globalThis.fetch;
  const calls: string[] = [];
  (globalThis as unknown as { fetch: unknown }).fetch = async (url: string | URL) => {
    calls.push(String(url));
    return {
      ok: status >= 200 && status < 300,
      status,
      json: async () => body,
      text: async () => JSON.stringify(body),
      arrayBuffer: async () => new ArrayBuffer(0),
    };
  };
  return { calls, restore: () => ((globalThis as unknown as { fetch: unknown }).fetch = real) };
}

describe('LightNvrProvider', () => {
  const oldUrl = process.env.LIGHTNVR_URL;
  const oldUser = process.env.LIGHTNVR_USERNAME;
  const oldPass = process.env.LIGHTNVR_PASSWORD;

  beforeEach(() => {
    process.env.LIGHTNVR_URL = 'http://lightnvr:8080/';
    process.env.LIGHTNVR_USERNAME = 'admin';
    process.env.LIGHTNVR_PASSWORD = 'secret';
  });

  afterEach(() => {
    const restore = (key: string, value: string | undefined) => {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    };
    restore('LIGHTNVR_URL', oldUrl);
    restore('LIGHTNVR_USERNAME', oldUser);
    restore('LIGHTNVR_PASSWORD', oldPass);
  });

  it('normalizes recordings and keeps the row id for whole-file playback', async () => {
    const stub = stubFetch({
      recordings: [
        { id: 42, stream: 'porch', start_time: '2026-01-01T00:00:00Z', end_time: '2026-01-01T00:15:00Z', duration: 900 },
        { id: 43, stream: 'porch', start_time: '2026-01-01T00:15:00Z', end_time: null, start_time_unix: 1767226500 },
      ],
    });
    try {
      const rows = await new LightNvrProvider().recordings('porch', 1767225600, 1767227400);
      expect(rows).toHaveLength(2);
      expect(rows[0]).toMatchObject({ start: '2026-01-01T00:00:00Z', duration: 900, recordingId: '42' });
      expect(rows[1].recordingId).toBe('43');
      expect(stub.calls[0]).toContain('/api/recordings?stream=porch');
    } finally {
      stub.restore();
    }
  });

  it('rejects a recording that belongs to another camera', async () => {
    const stub = stubFetch({ id: 7, stream: 'garage' });
    try {
      await expect(new LightNvrProvider().playbackTarget('porch', 'recording/7')).rejects.toThrow('does not match camera');
    } finally {
      stub.restore();
    }
  });

  it('proxies an owned recording with Basic auth headers', async () => {
    const stub = stubFetch({ id: 7, stream: 'porch' });
    try {
      const target = await new LightNvrProvider().playbackTarget('porch', 'recording/7');
      expect(target.upstream).toBe('http://lightnvr:8080/api/recordings/play/7');
      expect(target.headers?.Authorization).toBe(`Basic ${Buffer.from('admin:secret').toString('base64')}`);
    } finally {
      stub.restore();
    }
  });

  it('rejects malformed playback paths', async () => {
    await expect(new LightNvrProvider().playbackTarget('porch', '../../etc/passwd')).rejects.toThrow('recording/<id>');
  });

  it('never sends recorder credentials to another origin', async () => {
    await expect(new LightNvrProvider().fetchMedia('http://evil.example/snapshot.jpg')).rejects.toThrow('stay on the recorder');
  });
});
