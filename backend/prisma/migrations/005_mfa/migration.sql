-- M4 MFA: per-user TOTP enrollment (07-security.md §2.6).
-- Secrets are random base32; verification is constant-time compare.
ALTER TABLE users ADD COLUMN IF NOT EXISTS mfa_secret VARCHAR(64);
ALTER TABLE users ADD COLUMN IF NOT EXISTS mfa_enabled BOOLEAN NOT NULL DEFAULT FALSE;
