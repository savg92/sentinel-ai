import { effectiveBitrateKbps, estimateStorageGb } from './cameras.service';

describe('storage math (FR-STORE-01)', () => {
  it('uses the configured bitrate when present', () => {
    expect(effectiveBitrateKbps({ bitrateKbps: 4096 })).toEqual({ kbps: 4096, assumed: false });
  });

  it('guesses 1080p15 at ~0.1 bpp when unconfigured', () => {
    const { kbps, assumed } = effectiveBitrateKbps({});
    expect(assumed).toBe(true);
    expect(kbps).toBeCloseTo(3110.4, 1); // 1920*1080*15*0.1/1000
  });

  it('scales linearly with retention', () => {
    const one = estimateStorageGb(4000, 1);
    expect(one).toBeCloseTo(43.2, 1); // 4000*1000/8*86400/1e9
    expect(estimateStorageGb(4000, 90)).toBeCloseTo(one * 90, 0);
  });
});
