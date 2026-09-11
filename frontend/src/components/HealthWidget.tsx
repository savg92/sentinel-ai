export function HealthWidget({ health }: { health: Record<string, unknown> | null }) {
  if (!health) return <p>Health: connecting…</p>;
  return <pre>{JSON.stringify(health, null, 2)}</pre>;
}
