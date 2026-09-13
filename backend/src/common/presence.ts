/** Process-local Frigate traffic timestamps per camera key, shared between the
 *  ingest writer and the health reader without a module edge (which would
 *  cycle: Health → Ingest → Faces → Realtime → Health). Resets on restart;
 *  presence combines it with registration state, never with this map alone.
 */
const seen = new Map<string, string>();

export function touchPresence(cameraKey: string, at: string = new Date().toISOString()): void {
  seen.set(cameraKey, at);
}

export function presenceSnapshot(): Record<string, string> {
  return Object.fromEntries(seen);
}

export function clearPresence(): void {
  seen.clear();
}
