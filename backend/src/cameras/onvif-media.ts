import { mediaEndpoint, soap, type OnvifDevice } from './onvif-ptz';

/** Fixed device profiles and encoder settings the ONVIF media service exposes.
 * These are what an operator picks when choosing live/recorded quality: the
 * NVR records whichever stream URL is applied to the camera. */
export interface OnvifProfile {
  token: string;
  name: string | null;
  encoding: string | null;
  width: number | null;
  height: number | null;
  fps: number | null;
  bitrateKbps: number | null;
  quality: number | null;
  encoderToken: string | null;
}

export interface OnvifEncoder {
  token: string;
  name: string | null;
  encoding: string | null;
  width: number | null;
  height: number | null;
  fps: number | null;
  bitrateKbps: number | null;
  quality: number | null;
}

export interface EncoderPatch {
  quality?: number;
  fps?: number;
  bitrateKbps?: number;
  width?: number;
  height?: number;
}

export interface OnvifRange {
  min: number;
  max: number;
}

export interface OnvifResolution {
  width: number;
  height: number;
}

/** What the camera allows for one encoder (GetVideoEncoderConfigurationOptions).
 * Used to drive the settings dropdowns: anything outside these ranges is
 * rejected or silently ignored by the device. */
export interface OnvifEncoderOptions {
  token: string;
  encoding: string | null;
  quality: OnvifRange | null;
  fps: OnvifRange | null;
  bitrateKbps: OnvifRange | null;
  govLength: OnvifRange | null;
  resolutions: OnvifResolution[];
  h264Profiles: string[];
}

const MEDIA = 'http://www.onvif.org/ver10/media/wsdl';
const SCHEMA = 'http://www.onvif.org/ver10/schema';

function blocks(xml: string, name: string): string[] {
  const re = new RegExp(`<(?:[\\w-]+:)?${name}\\b[^>]*>[\\s\\S]*?<\\/(?:[\\w-]+:)?${name}>`, 'g');
  return xml.match(re) ?? [];
}

function tagOf(xml: string, name: string): string | null {
  const m = xml.match(new RegExp(`<(?:[\\w-]+:)?${name}\\b[^>]*>([^<]*)<\\/(?:[\\w-]+:)?${name}>`, 'i'));
  return m ? m[1].trim() : null;
}

function numOf(xml: string, name: string): number | null {
  const raw = tagOf(xml, name);
  if (raw === null) return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

function tokenOf(fragment: string, name: string): string | null {
  const m = fragment.match(new RegExp(`<(?:[\\w-]+:)?${name}\\b[^>]*\\btoken="([^"]+)"`, 'i'));
  return m ? m[1] : null;
}

/** First `token` attribute in a fragment. Different ONVIF servers nest the
 * same type under different element names (spec `VideoEncoderConfiguration`,
 * IP Webcam `Configurations`), so the block's own tag name is not reliable. */
function anyToken(fragment: string): string {
  return fragment.match(/<[\w:-]+\b[^>]*\btoken="([^"]+)"/)?.[1] ?? '';
}

/** Rename a block's root element, keeping its namespace prefix. */
function renameRoot(xml: string, from: string, to: string): string {
  const m = xml.match(new RegExp(`^<([\\w-]+:)?${from}\\b`));
  if (!m) return xml;
  const prefix = m[1] ?? '';
  return xml
    .replace(new RegExp(`^<${prefix}${from}\\b`), `<${prefix}${to}`)
    .replace(new RegExp(`</${prefix}${from}>$`), `</${prefix}${to}>`);
}

function replaceTag(xml: string, name: string, value: number): string {
  const re = new RegExp(`<((?:[\\w-]+:)?)${name}\\b[^>]*>[^<]*<\\/\\1${name}>`);
  return xml.replace(re, (_m, prefix: string) => `<${prefix}${name}>${value}</${prefix}${name}>`);
}

function parseEncoder(xml: string): OnvifEncoder {
  const resolution = blocks(xml, 'Resolution')[0] ?? '';
  const result: OnvifEncoder = {
    token: anyToken(xml),
    name: tagOf(xml, 'Name'),
    encoding: tagOf(xml, 'Encoding'),
    width: numOf(resolution, 'Width'),
    height: numOf(resolution, 'Height'),
    fps: numOf(xml, 'FrameRateLimit'),
    bitrateKbps: numOf(xml, 'BitrateLimit'),
    quality: numOf(xml, 'Quality'),
  };
  return result;
}

