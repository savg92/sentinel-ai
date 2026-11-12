import { parse as parseYaml } from 'yaml';
import {
  frigateInputArgs,
  removeManagedCamera,
  renderFrigateCamera,
  upsertManagedCamera,
  validStreamUrl,
} from './cameras.service';

const FILE = `mqtt:
  enabled: true
cameras:
  # --- sentinel-managed-begin ---
  # --- sentinel-managed-end ---
  hand_cam:
    ffmpeg:
      inputs:
        - path: http://x/video
          roles: [detect, record]
`;

describe('UI provisioning helpers', () => {
  it('accepts only fetchable schemes without shell metacharacters', () => {
    expect(validStreamUrl('http://admin:pw@192.168.1.43:8080/video')).toBe(true);
    expect(validStreamUrl('https://cam.local:7443/stream')).toBe(true);
    expect(validStreamUrl('rtsp://admin:pw@192.168.1.43:8080/h264_ulaw.sdp')).toBe(true);
    expect(validStreamUrl('rtsp://user:p@ss@host/x')).toBe(true);
    expect(validStreamUrl('ftp://host/x')).toBe(false);
    expect(validStreamUrl('http://host/x y')).toBe(false);
    expect(validStreamUrl('http://host/x";rm')).toBe(false);
    expect(validStreamUrl('http://host/x`id`')).toBe(false);
    expect(validStreamUrl('http://host/x$(id)')).toBe(false);
    expect(validStreamUrl('not a url')).toBe(false);
    expect(validStreamUrl('')).toBe(false);
  });

  it('picks MJPEG vs RTSP input args by scheme', () => {
    expect(frigateInputArgs('http://h/v')).not.toContain('-rtsp_transport');
    expect(frigateInputArgs('https://h/v')).not.toContain('-rtsp_transport');
    expect(frigateInputArgs('rtsp://h/x')).toContain('-rtsp_transport tcp');
    expect(frigateInputArgs('rtsp://h/x')).toContain('-timeout 60000000');
  });

  it('renders a parseable camera block with sane dimension defaults', () => {
    const text = renderFrigateCamera('probe_cam', 'http://h/video', null, null);
    const doc = parseYaml(`cameras:\n${text.split('\n').map((l) => `  ${l}`).join('\n')}`) as Record<string, unknown>;
    expect(Object.keys(doc.cameras as object)).toEqual(['probe_cam']);
    const cam = (doc.cameras as Record<string, Record<string, Record<string, unknown>>>)['probe_cam'];
    expect(cam.detect).toMatchObject({ width: 1280, height: 720 });
    expect(cam.ffmpeg.inputs).toEqual([{ path: 'http://h/video', roles: ['detect', 'record'] }]);
    // Recording is opt-in in Frigate 0.12+: without this block playback and
    // clip export have nothing to serve.
    expect(cam.record).toMatchObject({ enabled: true, continuous: { days: 90 } });
  });

  it('carries the camera retention window into the record block', () => {
    const doc = parseYaml(`cameras:\n${renderFrigateCamera('cam', 'rtsp://h/x', 640, 480, 30).split('\n').map((l) => `  ${l}`).join('\n')}`) as {
      cameras: Record<string, { record: { enabled: boolean; continuous: { days: number } } }>;
    };
    expect(doc.cameras.cam.record).toMatchObject({ enabled: true, continuous: { days: 30 } });
  });

  it('inserts indented under cameras:, replaces idempotently, and never touches hand blocks', () => {
    const block = renderFrigateCamera('new_cam', 'rtsp://h/x', 640, 480);
    const once = upsertManagedCamera(FILE, 'new_cam', block);
    const doc = parseYaml(once) as { cameras: Record<string, unknown> };
    expect(Object.keys(doc.cameras)).toEqual(expect.arrayContaining(['new_cam', 'hand_cam']));
    expect(once).toContain('\n  new_cam:\n');
    expect(once).toContain('hand_cam:');
    // Replacing with a different URL swaps the block instead of duplicating.
    const twice = upsertManagedCamera(once, 'new_cam', renderFrigateCamera('new_cam', 'rtsp://h/y', 640, 480));
    expect(twice.match(/^  new_cam:$/gm)).toHaveLength(1);
    expect(twice).toContain('rtsp://h/y');
    expect(twice).not.toContain('rtsp://h/x');
    const doc2 = parseYaml(twice) as { cameras: Record<string, unknown> };
    expect(Object.keys(doc2.cameras)).toEqual(expect.arrayContaining(['new_cam', 'hand_cam']));
  });

  it('repairs pre-fix column-0 blocks in place', () => {
    const legacy = upsertManagedCamera(FILE, 'old_cam', 'old_cam:\n  ffmpeg: {}\n');
    const fixed = upsertManagedCamera(
      legacy.replace('\n  old_cam:\n', '\nold_cam:\n'),
      'old_cam',
      renderFrigateCamera('old_cam', 'http://h/v', null, null),
    );
    expect(fixed.match(/old_cam:$/gm)).toHaveLength(1);
    expect(fixed).toContain('\n  old_cam:\n');
    parseYaml(fixed);
  });

  it('removes only the managed block', () => {
    const withCam = upsertManagedCamera(FILE, 'tmp_cam', renderFrigateCamera('tmp_cam', 'http://h/v', null, null));
    const removed = removeManagedCamera(withCam, 'tmp_cam');
    expect(removed).not.toContain('tmp_cam');
    expect(removed).toContain('hand_cam:');
    expect(removed).toContain('sentinel-managed-begin');
    parseYaml(removed);
  });

  it('refuses files without a managed section', () => {
    expect(() => upsertManagedCamera('cameras:\n', 'x', 'x:\n')).toThrow('no managed section');
    expect(() => removeManagedCamera('cameras:\n', 'x')).toThrow('no managed section');
  });
});
