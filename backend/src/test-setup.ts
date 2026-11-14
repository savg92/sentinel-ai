import { copyFileSync, existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * Camera provisioning tests write a camera into FRIGATE_CONFIG_PATH. Inside the
 * backend container that path is the live /config/frigate.yml, so a plain
 * `bun test` could rewrite production config (it left an `mjpgdup_test` camera
 * behind once). Point the tests at a scratch copy instead.
 */
const real = process.env.FRIGATE_CONFIG_PATH;
if (real && existsSync(real)) {
  const dir = mkdtempSync(join(tmpdir(), 'sentinel-test-'));
  const copy = join(dir, 'frigate.yml');
  copyFileSync(real, copy);
  process.env.FRIGATE_CONFIG_PATH = copy;
}
