import { createHash, randomBytes } from 'crypto';

export type PtzAction = 'up' | 'down' | 'left' | 'right' | 'stop' | 'preset';

export interface PtzTarget {
  host: string;
  port?: number;
  username?: string;
  password?: string;
  profileToken?: string;
}

const PROFILE = 'MediaProfile_Channel1_MainStream';

/** WS-Security UsernameToken digest for ONVIF (no new dependencies). */
export function wsseHeader(username: string, password: string, created = new Date().toISOString()): string {
  const nonce = randomBytes(16);
  const digest = createHash('sha1').update(Buffer.concat([nonce, Buffer.from(created), Buffer.from(password)])).digest('base64');
  return `<wsse:Security xmlns:wsse="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-secext-1.0.xsd">`
    + `<wsse:UsernameToken><wsse:Username>${username}</wsse:Username>`
    + `<wsse:Password Type="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-username-token-profile-1.0#PasswordDigest">${digest}</wsse:Password>`
    + `<wsse:Nonce EncodingType="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-soap-message-security-1.0#Base64Binary">${nonce.toString('base64')}</wsse:Nonce>`
    + `<wsu:Created xmlns:wsu="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-utility-1.0.xsd">${created}</wsu:Created>`
    + `</wsse:UsernameToken></wsse:Security>`;
}

function envelope(security: string, body: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>`
    + `<s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope"><s:Header>${security}</s:Header>`
    + `<s:Body>${body}</s:Body></s:Envelope>`;
}

export function moveEnvelope(target: PtzTarget, pan: number, tilt: number, speed = 0.5): string {
  const security = target.username ? wsseHeader(target.username, target.password ?? '') : '';
  const profile = target.profileToken ?? PROFILE;
  return envelope(security, `<ContinuousMove xmlns="http://www.onvif.org/ver20/ptz/wsdl">`
    + `<ProfileToken>${profile}</ProfileToken>`
    + `<Velocity><PanTilt x="${pan * speed}" y="${tilt * speed}" xmlns="http://www.onvif.org/ver10/schema"/></Velocity>`
    + `</ContinuousMove>`);
}

export function stopEnvelope(target: PtzTarget): string {
  const security = target.username ? wsseHeader(target.username, target.password ?? '') : '';
  const profile = target.profileToken ?? PROFILE;
  return envelope(security, `<Stop xmlns="http://www.onvif.org/ver20/ptz/wsdl">`
    + `<ProfileToken>${profile}</ProfileToken><PanTilt>true</PanTilt><Zoom>false</Zoom></Stop>`);
}

export function presetEnvelope(target: PtzTarget, preset: string): string {
  const security = target.username ? wsseHeader(target.username, target.password ?? '') : '';
  const profile = target.profileToken ?? PROFILE;
  return envelope(security, `<GotoPreset xmlns="http://www.onvif.org/ver20/ptz/wsdl">`
    + `<ProfileToken>${profile}</ProfileToken><PresetToken>${preset}</PresetToken></GotoPreset>`);
}

const VECTORS: Record<Exclude<PtzAction, 'stop' | 'preset'>, [number, number]> = {
  up: [0, 1],
  down: [0, -1],
  left: [-1, 0],
  right: [1, 0],
};

export interface OnvifDevice {
  host: string;
  port?: number;
  /** Device-service path; IP Webcam and most firmwares serve everything here. */
  path?: string;
  username?: string;
  password?: string;
}

function deviceUrl(d: OnvifDevice): string {
  return `http://${d.host}:${d.port ?? 80}${d.path ?? '/onvif/device_service'}`;
}

async function soap(url: string, username: string | undefined, password: string | undefined, action: string, body: string): Promise<string> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 8000);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/soap+xml; charset=utf-8', SOAPAction: action },
      body: envelope(username ? wsseHeader(username, password ?? '') : '', body),
      signal: ctl.signal,
    });
    if (!res.ok) throw new Error(`onvif ${res.status}`);
    return await res.text();
  } finally {
    clearTimeout(t);
  }
}

