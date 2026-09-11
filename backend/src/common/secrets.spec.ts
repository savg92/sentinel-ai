import { redactRtsp, readSecret } from './secrets';

describe('redactRtsp (07-security.md §3)', () => {
  it('masks user:password', () => {
    expect(redactRtsp('rtsp://admin:s3cret@192.168.1.10:554/stream')).toBe('rtsp://***:***@192.168.1.10:554/stream');
  });

  it('masks user-only credentials', () => {
    expect(redactRtsp('rtsp://admin@host/cam')).toBe('rtsp://***:***@host/cam');
  });

  it('leaves credential-less URLs untouched', () => {
    expect(redactRtsp('rtsp://192.168.1.10:554/stream')).toBe('rtsp://192.168.1.10:554/stream');
  });
});

describe('readSecret', () => {
  it('prefers env over fallback', () => {
    process.env.SENTINEL_TEST_SECRET = 'v';
    expect(readSecret('SENTINEL_TEST_SECRET', 'fb')).toBe('v');
    delete process.env.SENTINEL_TEST_SECRET;
  });

  it('uses fallback when unset', () => {
    expect(readSecret('SENTINEL_TEST_SECRET_MISSING_XYZ', 'fb')).toBe('fb');
  });
});
