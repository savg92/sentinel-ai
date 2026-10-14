import { discoverStreamUri, moveEnvelope, presetEnvelope, stopEnvelope, wsseHeader } from './onvif-ptz';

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

  it('discovers a stream URI through capabilities → profiles → uri', async () => {
    const calls: string[] = [];
    const caps = `<tds:GetCapabilitiesResponse xmlns:tds="http://www.onvif.org/ver10/device/wsdl" xmlns:tt="http://www.onvif.org/ver10/schema">`
      + `<tds:Capabilities><tt:Device><tt:XAddr>http://cam.local/onvif/device_service</tt:XAddr></tt:Device>`
      + `<tt:Media><tt:XAddr>http://cam.local:8080/onvif/device_service</tt:XAddr></tt:Media></tds:Capabilities></tds:GetCapabilitiesResponse>`;
    const profiles = `<trt:GetProfilesResponse xmlns:trt="http://www.onvif.org/ver10/media/wsdl">`
      + `<trt:Profiles token="prof0"><tt:Name xmlns:tt="http://www.onvif.org/ver10/schema">main</tt:Name></trt:Profiles></trt:GetProfilesResponse>`;
    const uri = `<trt:GetStreamUriResponse xmlns:trt="http://www.onvif.org/ver10/media/wsdl" xmlns:tt="http://www.onvif.org/ver10/schema">`
      + `<trt:MediaUri><tt:Uri>rtsp://cam.local:8554/h264</tt:Uri><tt:InvalidAfterConnect>false</tt:InvalidAfterConnect></trt:MediaUri></trt:GetStreamUriResponse>`;
    const bodies = [caps, profiles, uri];
    (globalThis as unknown as { fetch: unknown }).fetch = async (url: unknown, init: unknown) => {
      calls.push(String(url));
      const text = bodies.shift() ?? '';
      return { ok: true, text: async () => text, body: init };
    };
    try {
      const found = await discoverStreamUri({ host: 'cam.local', username: 'admin', password: 'pw' });
      expect(found).toEqual({ rtspUrl: 'rtsp://cam.local:8554/h264', profileToken: 'prof0' });
      expect(calls[0]).toContain('/onvif/device_service');
      expect(calls[1]).toContain('cam.local:8080');
    } finally {
      delete (globalThis as unknown as { fetch: unknown }).fetch;
    }
  });

  it('fails loudly when the device answers no profiles', async () => {
    (globalThis as unknown as { fetch: unknown }).fetch = async () => ({
      ok: true,
      text: async () => '<tds:GetCapabilitiesResponse><tds:Capabilities/></tds:GetCapabilitiesResponse>',
    });
    try {
      await expect(discoverStreamUri({ host: 'cam.local' })).rejects.toThrow('no profiles');
    } finally {
      delete (globalThis as unknown as { fetch: unknown }).fetch;
    }
  });
});