/** First match of <prefix:Tag>…</> tolerating any namespace prefix. */
function tag(xml: string, tag: string): string | null {
  const m = xml.match(new RegExp(`[\\w-]+:${tag}>([^<]+)<\\/[\\w-]+:${tag}>`));
  return m ? m[1].trim() : null;
}

function allTags(xml: string, tag: string): string[] {
  const out: string[] = [];
  const re = new RegExp(`[\\w-]+:${tag}>([^<]+)<\\/[\\w-]+:${tag}>`, 'g');
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null) out.push(m[1].trim());
  return out;
}

/**
 * Stream-URI discovery (06-api-spec §1.2): GetCapabilities → media XAddr →
 * GetProfiles → GetStreamUri. Lets onboarding fill the RTSP field from just
 * host/port/credentials — e.g. a phone running IP Webcam, whose ONVIF lives
 * at http://<ip>:8080/onvif/device_service. Throws a plain Error when the
 * device does not answer or speaks no ONVIF.
 */
export async function discoverStreamUri(device: OnvifDevice): Promise<{ rtspUrl: string; profileToken: string }> {
  if (!device.host) throw new Error('onvif host required');
  const base = deviceUrl(device);
  const caps = await soap(base, device.username, device.password,
    'http://www.onvif.org/ver10/device/wsdl/GetCapabilities',
    `<GetCapabilities xmlns="http://www.onvif.org/ver10/device/wsdl"><Category>All</Category></GetCapabilities>`);
  // Media XAddr lives inside its own block; fall back to the device URL
  // (lightweight servers like IP Webcam answer every service on one path).
  const mediaBlock = caps.match(/[\w-]+:Media>[\s\S]*?<\/[\w-]+:Media>/)?.[0] ?? '';
  const mediaUrl = tag(mediaBlock, 'XAddr') ?? allTags(caps, 'XAddr')[0] ?? base;
  const profiles = await soap(mediaUrl, device.username, device.password,
    'http://www.onvif.org/ver10/media/wsdl/GetProfiles',
    `<GetProfiles xmlns="http://www.onvif.org/ver10/media/wsdl"/>`);
  const token = profiles.match(/Profiles[^>]*\btoken="([^"]+)"/)?.[1];
  if (!token) throw new Error('onvif device returned no profiles');
  const uriDoc = await soap(mediaUrl, device.username, device.password,
    'http://www.onvif.org/ver10/media/wsdl/GetStreamUri',
    `<GetStreamUri xmlns="http://www.onvif.org/ver10/media/wsdl">`
    + `<StreamSetup><Stream xmlns="http://www.onvif.org/ver10/schema">RTP-Unicast</Stream>`
    + `<Transport xmlns="http://www.onvif.org/ver10/schema"><Protocol>RTSP</Protocol></Transport></StreamSetup>`
    + `<ProfileToken>${token}</ProfileToken></GetStreamUri>`);
  const rtspUrl = tag(uriDoc, 'Uri');
  if (!rtspUrl) throw new Error('onvif device returned no stream uri');
  return { rtspUrl, profileToken: token };
}

export async function ptzRequest(target: PtzTarget, action: PtzAction, preset?: string, speed?: number): Promise<void> {
  const port = target.port ?? 80;
  const url = `http://${target.host}:${port}/onvif/ptz_service`;
  const body =
    action === 'stop' ? stopEnvelope(target)
    : action === 'preset' ? presetEnvelope(target, preset ?? '1')
    : moveEnvelope(target, ...VECTORS[action], speed ?? 0.5);
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 8000);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/soap+xml; charset=utf-8' },
      body,
      signal: ctl.signal,
    });
    if (!res.ok) throw new Error(`onvif ptz ${res.status}`);
  } finally {
    clearTimeout(t);
  }
}
