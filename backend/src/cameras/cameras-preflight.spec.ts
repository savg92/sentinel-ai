import { createServer, type Server, type Socket } from 'net';
import { CamerasService, digestAuthHeader, jpegSize, normalizeStreamUrl, preflightStream } from './cameras.service';

describe('jpegSize', () => {
  // Minimal JPEG: SOI + APP0 segment + SOF0 carrying 640x480.
  function makeJpeg(width: number, height: number): Buffer {
    // SOF0 segment: FF C0 | length(2) | precision(1) | height(2) | width(2)
    const soi = Buffer.from([0xff, 0xd8]);
    const app0 = Buffer.alloc(18); // FF E0 + len(2) + payload
    app0.writeUInt16BE(0xffe0, 0);
    app0.writeUInt16BE(16, 2);
    const sof = Buffer.alloc(9);
    sof.writeUInt16BE(0xffc0, 0); // SOF0
    sof.writeUInt16BE(7, 2); // length (covers precision+height+width)
    sof.writeUInt8(8, 4); // sample precision
    sof.writeUInt16BE(height, 5);
    sof.writeUInt16BE(width, 7);
    return Buffer.concat([soi, app0, sof, Buffer.from([0xff, 0xd9])]);
  }

  it('reads dimensions from the SOF header', () => {
    expect(jpegSize(makeJpeg(640, 480))).toEqual({ width: 640, height: 480 });
    expect(jpegSize(makeJpeg(1920, 1080))).toEqual({ width: 1920, height: 1080 });
  });

  it('returns null for non-JPEG input', () => {
    expect(jpegSize(Buffer.from('not a jpeg at all'))).toBeNull();
    expect(jpegSize(Buffer.alloc(0))).toBeNull();
  });
});

describe('digestAuthHeader', () => {
  it('matches the RFC 2617 reference vector', () => {
    // RFC 2617 §3.5 example: fixed nc/cnonce make the response deterministic.
    const header = digestAuthHeader(
      'Mufasa',
      'Circle Of Life',
      'GET',
      '/dir/index.html',
      'testrealm@host.com',
      'dcd98b7102dd2f0e8b11d0f600bfb0c093',
      'auth',
      '00000001',
      '0a4f113b',
    );
    expect(header).toContain('response="6629fae49393a05397450978507c4ef1"');
  });
});

// Shared RTSP mock: OPTIONS → 200, DESCRIBE → 200 + video SDP (modes flip
// auth/missing-path failures). Module scope so the duplicate-guard test can
// point its preflight at a live handshake.
let rtspServer: Server;
let rtspPort = 0;
let rtspMode: 'ok' | 'auth' | 'missing' = 'ok';

beforeAll(
  () =>
    new Promise<void>((resolve) => {
      rtspServer = createServer((sock: Socket) => {
        let buf = '';
        sock.on('data', (chunk: Buffer) => {
          buf += chunk.toString('latin1');
          if (rtspMode === 'auth') {
            // Always 401: any credentials (right or wrong) fail here.
            sock.write('RTSP/1.0 401 Unauthorized\r\nCSeq: 1\r\nWWW-Authenticate: Digest realm="test", nonce="n1"\r\n\r\n');
            return;
          }
          if (buf.startsWith('OPTIONS')) {
            buf = '';
            sock.write('RTSP/1.0 200 OK\r\nCSeq: 1\r\nPublic: OPTIONS, DESCRIBE\r\n\r\n');
          } else if (buf.startsWith('DESCRIBE')) {
            if (rtspMode === 'missing') {
              sock.write('RTSP/1.0 404 Not Found\r\nCSeq: 2\r\n\r\n');
            } else if (buf.includes('Authorization: Digest')) {
              const sdp = 'v=0\r\nm=video 0 RTP/AVP 96\r\na=rtpmap:96 H264/90000\r\n';
              sock.write(
                `RTSP/1.0 200 OK\r\nCSeq: 2\r\nContent-Type: application/sdp\r\nContent-Length: ${sdp.length}\r\n\r\n${sdp}`,
              );
            } else {
              // Digest-only server: unauthenticated DESCRIBE gets a challenge.
              sock.write('RTSP/1.0 401 Unauthorized\r\nCSeq: 2\r\nWWW-Authenticate: Digest realm="IP Webcam", nonce="1792047657", qop="auth"\r\n\r\n');
            }
            buf = '';
          }
        });
      });
      rtspServer.listen(0, '127.0.0.1', () => {
        rtspPort = (rtspServer.address() as { port: number }).port;
        resolve();
      });
    }),
);

afterAll(
  () =>
    new Promise<void>((resolve) => {
      rtspServer.close(() => resolve());
    }),
);

