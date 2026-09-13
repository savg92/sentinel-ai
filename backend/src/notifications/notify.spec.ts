import { discordPayload, mqttAlertTopic, shouldNotify, slackPayload, twilioAuthHeader, twilioBody, webhookPayload, type NotifyJob } from './notifications.module';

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

describe('M4 provider payload builders', () => {
  const job: NotifyJob = { eventId: 'e1', cameraId: 'porch', objectType: 'person', score: 85, reasons: ['Rule matched: night'] };

  it('builds discord and slack message payloads', () => {
    expect(discordPayload('hi')).toEqual({ content: 'hi' });
    expect(slackPayload('hi')).toEqual({ text: 'hi' });
  });

  it('encodes twilio form bodies and basic auth', () => {
    const body = twilioBody('+1555', '+1666', 'a&b=c');
    expect(body).toContain('To=%2B1555');
    expect(body).toContain('Body=a%26b%3Dc');
    expect(twilioAuthHeader('sid', 'tok')).toBe(`Basic ${Buffer.from('sid:tok').toString('base64')}`);
  });

  it('defaults mqtt topics per site and camera, honoring overrides', () => {
    expect(mqttAlertTopic(job, 'porch', 'site-a')).toBe('sentinel/site-a/alerts/porch');
    expect(mqttAlertTopic(job, 'porch', 'site-a', 'custom/topic')).toBe('custom/topic');
    expect(mqttAlertTopic(undefined, 'unknown', null)).toBe('sentinel/default/alerts/unknown');
  });

  it('shapes webhook payloads with event context', () => {
    expect(webhookPayload(job, 'porch', 'text')).toEqual({
      cameraId: 'porch',
      eventId: 'e1',
      objectType: 'person',
      score: 85,
      reasons: ['Rule matched: night'],
      text: 'text',
    });
    expect(webhookPayload(undefined, 'unknown', 'test').eventId).toBeNull();
  });
});

describe('PluginRegistry (ADR-012 config-time validation)', () => {
  it('rejects unknown channels and incomplete configs', async () => {
    const { PluginRegistry } = await import('../plugins/plugins.module');
    const registry = new PluginRegistry();
    registry.register({ name: 'email', requiredConfig: ['to'], sender: async () => undefined });
    expect(() => registry.validate('sms', {})).toThrow('unknown channel');
    expect(() => registry.validate('email', {})).toThrow('email requires config: to');
    expect(() => registry.validate('email', { to: 'a@b.c' })).not.toThrow();
    expect(registry.names()).toEqual(['email']);
  });
});

describe('per-locale alert bodies (ADR-011)', () => {
  const job = { eventId: 'e', cameraId: 'porch', objectType: 'person', score: 80, reasons: ['r'] };

  it('renders headlines per locale with EN fallback', async () => {
    const { alertText, channelLocale } = await import('./notifications.module');
    expect(alertText('es', job, 'porch')).toContain('puntuación 80');
    expect(alertText('de', job, 'porch')).toContain('Wert 80');
    expect(alertText('en', job, 'porch')).toContain('score 80');
    expect(alertText('fr', job, 'porch')).toContain('score 80');
    expect(alertText(undefined, job, 'porch')).toContain('score 80');
    expect(channelLocale({ locale: 'es' })).toBe('es');
    expect(channelLocale({ locale: 'xx' })).toBe('en');
    expect(channelLocale({})).toBe('en');
  });
});
