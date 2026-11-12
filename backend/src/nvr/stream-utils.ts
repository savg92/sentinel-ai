import { createHash, randomBytes } from 'crypto';
import { Socket } from 'net';

/** Strict stream-URL gate: only fetchable schemes, RFC-3986-ish charset, no
 * whitespace/quotes/shell metacharacters (the URL lands in an NVR ffmpeg
 * command line, so this is a command-injection boundary). */
const STREAM_URL_RE = /^(rtsp|http|https):\/\/[^\s"'`$&|<>]{1,500}$/;

/** The list/detail endpoints serialize credentials redacted (`***`). If that
 * redacted form is ever submitted back (e.g. saving an edit form prefilled
 * with it), the literal stars would be stored and provisioned. Reject loudly
 * instead of bricking the camera — 400, never silent. */
export function hasRedactedCredentials(u: string): boolean {
  return u.includes('***');
}

/** Canonical stream identity for duplicate detection: scheme + host + port +
 * path, lowercased, credentials and query stripped. Two cameras on the same
 * identity make the source serve it twice — phone apps silently starve the
 * second consumer (EOF / no frames), so provisioning refuses it outright. */
export function normalizeStreamUrl(u: string): string | null {
  try {
    const p = new URL(u);
    if (!['rtsp:', 'http:', 'https:'].includes(p.protocol) || !p.hostname) return null;
    const port = p.port || (p.protocol === 'rtsp:' ? '554' : p.protocol === 'https:' ? '443' : '80');
    return `${p.protocol}//${p.hostname.toLowerCase()}:${port}${p.pathname.toLowerCase()}`;
  } catch {
    return null;
  }
}

/** Strict stream-URL gate: only fetchable schemes, RFC-3986-ish charset, no
 * whitespace/quotes/shell metacharacters. */
export function validStreamUrl(u: string): boolean {
  if (!STREAM_URL_RE.test(u)) return false;
  try {
    const parsed = new URL(u);
    return !!parsed.hostname && ['rtsp:', 'http:', 'https:'].includes(parsed.protocol);
  } catch {
    return false;
  }
}

/** Read user:password out of a stream URL without throwing on malformed input. */
export function streamCredentials(u: string): { username: string; password: string } {
  try {
    const parsed = new URL(u);
    return { username: decodeURIComponent(parsed.username), password: decodeURIComponent(parsed.password) };
  } catch {
    return { username: '', password: '' };
  }
}

/** RFC 2617 Digest response (qop=auth). IP Webcam serves RTSP Digest-only:
 * preemptive Basic makes it hang up, so challenge-response is mandatory. */
export function digestAuthHeader(
  username: string,
  password: string,
  method: string,
  uri: string,
  realm: string,
  nonce: string,
  qop = 'auth',
  nc = '00000001',
  cnonce = randomBytes(8).toString('hex'),
): string {
  const md5 = (s: string) => createHash('md5').update(s).digest('hex');
  const ha1 = md5(`${username}:${realm}:${password}`);
  const ha2 = md5(`${method}:${uri}`);
  const response = md5(`${ha1}:${nonce}:${nc}:${cnonce}:${qop}:${ha2}`);
  return `Digest username="${username}", realm="${realm}", nonce="${nonce}", uri="${uri}", response="${response}", qop=${qop}, nc=${nc}, cnonce="${cnonce}"`;
}

function parseChallenge(header: string): { realm: string; nonce: string; qop: string } | null {
  const realm = header.match(/realm="([^"]+)"/)?.[1];
  const nonce = header.match(/nonce="([^"]+)"/)?.[1];
  const qop = header.match(/qop=(?:"([^"]+)"|([^,\s]+))/)?.[1] ?? header.match(/qop=(?:"([^"]+)"|([^,\s]+))/)?.[2] ?? 'auth';
  if (!realm || !nonce) return null;
  return { realm, nonce, qop: qop.split(',')[0].trim() || 'auth' };
}

/** Preflight a stream BEFORE touching NVR config: TCP reachability plus a
 * protocol handshake (HTTP ranged GET / RTSP OPTIONS+DESCRIBE with Digest
 * challenge-response). Definite negatives fail closed with a reason;
 * unexpected errors fail open (proceed) so a quirky-but-working camera is
 * never blocked. Shared by the Frigate and LightNVR provisioners. */
