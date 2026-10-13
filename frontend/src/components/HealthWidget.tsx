import { useLocale } from './LocaleProvider';

export function HealthWidget({ health }: { health: Record<string, unknown> | null }) {
  const { tr } = useLocale();
  if (!health) return <p className="text-sm text-muted-foreground">{tr('health.connecting')}</p>;
  const stats: Array<[string, string]> = [
    ['CPU', typeof health.cpuPercent === 'number' ? `${health.cpuPercent}%` : String(health.cpuPercent ?? '—')],
    ['RAM', typeof health.memoryPercent === 'number' ? `${health.memoryPercent}%` : String(health.memoryPercent ?? '—')],
    ['Disk', typeof health.diskPercent === 'number' ? `${health.diskPercent}%` : String(health.diskPercent ?? '—')],
    ['AI', String(health.aiStatus ?? '—')],
  ];
  return (
    <dl className="grid grid-cols-2 gap-3">
      {stats.map(([k, v]) => (
        <div key={k}>
          <dt className="text-xs text-muted-foreground">{k}</dt>
          <dd className="text-2xl font-bold">{v}</dd>
        </div>
      ))}
    </dl>
  );
}
