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
