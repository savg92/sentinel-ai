import { rewritePlaylist } from './cameras.controller';

const ORIGIN = 'http://127.0.0.1:13000';
const API = `${ORIGIN}/api/v1/cameras/cam1/vod/a52/start/100/end/200/master.m3u8`;
const TOKEN = 'tok+en/=';

describe('HLS playlist rewriting (FR-API-04 playback proxy)', () => {
  it('makes relative segment URIs absolute and keeps the view token', () => {
    const out = rewritePlaylist('#EXTM3U\n#EXTINF:4.0,\nseg-1.m4s\n', API, ORIGIN, TOKEN);
    const lines = out.split('\n');
    expect(lines[2]).toBe(
      `${ORIGIN}/api/v1/cameras/cam1/vod/a52/start/100/end/200/seg-1.m4s?t=${encodeURIComponent(TOKEN)}`,
    );
    expect(lines[0]).toBe('#EXTM3U');
    expect(lines[1]).toBe('#EXTINF:4.0,');
  });

  it('rewrites nested playlists and EXT-X-MAP init segments', () => {
    const out = rewritePlaylist(
      '#EXTM3U\n#EXT-X-MAP:URI="init.mp4"\n#EXT-X-STREAM-INF:BANDWIDTH=800000\nindex.m3u8\n',
      API,
      ORIGIN,
      TOKEN,
    );
    expect(out).toContain(`URI="${ORIGIN}/api/v1/cameras/cam1/vod/a52/start/100/end/200/init.mp4?t=${encodeURIComponent(TOKEN)}"`);
    expect(out).toContain(`${ORIGIN}/api/v1/cameras/cam1/vod/a52/start/100/end/200/index.m3u8?t=${encodeURIComponent(TOKEN)}`);
  });

  it('preserves an existing child query string and appends the token with &', () => {
    const out = rewritePlaylist('seg.m4s?st=1\n', API, ORIGIN, 'abc');
    expect(out.trim()).toBe(`${ORIGIN}/api/v1/cameras/cam1/vod/a52/start/100/end/200/seg.m4s?st=1&t=abc`);
  });
});