describe('normalizeStreamUrl', () => {
  it('strips credentials, query and case', () => {
    expect(normalizeStreamUrl('rtsp://ADMIN:pw@192.168.1.67:8080/H264_Ulaw.sdp?x=1')).toBe(
      'rtsp://192.168.1.67:8080/h264_ulaw.sdp',
    );
    expect(normalizeStreamUrl('http://h:80/v')).toBe('http://h:80/v');
    expect(normalizeStreamUrl('http://h/v')).toBe('http://h:80/v');
    expect(normalizeStreamUrl('https://h/v')).toBe('https://h:443/v');
    expect(normalizeStreamUrl('rtsp://h/x')).toBe('rtsp://h:554/x');
    expect(normalizeStreamUrl('ftp://h/x')).toBeNull();
    expect(normalizeStreamUrl('not a url')).toBeNull();
  });
});

describe('preflightStream (RTSP)', () => {
  it('passes a healthy RTSP handshake with a video track', async () => {
    rtspMode = 'ok';
    const r = await preflightStream(`rtsp://user:pw@127.0.0.1:${rtspPort}/h264_ulaw.sdp`);
    expect(r.ok).toBe(true);
  });

  it('fails closed on bad credentials and missing paths', async () => {
    rtspMode = 'auth';
    await expect(preflightStream(`rtsp://user:WRONG@127.0.0.1:${rtspPort}/x.sdp`)).resolves.toMatchObject({ ok: false });
    rtspMode = 'missing';
    const r = await preflightStream(`rtsp://user:pw@127.0.0.1:${rtspPort}/nope.sdp`);
    expect(r.ok).toBe(false);
    expect(r.reason).toContain('404');
  });

  it('fails closed on unreachable hosts', async () => {
    await expect(preflightStream('rtsp://127.0.0.1:1/x.sdp', 1500)).resolves.toMatchObject({ ok: false });
  });
});

describe('preflightStream (HTTP)', () => {
  const realFetch = globalThis.fetch;

  afterEach(() => {
    (globalThis as unknown as { fetch: unknown }).fetch = realFetch;
  });

  it('passes reachable streams and fails closed on 401/refused', async () => {
    (globalThis as unknown as { fetch: unknown }).fetch = async () => ({ status: 206, arrayBuffer: async () => new ArrayBuffer(0) });
    await expect(preflightStream('http://h/video')).resolves.toMatchObject({ ok: true });
    (globalThis as unknown as { fetch: unknown }).fetch = async () => ({ status: 401, arrayBuffer: async () => new ArrayBuffer(0) });
    const r = await preflightStream('http://h/video');
    expect(r.ok).toBe(false);
    expect(r.reason).toContain('401');
    (globalThis as unknown as { fetch: unknown }).fetch = async () => {
      throw new Error('connect ECONNREFUSED');
    };
    await expect(preflightStream('http://h/video')).resolves.toMatchObject({ ok: false });
  });
});

describe('duplicate stream guard', () => {
  const realFetch = globalThis.fetch;

  afterEach(() => {
    (globalThis as unknown as { fetch: unknown }).fetch = realFetch;
  });

  it('refuses a URL already consumed by another Frigate camera', async () => {
    rtspMode = 'ok';
    const target = `rtsp://admin:pw@127.0.0.1:${rtspPort}/h264_ulaw.sdp`;
    (globalThis as unknown as { fetch: unknown }).fetch = async (url: string) => {
      if (String(url).endsWith('/api/config')) {
        return {
          ok: true,
          json: async () => ({ cameras: { j7_2: { ffmpeg: { inputs: [{ path: target }] } } } }),
        };
      }
      return { ok: true, status: 206, arrayBuffer: async () => new ArrayBuffer(0) };
    };
    const svc = new CamerasService(null as never);
    const cam = await svc.create({
      name: 'dup',
      frigateId: 'dup_test',
      rtspUrl: target,
      sourceType: 'rtsp',
      retentionDays: 90,
    });
    expect(cam.provisioning?.ok).toBe(false);
    expect(cam.provisioning?.reason).toContain('j7_2');
  });

  it('lets MJPEG duplicates through (independent per-connection frames)', async () => {
    (globalThis as unknown as { fetch: unknown }).fetch = async (url: string) => {
      if (String(url).endsWith('/api/config')) {
        return { ok: true, json: async () => ({ cameras: {} }) };
      }
      if (String(url).endsWith('/api/restart')) return { ok: true };
      if (String(url).endsWith('/api/stats')) return { ok: true, json: async () => ({ cameras: {} }) };
      return { ok: true, status: 206, arrayBuffer: async () => new ArrayBuffer(0) };
    };
    const svc = new CamerasService(null as never);
    const cam = await svc.create({
      name: 'mjpgdup',
      frigateId: 'mjpgdup_test',
      rtspUrl: 'http://h/video',
      sourceType: 'mjpeg',
      retentionDays: 90,
    });
    // No duplicate block for MJPEG; it proceeds to file+restart (restart ok,
    // stats empty → honest not-yet-up reason, never a false duplicate refusal).
    expect(cam.provisioning?.reason ?? '').not.toContain('already used');
  });
});
