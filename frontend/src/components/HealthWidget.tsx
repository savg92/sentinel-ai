import { useLocale } from './LocaleProvider';

export function HealthWidget({ health }: { health: Record<string, unknown> | null }) {
  const { tr } = useLocale();
  if (!health) return <p>{tr('health.connecting')}</p>;
  return <pre>{JSON.stringify(health, null, 2)}</pre>;
}
