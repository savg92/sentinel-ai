import { Injectable, Module } from '@nestjs/common';
import type { NotifyJob } from '../notifications/notifications.module';

export interface ChannelPlugin {
  name: string;
  requiredConfig: string[];
  optionalConfig?: string[];
  sender: (config: Record<string, unknown>, text: string, job?: NotifyJob) => Promise<void>;
}

@Injectable()
export class PluginRegistry {
  private readonly plugins = new Map<string, ChannelPlugin>();

  register(plugin: ChannelPlugin): void {
    this.plugins.set(plugin.name, plugin);
  }

  get(channel: string): ChannelPlugin | undefined {
    return this.plugins.get(channel);
  }

  names(): string[] {
    return [...this.plugins.keys()];
  }

  list(): Array<{ name: string; requiredConfig: string[]; optionalConfig: string[] }> {
    return [...this.plugins.values()].map((p) => ({ name: p.name, requiredConfig: p.requiredConfig, optionalConfig: p.optionalConfig ?? [] }));
  }

  /** Config-time validation: unknown channels and missing keys fail here, never at send time. */
  validate(channel: string, config: Record<string, unknown>): void {
    const plugin = this.plugins.get(channel);
    if (!plugin) throw new Error(`unknown channel: ${channel}`);
    const missing = plugin.requiredConfig.filter((k) => config[k] === undefined || config[k] === null || config[k] === '');
    if (missing.length > 0) throw new Error(`${channel} requires config: ${missing.join(', ')}`);
  }
}

@Module({ providers: [PluginRegistry], exports: [PluginRegistry] })
export class PluginsModule {}
