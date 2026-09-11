import * as fs from 'fs';

export function readSecret(name: string, fallback = ''): string {
  const file = process.env[`${name}_FILE`];
  if (file && fs.existsSync(file)) return fs.readFileSync(file, 'utf8').trim();
  return process.env[name] ?? fallback;
}

/** Redact user:password in RTSP/ONVIF URLs (07-security.md §3). */
export function redactRtsp(url: string): string {
  return url.replace(/:\/\/([^:/?#]+)(:[^@/?#]*)?@/g, '://***:***@');
}
