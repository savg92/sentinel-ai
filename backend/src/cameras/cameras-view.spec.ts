import { CamerasService } from './cameras.service';

describe('camera view tokens (?t= for the <img> player)', () => {
  it('mints and verifies a roundtrip, bound to camera + site', () => {
    const svc = new CamerasService(null as never);
    const { token, expiresIn } = svc.mintView('cam-1', 'site-a', 'user-1');
    expect(expiresIn).toBe(600);
    expect(svc.verifyView(token, 'cam-1')).toBe('site-a');
  });

  it('rejects tampered, wrong-camera, and malformed tokens', () => {
    const svc = new CamerasService(null as never);
    const { token } = svc.mintView('cam-1', 'site-a', 'user-1');
    const [payload, sig] = token.split('.');
    expect(() => svc.verifyView(`${payload}.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA`, 'cam-1')).toThrow('invalid view token');
    expect(() => svc.verifyView(token, 'cam-2')).toThrow('invalid view token');
    expect(() => svc.verifyView('garbage', 'cam-1')).toThrow('invalid view token');
    expect(sig).toBeTruthy();
  });
});