export async function preflightStream(streamUrl: string, timeoutMs = 8000): Promise<{ ok: boolean; reason: string }> {
  let parsed: URL;
  try {
    parsed = new URL(streamUrl);
  } catch {
    return { ok: false, reason: 'stream URL is not a valid URL' };
  }
  const host = parsed.hostname;
  const port = Number(parsed.port) || (parsed.protocol === 'rtsp:' ? 554 : parsed.protocol === 'https:' ? 443 : 80);
  if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      const res = await fetch(streamUrl, { headers: { Range: 'bytes=0-1023' }, signal: ctl.signal });
      if (res.status === 401 || res.status === 403) return { ok: false, reason: 'camera demands different credentials (HTTP 401/403) — check user:password' };
      if (res.status >= 400 && res.status !== 416) return { ok: false, reason: `camera answered HTTP ${res.status} — check the URL` };
      try {
        await res.arrayBuffer();
      } catch {
        /* body aborted on purpose after headers */
      }
      return { ok: true, reason: 'reachable' };
    } catch (err) {
      return { ok: false, reason: `camera unreachable at ${host}:${port} (${(err as Error).message})` };
    } finally {
      clearTimeout(t);
    }
  }
  if (parsed.protocol === 'rtsp:') {
    return new Promise((resolve) => {
      const sock = new Socket();
      let done = false;
      let buf = '';
      let stage: 'options' | 'describe' | 'auth' = 'options';
      const finish = (r: { ok: boolean; reason: string }) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        try {
          sock.destroy();
        } catch {
          /* already gone */
        }
        resolve(r);
      };
      const timer = setTimeout(() => finish({ ok: false, reason: `camera unreachable at ${host}:${port} (RTSP timeout)` }), timeoutMs);
      const user = decodeURIComponent(parsed.username);
      const pass = decodeURIComponent(parsed.password);
      // ffmpeg-style: absolute credential-less URI in the request line AND
      // the Digest uri (path-only gets a 401), no preemptive auth (hangs
      // Digest-only servers), no Accept games.
      const target = `${parsed.protocol}//${host}:${port}${parsed.pathname}${parsed.search}`;
      const statusOf = () => Number(buf.match(/RTSP\/1\.0 (\d{3})/)?.[1] ?? 0);
      const complete = () => /RTSP\/1\.0 \d{3}/.test(buf) && buf.includes('\r\n\r\n');
      sock.on('data', (chunk: Buffer) => {
        buf += chunk.toString('latin1');
        if (!complete()) return;
        const code = statusOf();
        if (stage === 'options') {
          if (code >= 400 && code !== 401) return finish({ ok: false, reason: `camera answered RTSP ${code} to OPTIONS — check host/port` });
          stage = 'describe';
          buf = '';
          sock.write(`DESCRIBE ${target} RTSP/1.0\r\nCSeq: 2\r\nAccept: application/sdp\r\n\r\n`);
        } else if (stage === 'describe') {
          if (code === 401) {
            const www = buf.match(/WWW-Authenticate: Digest ([^\r\n]+)/i)?.[1] ?? '';
            const chal = parseChallenge(www);
            if (!chal || user === '') {
              return finish({ ok: false, reason: 'camera demands RTSP credentials (401) — check user:password' });
            }
            stage = 'auth';
            buf = '';
            const header = digestAuthHeader(user, pass, 'DESCRIBE', target, chal.realm, chal.nonce, chal.qop);
            sock.write(`DESCRIBE ${target} RTSP/1.0\r\nCSeq: 3\r\nAccept: application/sdp\r\nAuthorization: ${header}\r\n\r\n`);
          } else if (code === 404) {
            return finish({ ok: false, reason: 'no such stream on the camera (RTSP 404) — check the path' });
          } else if (code >= 400) {
            return finish({ ok: false, reason: `camera answered RTSP ${code} to DESCRIBE — check the path` });
          } else if (/^m=video/m.test(buf)) {
            return finish({ ok: true, reason: 'reachable, video track present' });
          } else {
            return finish({ ok: true, reason: 'reachable' });
          }
        } else {
          if (code === 401) return finish({ ok: false, reason: 'camera rejected the credentials (RTSP 401) — check user:password' });
          if (code === 404) return finish({ ok: false, reason: 'no such stream on the camera (RTSP 404) — check the path' });
          if (code >= 400) return finish({ ok: false, reason: `camera answered RTSP ${code} to DESCRIBE — check the path` });
          if (/^m=video/m.test(buf)) return finish({ ok: true, reason: 'reachable, video track present' });
          return finish({ ok: true, reason: 'reachable' });
        }
      });
      sock.on('error', (err: Error) => finish({ ok: false, reason: `camera unreachable at ${host}:${port} (${err.message})` }));
      sock.on('close', () => finish({ ok: false, reason: `camera closed the connection at ${host}:${port} — it may cap concurrent consumers` }));
      sock.connect(port, host, () => {
        // No preemptive auth: Digest-only servers (IP Webcam) hang up on it.
        sock.write('OPTIONS * RTSP/1.0\r\nCSeq: 1\r\n\r\n');
      });
    });
  }
  return { ok: false, reason: `unsupported scheme ${parsed.protocol}` };
}

/** Dimensions from a JPEG SOFn header (baseline/progressive/others): the
 * frame height and width live right after the marker. Used to size NVR
 * detect buffers to what the camera actually sends — upscaling a 640x480
 * source to 1280x720 costs ~3x the frame memory and adds no detail. */
export function jpegSize(buf: Buffer): { width: number; height: number } | null {
  let i = 2; // SOI
  while (i + 9 < buf.length) {
    if (buf[i] !== 0xff) {
      i++;
      continue;
    }
    const marker = buf[i + 1];
    // SOF0..SOF15 except DHT(c4), JPG(c8) and DAC(cc) carry the frame size.
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
    }
    const len = buf.readUInt16BE(i + 2);
    if (len < 2) return null;
    i += 2 + len;
  }
  return null;
}

/** Best-effort source resolution for http(s) MJPEG cameras: read the first
 * chunk of the stream and parse its JPEG header. Failures return null and the
 * caller falls back to the 1280x720 default — never blocks provisioning. */
export async function probeHttpResolution(streamUrl: string, timeoutMs = 6000): Promise<{ width: number; height: number } | null> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(streamUrl, { headers: { Range: 'bytes=0-131071' }, signal: ctl.signal });
    if (!res.ok || !res.body) return null;
    const reader = res.body.getReader();
    const chunks: Buffer[] = [];
    let total = 0;
    while (total < 131072) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(Buffer.from(value));
      total += value.length;
      const joined = chunks.length === 1 ? chunks[0] : Buffer.concat(chunks);
      const size = jpegSize(joined);
      if (size) {
        try {
          await reader.cancel();
        } catch {
          /* stream already ended */
        }
        return size;
      }
    }
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}
