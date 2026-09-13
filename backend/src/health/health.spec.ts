import { parseDfUsePercent } from './health.module';

describe('parseDfUsePercent', () => {
  it('reads the Use% column of POSIX df output', () => {
    expect(parseDfUsePercent('Filesystem 1024-blocks Used Available Capacity Mounted on\n/dev/sda1 100 73 27 73% /data')).toBe(73);
  });

  it('returns 0 for garbage', () => {
    expect(parseDfUsePercent('')).toBe(0);
    expect(parseDfUsePercent('header only')).toBe(0);
    expect(parseDfUsePercent('a b c d e f\nx y z w na mnt')).toBe(0);
  });
});
