import { decryptConfig, encryptConfig } from './config-crypto';

describe('channel config encryption (07-security.md §3)', () => {
  const KEY = 'a'.repeat(64);

  it('round-trips configs through AES-256-GCM', () => {
    process.env.CHANNEL_CONFIG_KEY = KEY;
    try {
      const sealed = encryptConfig({ chatId: '123', nested: { a: 1 } });
      expect((sealed as { enc: string }).enc).toBe('v1');
      expect(decryptConfig(sealed as Record<string, unknown>)).toEqual({ chatId: '123', nested: { a: 1 } });
    } finally {
      delete process.env.CHANNEL_CONFIG_KEY;
    }
  });

  it('passes plaintext through when no key is configured (dev) and reads legacy rows', () => {
    delete process.env.CHANNEL_CONFIG_KEY;
    const plain = { chatId: '123' };
    expect(encryptConfig(plain)).toBe(plain);
    expect(decryptConfig(plain)).toBe(plain);
  });

  it('rejects sealed rows without the key and tampered ciphertext', () => {
    process.env.CHANNEL_CONFIG_KEY = KEY;
    let sealed: Record<string, unknown>;
    try {
      sealed = encryptConfig({ chatId: '123' }) as Record<string, unknown>;
    } finally {
      delete process.env.CHANNEL_CONFIG_KEY;
    }
    expect(() => decryptConfig(sealed)).toThrow('CHANNEL_CONFIG_KEY is missing');
    process.env.CHANNEL_CONFIG_KEY = KEY;
    try {
      expect(() => decryptConfig({ ...sealed, data: `${'A'.repeat(24)}==` })).toThrow();
    } finally {
      delete process.env.CHANNEL_CONFIG_KEY;
    }
  });

  it('rejects malformed keys', () => {
    process.env.CHANNEL_CONFIG_KEY = 'short';
    try {
      expect(() => encryptConfig({})).toThrow('CHANNEL_CONFIG_KEY must be 32 bytes');
    } finally {
      delete process.env.CHANNEL_CONFIG_KEY;
    }
  });
});