async function mediaCall(device: OnvifDevice, action: string, body: string): Promise<string> {
  const url = await mediaEndpoint(device);
  return soap(url, device.username, device.password, `${MEDIA}/${action}`, body);
}

function encoderBlocks(xml: string): string[] {
  const named = blocks(xml, 'VideoEncoderConfiguration');
  // IP Webcam (and some other stacks) name the element `Configurations`
  // even though its type is VideoEncoderConfiguration.
  return named.length > 0 ? named : blocks(xml, 'Configurations');
}

function escapeXml(value: string): string {
  return value.replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c] ?? c));
}

function rangeIn(xml: string, name: string): OnvifRange | null {
  const block = blocks(xml, name)[0];
  if (!block) return null;
  const min = numOf(block, 'Min');
  const max = numOf(block, 'Max');
  return min !== null && max !== null && max >= min ? { min, max } : null;
}

function resolutionList(xml: string): OnvifResolution[] {
  const seen = new Set<string>();
  const out: OnvifResolution[] = [];
  for (const block of blocks(xml, 'ResolutionsAvailable')) {
    const width = numOf(block, 'Width');
    const height = numOf(block, 'Height');
    if (!width || !height) continue;
    const key = `${width}x${height}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ width, height });
  }
  return out.sort((a, b) => b.width * b.height - a.width * a.height);
}

function allValues(xml: string, name: string): string[] {
  const re = new RegExp(`<(?:[\\w-]+:)?${name}\\b[^>]*>([^<]*)<\\/(?:[\\w-]+:)?${name}>`, 'gi');
  return [...xml.matchAll(re)].map((m) => m[1].trim()).filter(Boolean);
}

/** Legal ranges for one encoder. Cameras reject (or silently ignore) values
 * outside these, which is why the settings UI renders dropdowns from them
 * instead of free-form number inputs. */
export async function encoderOptions(device: OnvifDevice, token: string): Promise<OnvifEncoderOptions> {
  const xml = await mediaCall(device, 'GetVideoEncoderConfigurationOptions',
    `<GetVideoEncoderConfigurationOptions xmlns="${MEDIA}">`
    + `<ConfigurationToken>${escapeXml(token)}</ConfigurationToken>`
    + `</GetVideoEncoderConfigurationOptions>`);
  const root = blocks(xml, 'Options')[0] ?? xml;
  const encoding = ['H264', 'H265', 'JPEG', 'MPEG4'].find((name) => blocks(root, name).length > 0) ?? null;
  const scope = encoding ? blocks(root, encoding)[0] : root;
  return {
    token,
    encoding,
    quality: rangeIn(root, 'QualityRange') ?? rangeIn(scope, 'QualityRange'),
    fps: rangeIn(scope, 'FrameRateRange'),
    // Not every firmware advertises bitrate limits; the UI then derives a
    // sensible set from the current bitrate and the resolution/frame rate.
    bitrateKbps: rangeIn(scope, 'BitrateRange') ?? rangeIn(root, 'BitrateRange'),
    govLength: rangeIn(scope, 'GovLengthRange'),
    resolutions: resolutionList(scope),
    h264Profiles: allValues(scope, 'H264ProfilesSupported'),
  };
}

/** Every media profile the camera advertises (main/sub, H264/JPEG, audio).
 * H.264 first: JPEG/MJPEG streams are an order of magnitude larger and are a
 * poor choice for recording, so they belong at the bottom of the list. */
export async function listProfiles(device: OnvifDevice): Promise<OnvifProfile[]> {
  const xml = await mediaCall(device, 'GetProfiles', `<GetProfiles xmlns="${MEDIA}"/>`);
  const rank = (encoding: string | null): number =>
    encoding === 'H264' ? 0 : encoding === 'H265' ? 1 : encoding === 'JPEG' ? 3 : 2;
  return blocks(xml, 'Profiles')
    .map((profile) => {
      const encoder = blocks(profile, 'VideoEncoderConfiguration')[0] ?? '';
      const parsed = parseEncoder(encoder);
      return {
        token: tokenOf(profile, 'Profiles') ?? '',
        name: tagOf(profile, 'Name'),
        encoding: parsed.encoding,
        width: parsed.width,
        height: parsed.height,
        fps: parsed.fps,
        bitrateKbps: parsed.bitrateKbps,
        quality: parsed.quality,
        encoderToken: parsed.token || null,
      };
    })
    .sort((a, b) => rank(a.encoding) - rank(b.encoding));
}

/** Encoder configurations (shared across profiles pointing at the same encoder).
 * Some servers (IP Webcam) repeat the same configuration several times in one
 * response, so dedupe by token. */
export async function listEncoders(device: OnvifDevice): Promise<OnvifEncoder[]> {
  const xml = await mediaCall(device, 'GetVideoEncoderConfigurations', `<GetVideoEncoderConfigurations xmlns="${MEDIA}"/>`);
  const seen = new Set<string>();
  const out: OnvifEncoder[] = [];
  for (const encoder of encoderBlocks(xml).map(parseEncoder)) {
    if (!encoder.token || seen.has(encoder.token)) continue;
    seen.add(encoder.token);
    out.push(encoder);
  }
  return out;
}

export async function streamUri(device: OnvifDevice, profileToken: string): Promise<string> {
  const xml = await mediaCall(device, 'GetStreamUri',
    `<GetStreamUri xmlns="${MEDIA}">`
    + `<StreamSetup><Stream xmlns="${SCHEMA}">RTP-Unicast</Stream>`
    + `<Transport xmlns="${SCHEMA}"><Protocol>RTSP</Protocol></Transport></StreamSetup>`
    + `<ProfileToken>${profileToken}</ProfileToken></GetStreamUri>`);
  const uri = tagOf(xml, 'Uri');
  if (!uri) throw new Error('onvif device returned no stream uri');
  // Cameras frequently omit credentials from GetStreamUri even when the
  // stream requires them; reuse the device credentials when available.
  if (device.username && /^rtsp:\/\//i.test(uri) && !/^rtsp:\/\/[^/@]+@/i.test(uri)) {
    return uri.replace(/^rtsp:\/\//i, `rtsp://${encodeURIComponent(device.username)}:${encodeURIComponent(device.password ?? '')}@`);
  }
  return uri;
}

