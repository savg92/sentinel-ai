import { moveEnvelope, presetEnvelope, stopEnvelope, wsseHeader } from './onvif-ptz';

describe('onvif-ptz envelopes', () => {
  const target = { host: 'cam.local', username: 'admin', password: 'pw' };

  it('builds WS-Security digest headers', () => {
    const header = wsseHeader('admin', 'pw', '2026-09-12T00:00:00.000Z');
    expect(header).toContain('<wsse:Username>admin</wsse:Username>');
    expect(header).toContain('PasswordDigest');
    expect(header).toContain('2026-09-12T00:00:00.000Z');
  });

  it('builds directional moves with speed scaling', () => {
    const up = moveEnvelope(target, 0, 1);
    expect(up).toContain('<ContinuousMove');
    expect(up).toContain('y="0.5"');
    const left = moveEnvelope({ host: 'cam.local' }, -1, 0, 1);
    expect(left).toContain('x="-1"');
  });

  it('builds stop and preset envelopes', () => {
    expect(stopEnvelope(target)).toContain('<Stop');
    expect(presetEnvelope(target, '3')).toContain('<PresetToken>3</PresetToken>');
  });
});
