import { Controller, Get, Inject, Injectable, Logger, Module, Optional } from '@nestjs/common';
import { execFile } from 'child_process';
import * as os from 'os';
import { PRISMA } from '../db/db.module';
import type { Prisma } from '../db/db.module';
import { DbModule } from '../db/db.module';
import { presenceSnapshot } from '../common/presence';
import { NoSite } from '../tenant/tenant.module';

export type HardwareProfile = 'development' | 'budget' | 'recommended' | 'performance';

/** Parse `df -kP <path>` POSIX output into a use percent (0-100). */
export function parseDfUsePercent(stdout: string): number {
  const lines = stdout.trim().split('\n');
  if (lines.length < 2) return 0;
  const parts = lines[1].split(/\s+/);
  const pct = Number((parts[4] ?? '').replace('%', ''));
  return Number.isFinite(pct) ? Math.min(100, Math.max(0, pct)) : 0;
}

function dfUsePercent(path: string): Promise<number> {
  return new Promise((resolve) => {
    execFile('df', ['-kP', path], { timeout: 5000 }, (err, stdout) => {
      if (err) resolve(0);
      else resolve(parseDfUsePercent(stdout));
    });
  });
}

@Injectable()
export class HealthService {
  private readonly log = new Logger(HealthService.name);

  constructor(@Optional() @Inject(PRISMA) private readonly prisma: Prisma) {}

  /** Per-camera presence (06-api-spec §1.1): online means Frigate traffic
   *  within the window; streamConfigured means onboarding supplied a URL. */
  async cameras(): Promise<Array<{ id: string; name: string; online: boolean; lastSeen: string | null; streamConfigured: boolean }>> {
    const seen = presenceSnapshot();
    const windowMs = Number(process.env.PRESENCE_WINDOW_MS ?? 300_000);
    const now = Date.now();
    const match = (c: { frigateId: string }) => {
      for (const [key, at] of Object.entries(seen)) {
        if (key === c.frigateId || key.endsWith(`/${c.frigateId}`)) return at;
      }
      return null;
    };
    if (this.prisma) {
      const rows = await this.prisma.camera.findMany();
      return rows.map((c) => {
        const at = match(c);
        return { id: c.id, name: c.name, online: at !== null && now - new Date(at).getTime() < windowMs, lastSeen: at, streamConfigured: !!c.rtspUrl };
      });
    }
    return [];
  }
  profile(): { profile: HardwareProfile; features: Record<string, boolean> } {
    const pinned = (process.env.HARDWARE_PROFILE ?? 'auto').toLowerCase();
    // FR-HOS-03: auto-detect at startup; pin via HARDWARE_PROFILE for troubleshooting.
    const profile = (pinned === 'auto' ? this.detect() : pinned) as HardwareProfile;
    return {
      profile,
      features: {
        ruleEngine: profile !== 'development' && profile !== 'budget' ? true : profile === 'development',
        behaviorAnalytics: profile === 'recommended' || profile === 'performance',
        faceRecognition: profile === 'recommended' || profile === 'performance' || profile === 'development',
        notifications: profile !== 'development' || true,
      },
    };
  }

  private detect(): HardwareProfile {
    const memGb = os.totalmem() / 1024 ** 3;
    const cpus = os.cpus().length;
    if (cpus >= 8 || memGb >= 16) return 'performance';
    if (cpus >= 4 || memGb >= 8) return 'recommended';
    if (cpus >= 2) return 'budget';
    return 'development';
  }

  async status() {
    return {
      cpuPercent: Math.round(os.loadavg()[0] * 10),
      memoryPercent: Math.round((1 - os.freemem() / os.totalmem()) * 100),
      diskPercent: await dfUsePercent(process.env.SNAPSHOT_DIR ?? '/data/snapshots').catch(() => 0),
      aiStatus: 'ok',
      cameras: await this.cameras().catch(() => []),
      ...this.profile(),
    };
  }
}

@Controller('system')
export class HealthController {
  constructor(private readonly health: HealthService) {}

  @Get('health') @NoSite() healthCheck() { return this.health.status(); }
  @Get('hardware-profile') @NoSite() hardwareProfile() { return this.health.profile(); }
}

@Module({ imports: [DbModule], controllers: [HealthController], providers: [HealthService], exports: [HealthService] })
export class HealthModule {}
