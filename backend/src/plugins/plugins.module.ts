import { BadRequestException, Injectable, Logger, Module, OnModuleInit } from '@nestjs/common';
import { readdir } from 'fs/promises';
import { join } from 'path';
import type { NotifyJob } from '../notifications/notifications.module';

export interface ChannelPlugin {
  name: string;
  requiredConfig: string[];
  optionalConfig?: string[];
  sender: (config: Record<string, unknown>, text: string, job?: NotifyJob) => Promise<void>;
}

export interface PluginFile {
  default?: ChannelPlugin | { register?: (registry: PluginRegistry) => void };
  name?: string;
  requiredConfig?: string[];
  optionalConfig?: string[];
  sender?: ChannelPlugin['sender'];
}

function asPlugin(mod: PluginFile): ChannelPlugin | null {
  const raw = (mod.default ?? mod) as ChannelPlugin | { register?: unknown };
  if (typeof (raw as { register?: unknown }).register === 'function') return null;
  const p = raw as ChannelPlugin;
  if (!p || typeof p.name !== 'string' || !Array.isArray(p.requiredConfig) || typeof p.sender !== 'function') return null;
  return { name: p.name, requiredConfig: p.requiredConfig, optionalConfig: p.optionalConfig ?? [], sender: p.sender };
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
    if (!plugin) throw new BadRequestException(`unknown channel: ${channel}`);
    const missing = plugin.requiredConfig.filter((k) => config[k] === undefined || config[k] === null || config[k] === '');
    if (missing.length > 0) throw new BadRequestException(`${channel} requires config: ${missing.join(', ')}`);
  }

  /**
   * Load operator-installed channel plugins from a directory (`*.plugin.js`).
   * Full-trust model (ADR-012): files land here through reviewed change control
   * like any backend dependency — placement IS enablement. One bad file never
   * blocks the rest; returns the loaded channel names.
   */
  async loadFromDir(dir: string, importer: (path: string) => Promise<PluginFile> = (p) => import(p)): Promise<string[]> {
    const log = new Logger(PluginRegistry.name);
    let entries: string[];
    try {
      entries = await readdir(dir);
    } catch {
      return [];
    }
    const loaded: string[] = [];
    for (const file of entries.filter((f) => f.endsWith('.plugin.js'))) {
      try {
        const plugin = asPlugin(await importer(join(dir, file)));
        if (!plugin) {
          log.warn(`plugin ${file}: no channel descriptor export, skipped`);
          continue;
        }
        this.register(plugin);
        loaded.push(plugin.name);
        log.log(`plugin channel loaded: ${plugin.name} (${file})`);
      } catch (err) {
        log.warn(`plugin ${file} failed to load: ${(err as Error).message}`);
      }
    }
    return loaded;
  }
}

@Injectable()
export class PluginLoader implements OnModuleInit {
  constructor(private readonly registry: PluginRegistry) {}

  async onModuleInit(): Promise<void> {
    const dir = process.env.PLUGINS_DIR ?? 'plugins';
    await this.registry.loadFromDir(dir);
  }
}

@Module({ providers: [PluginRegistry, PluginLoader], exports: [PluginRegistry] })
export class PluginsModule {}
