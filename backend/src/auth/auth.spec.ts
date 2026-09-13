import { base32Decode, base32Encode, verifyTotp } from './auth.service';

describe('TOTP (RFC 6238, SHA1)', () => {
  it('accepts the RFC 4226 counter-1 vector (t=59s → 287082)', () => {
    const secret = base32Encode(Buffer.from('12345678901234567890', 'ascii'));
    expect(verifyTotp(secret, '287082', 59_000)).toBe(true);
  });

  it('rejects wrong codes and garbage secrets', () => {
    const secret = base32Encode(Buffer.from('12345678901234567890', 'ascii'));
    expect(verifyTotp(secret, '000000', 59_000)).toBe(false);
    expect(verifyTotp('!!!not-base32!!!', '287082', 59_000)).toBe(false);
  });

  it('round-trips base32', () => {
    const raw = Buffer.from('hello-mfa-world-1234', 'ascii');
    expect(base32Decode(base32Encode(raw))).toEqual(raw);
  });

  it('tolerates ±1 step clock skew', () => {
    const secret = base32Encode(Buffer.from('12345678901234567890', 'ascii'));
    expect(verifyTotp(secret, '287082', 89_000)).toBe(true);
    expect(verifyTotp(secret, '287082', 29_000)).toBe(true);
    expect(verifyTotp(secret, '287082', 120_000)).toBe(false);
  });
});
