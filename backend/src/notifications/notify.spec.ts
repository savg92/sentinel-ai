import { shouldNotify } from './notifications.module';

describe('shouldNotify (FR-NFS-03 rate limiting)', () => {
  const NOW = 1_000_000;

  it('notifies when nothing was sent before', () => {
    expect(shouldNotify(null, 0, 50, NOW)).toBe(true);
  });

  it('suppresses repeats within 60s', () => {
    expect(shouldNotify(NOW - 30_000, 80, 82, NOW)).toBe(false);
  });

  it('re-notifies after the 60s window', () => {
    expect(shouldNotify(NOW - 61_000, 80, 80, NOW)).toBe(true);
  });

  it('breaks through on a significant score jump (+10)', () => {
    expect(shouldNotify(NOW - 10_000, 60, 70, NOW)).toBe(true);
    expect(shouldNotify(NOW - 10_000, 60, 69, NOW)).toBe(false);
  });
});
