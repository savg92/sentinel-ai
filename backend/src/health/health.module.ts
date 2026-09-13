import { Controller, Get, Injectable, Module } from '@nestjs/common';
import * as os from 'os';
import { NoSite } from '../tenant/tenant.module';

export type HardwareProfile = 'development' | 'budget' | 'recommended' | 'performance';

@Injectable()
export class HealthService {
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

  status() {
    return {
      cpuPercent: Math.round(os.loadavg()[0] * 10),
      memoryPercent: Math.round((1 - os.freemem() / os.totalmem()) * 100),
      diskPercent: 0, // TODO(M0): read from df/statvfs for the data volume.
      aiStatus: 'ok',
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

@Module({ controllers: [HealthController], providers: [HealthService], exports: [HealthService] })
export class HealthModule {}