/** Apply encoder changes (quality / frame rate / bitrate / resolution) and
 * return the encoder list afterwards. Sends the device's own configuration
 * back with only the requested fields replaced, so unsupported fields keep
 * their existing values instead of being reset. */
export async function setEncoder(device: OnvifDevice, token: string, patch: EncoderPatch): Promise<OnvifEncoder[]> {
  const xml = await mediaCall(device, 'GetVideoEncoderConfigurations', `<GetVideoEncoderConfigurations xmlns="${MEDIA}"/>`);
  const original = encoderBlocks(xml).find((b) => anyToken(b) === token);
  if (!original) throw new Error(`onvif encoder "${token}" not found`);

  let cfg = renameRoot(original, 'Configurations', 'VideoEncoderConfiguration');
  if (patch.quality !== undefined) cfg = replaceTag(cfg, 'Quality', Math.max(1, Math.min(100, Math.round(patch.quality))));
  if (patch.fps !== undefined) cfg = replaceTag(cfg, 'FrameRateLimit', Math.max(1, Math.min(120, Math.round(patch.fps))));
  if (patch.bitrateKbps !== undefined) cfg = replaceTag(cfg, 'BitrateLimit', Math.max(1, Math.round(patch.bitrateKbps)));
  if (patch.width && patch.height) {
    const resolution = blocks(cfg, 'Resolution')[0];
    if (resolution) {
      const next = replaceTag(replaceTag(resolution, 'Width', Math.round(patch.width)), 'Height', Math.round(patch.height));
      cfg = cfg.replace(resolution, next);
    }
  }

  // The extracted element uses a namespace prefix declared on the device's
  // envelope, not on itself — bind it before inserting into our envelope.
  cfg = cfg.replace(/^<([\w-]+):VideoEncoderConfiguration\b/, `<$1:VideoEncoderConfiguration xmlns:$1="${SCHEMA}"`);
  cfg = cfg.replace(/^<VideoEncoderConfiguration\b/, `<VideoEncoderConfiguration xmlns="${SCHEMA}"`);

  await mediaCall(device, 'SetVideoEncoderConfiguration',
    `<SetVideoEncoderConfiguration xmlns="${MEDIA}">${cfg}</SetVideoEncoderConfiguration>`);
  return listEncoders(device);
}
