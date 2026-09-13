import { PluginRegistry } from './plugins.module';

describe('PluginRegistry.loadFromDir (ADR-012)', () => {
  it('returns empty for a missing directory', async () => {
    const registry = new PluginRegistry();
    await expect(registry.loadFromDir('/no/such/dir')).resolves.toEqual([]);
    expect(registry.names()).toEqual([]);
  });

  it('loads valid descriptors from disk, skips the rest without blocking', async () => {
    const { mkdtemp, writeFile, rm } = await import('fs/promises');
    const { tmpdir } = await import('os');
    const { join } = await import('path');
    const dir = await mkdtemp(join(tmpdir(), 'plugins-'));
    try {
      await writeFile(
        join(dir, 'good.plugin.js'),
        'module.exports = { name: "carrier-pigeon", requiredConfig: ["coop"], sender: async () => undefined };',
      );
      await writeFile(join(dir, 'broken.plugin.js'), 'throw new Error("syntax boom");');
      await writeFile(join(dir, 'notes.txt'), 'not a plugin');
      const registry = new PluginRegistry();
      const loaded = await registry.loadFromDir(dir, (p) => import(p));
      expect(loaded).toEqual(['carrier-pigeon']);
      expect(registry.names()).toEqual(['carrier-pigeon']);
      expect(() => registry.validate('carrier-pigeon', {})).toThrow('requires config: coop');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('validates loaded plugin dispatch end to end', async () => {
    const registry = new PluginRegistry();
    const calls: string[] = [];
    registry.register({ name: 'ping', requiredConfig: ['host'], sender: async (config) => { calls.push(String(config.host)); } });
    expect(() => registry.validate('ping', {})).toThrow('ping requires config: host');
    registry.validate('ping', { host: 'h' });
    await registry.get('ping')?.sender({ host: 'h' }, 'text');
    expect(calls).toEqual(['h']);
  });
});
