'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Maximize, Minimize } from 'lucide-react';
import { useCameras } from '../../lib/queries/cameras';
import { useAreas } from '../../lib/queries/areas';
import type { Camera } from '../../lib/types';
import { CameraFrame } from '../../components/CameraFrame';
import { useLocale } from '../../components/LocaleProvider';
import { Button } from '../../components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/card';

interface WatchPrefs {
  area: string; // 'all' | areaId | 'unassigned'
  cols: 1 | 2 | 3 | 4;
  perPage: number; // 0 = all
  onlyIds: string[] | null; // null = all picked cameras
}

const DEFAULT_PREFS: WatchPrefs = { area: 'all', cols: 3, perPage: 0, onlyIds: null };
const PREFS_KEY = 'sentinel-watch';
const UNASSIGNED = 'unassigned';

function loadPrefs(): WatchPrefs {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return DEFAULT_PREFS;
    const p = JSON.parse(raw) as Partial<WatchPrefs>;
    return {
      area: typeof p.area === 'string' ? p.area : 'all',
      cols: p.cols === 1 || p.cols === 2 || p.cols === 3 || p.cols === 4 ? p.cols : 3,
      perPage: typeof p.perPage === 'number' && p.perPage >= 0 ? p.perPage : 0,
      onlyIds: Array.isArray(p.onlyIds) ? p.onlyIds.filter((x) => typeof x === 'string') : null,
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

function useFullscreen<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [isFs, setIsFs] = useState(false);
  useEffect(() => {
    const onChange = () => setIsFs(document.fullscreenElement === ref.current);
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);
  async function toggle() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await ref.current?.requestFullscreen();
    } catch {
      /* fullscreen unavailable (iframe/permissions) — stays inline */
    }
  }
  async function exit() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
    } catch {
      /* already out */
    }
  }
  return { ref, isFs, toggle, exit };
}

/** Split N landscape tiles across a W×H screen with minimal letterboxing:
 * pick the column count whose grid aspect best matches the screen. */
function smartCols(n: number, w: number, h: number, tileAR = 16 / 9): number {
  if (n <= 1) return 1;
  const screenAR = w / Math.max(1, h);
  let best = 1;
  let bestWaste = Infinity;
  for (let c = 1; c <= n; c++) {
    const waste = Math.abs(screenAR - (c / Math.ceil(n / c)) * tileAR);
    // <= prefers wider grids on ties (e.g. 2-up side-by-side).
    if (waste <= bestWaste) {
      bestWaste = waste;
      best = c;
    }
  }
  return best;
}

function useViewportSize(): { w: number; h: number } {
  const [size, setSize] = useState(() =>
    typeof window === 'undefined' ? { w: 1920, h: 1080 } : { w: window.innerWidth, h: window.innerHeight },
  );
  useEffect(() => {
    const onResize = () => setSize({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  return size;
}

const fsExitBtn =
  'absolute left-1/2 top-2 z-10 -translate-x-1/2 rounded bg-black/55 p-1.5 text-white opacity-70 transition-opacity hover:opacity-100';

/** Tracks which of the given camera ids currently stream, so a section can
 * gate its fullscreen affordance (no live camera = nothing to fullscreen). */
function useLivenessRegistry(ids: string[]) {
  const [alive, setAlive] = useState<Record<string, boolean>>({});
  const report = useCallback((id: string, v: boolean) => {
    setAlive((prev) => (prev[id] === v ? prev : { ...prev, [id]: v }));
  }, []);
  const key = ids.join(',');
  const aliveCount = key.split(',').filter((id) => id && alive[id]).length;
  return { aliveCount, report };
}

function CameraTile({
  camera,
  areaNames,
  fill,
  onAliveChange,
}: {
  camera: Camera;
  areaNames: string[];
  fill?: boolean;
  onAliveChange?: (alive: boolean) => void;
}) {
  const { tr } = useLocale();
  const { ref, isFs, toggle, exit } = useFullscreen<HTMLDivElement>();
  const [alive, setAlive] = useState(false);
  const onAlive = useCallback(
    (v: boolean) => {
      setAlive(v);
      onAliveChange?.(v);
    },
    [onAliveChange],
  );
  const chromeless = isFs || fill;
  // One persistent wrapper: replacing the fullscreened element itself makes
  // the browser exit fullscreen immediately, so only the INSIDE switches.
  return (
    <div ref={ref} className={chromeless ? 'relative h-full min-h-0 w-full bg-black' : undefined}>
      {chromeless ? (
        <>
          <CameraFrame cameraId={camera.id} name={camera.name} areaNames={areaNames} fill onAliveChange={onAlive} />
          {isFs && (
            <button type="button" title={tr('watch.exitFullscreen')} onClick={exit} className={fsExitBtn}>
              <Minimize className="h-4 w-4" />
            </button>
          )}
        </>
      ) : (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-2 py-3">
            <CardTitle className="text-base">
              <a href={`/watch/${camera.id}`} className="text-primary underline-offset-4 hover:underline">
                {camera.name}
              </a>
            </CardTitle>
            {/* No fullscreen affordance while the stream is dead — fullscreening
                an unavailable camera is a dead end. */}
            {alive && (
              <Button variant="ghost" size="sm" title={tr('watch.fullscreen')} onClick={toggle}>
                <Maximize />
              </Button>
            )}
          </CardHeader>
          <CardContent>
            {/* Frame itself is clickable for fullscreen; chips ignore clicks. */}
            <CameraFrame
              cameraId={camera.id}
              name={camera.name}
              areaNames={areaNames}
              onAliveChange={onAlive}
              onToggleFullscreen={alive ? toggle : undefined}
            />
          </CardContent>
        </Card>
      )}
    </div>
  );
}

/** Chromeless video wall: smart-split grid over the given tiles. */
function VideoWall({
  tiles,
  onExit,
  onTileAlive,
}: {
  tiles: Array<{ id: string; name: string; areaNames: string[] }>;
  onExit: () => void;
  onTileAlive?: (id: string, alive: boolean) => void;
}) {
  const { tr } = useLocale();
  const { w, h } = useViewportSize();
  const cols = smartCols(tiles.length, w, h);
  return (
    <div className="relative h-full w-full bg-black">
      <div className="grid h-full min-h-0 auto-rows-fr gap-0.5" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
        {tiles.map((t) => (
          <CameraTile
            key={t.id}
            camera={{ id: t.id, name: t.name } as Camera}
            areaNames={t.areaNames}
            fill
            onAliveChange={(v) => onTileAlive?.(t.id, v)}
          />
        ))}
      </div>
      <button type="button" title={tr('watch.exitFullscreen')} onClick={onExit} className={fsExitBtn}>
        <Minimize className="h-4 w-4" />
      </button>
    </div>
  );
}

function AreaSection({ name, count, cols, showHeader, tiles, namesFor, onReport }: { name: string; count: number; cols: string; showHeader: boolean; tiles: Camera[]; namesFor: (id: string) => string[]; onReport?: (id: string, alive: boolean) => void }) {
  const { tr } = useLocale();
  const { ref, isFs, toggle, exit } = useFullscreen<HTMLElement>();
  const { aliveCount, report } = useLivenessRegistry(tiles.map((c) => c.id));
  const tileAlive = useCallback(
    (id: string) => (v: boolean) => {
      report(id, v);
      onReport?.(id, v);
    },
    [report, onReport],
  );
  // Don't strand the viewer: once every camera in the section dies, leave
  // fullscreen instead of staring at a black wall.
  const wasAlive = useRef(false);
  if (aliveCount > 0) wasAlive.current = true;
  useEffect(() => {
    if (isFs && wasAlive.current && aliveCount === 0) void exit();
  }, [isFs, aliveCount, exit]);

  if (isFs) {
    return (
      <section ref={ref} className="h-full w-full bg-black">
        <VideoWall tiles={tiles.map((c) => ({ id: c.id, name: c.name, areaNames: namesFor(c.id) }))} onExit={exit} onTileAlive={report} />
      </section>
    );
  }
  return (
    <section ref={ref} className="space-y-3">
      {showHeader && (
        <h2 className="flex items-center gap-2 text-lg font-semibold">
          {name} <span className="text-sm font-normal text-muted-foreground">({count})</span>
          {/* No live camera in the area = nothing to fullscreen. */}
          {aliveCount > 0 && (
            <Button variant="ghost" size="sm" title={tr('watch.fullscreenArea')} onClick={toggle}>
              <Maximize />
            </Button>
          )}
        </h2>
      )}
      <div className={`grid gap-4 ${cols}`}>
        {tiles.map((c) => (
          <CameraTile key={c.id} camera={c} areaNames={namesFor(c.id)} onAliveChange={tileAlive(c.id)} />
        ))}
      </div>
    </section>
  );
}

export default function WatchPage() {
  const { data: cameras = [] } = useCameras();
  const { data: areas = [] } = useAreas();
  const { tr } = useLocale();
  const [prefs, setPrefs] = useState<WatchPrefs>(DEFAULT_PREFS);
  const [page, setPage] = useState(0);

  useEffect(() => {
    setPrefs(loadPrefs());
  }, []);

  function save(next: WatchPrefs) {
    setPrefs(next);
    setPage(0);
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(next));
    } catch {
      /* private mode */
    }
  }

  const areaName = useMemo(() => {
    const m = new Map(areas.map((a) => [a.id, a.name]));
    return (areaId: string) => m.get(areaId) ?? tr('areas.unassigned');
  }, [areas, tr]);

  // Display entries: one (camera, group) pair per membership, so a shared
  // camera appears under each of its areas. Pooled by the area filter, then
  // narrowed by the camera picker, then paginated.
  const pairs = useMemo(() => {
    const out: Array<{ cam: Camera; group: string }> = [];
    for (const c of cameras) {
      const ids = (c.areaIds ?? []).filter((id) => areas.some((a) => a.id === id));
      if (prefs.area === UNASSIGNED) {
        if ((c.areaIds ?? []).length === 0) out.push({ cam: c, group: UNASSIGNED });
      } else if (prefs.area !== 'all') {
        if ((c.areaIds ?? []).includes(prefs.area)) out.push({ cam: c, group: prefs.area });
      } else if (ids.length === 0) {
        out.push({ cam: c, group: UNASSIGNED });
      } else {
        for (const id of ids) out.push({ cam: c, group: id });
      }
    }
    const picked = prefs.onlyIds;
    return picked ? out.filter((p) => picked.includes(p.cam.id)) : out;
  }, [cameras, areas, prefs.area, prefs.onlyIds]);

  const pageCount = prefs.perPage > 0 ? Math.max(1, Math.ceil(pairs.length / prefs.perPage)) : 1;
  const safePage = Math.min(page, pageCount - 1);
  const paged = prefs.perPage > 0 ? pairs.slice(safePage * prefs.perPage, safePage * prefs.perPage + prefs.perPage) : pairs;

  const groups = useMemo(() => {
    const order = new Map<string, Camera[]>();
    for (const p of paged) {
      const list = order.get(p.group) ?? [];
      if (!list.some((c) => c.id === p.cam.id)) list.push(p.cam);
      order.set(p.group, list);
    }
    return [...order.entries()].map(([key, cams]) => ({
      key,
      name: key === UNASSIGNED ? tr('areas.unassigned') : areaName(key),
      cams,
    }));
  }, [paged, areaName, tr]);

  const namesByCamera = useMemo(() => {
    const m = new Map<string, string[]>();
    const areaById = new Map(areas.map((a) => [a.id, a.name]));
    for (const c of cameras) {
      const names = (c.areaIds ?? []).map((id) => areaById.get(id)).filter((n): n is string => !!n);
      if (names.length > 0) m.set(c.id, names);
    }
    return m;
  }, [cameras, areas]);

  const gridCols = { 1: 'md:grid-cols-1', 2: 'md:grid-cols-2', 3: 'md:grid-cols-2 xl:grid-cols-3', 4: 'md:grid-cols-2 xl:grid-cols-4' }[prefs.cols];
  const hasUnassigned = cameras.some((c) => (c.areaIds ?? []).length === 0);

  const pool = prefs.area === UNASSIGNED ? cameras.filter((c) => (c.areaIds ?? []).length === 0)
    : prefs.area !== 'all' ? cameras.filter((c) => (c.areaIds ?? []).includes(prefs.area))
    : cameras;

  function togglePick(id: string) {
    const cur = prefs.onlyIds ?? pool.map((c) => c.id);
    const next = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id];
    save({ ...prefs, onlyIds: next.length === pool.length ? null : next });
  }

  // Fullscreen the current selection as one flat video wall (what is picked
  // on this page is what fills the screen).
  const wall = useFullscreen<HTMLDivElement>();
  const [pickOpen, setPickOpen] = useState(false);
  const pickedCount = prefs.onlyIds ? pool.filter((c) => prefs.onlyIds?.includes(c.id)).length : pool.length;
  // Page-level liveness across every shown camera, fed up from the sections.
  const { aliveCount: pageAlive, report: reportPage } = useLivenessRegistry(cameras.map((c) => c.id));
  const viewWasAlive = useRef(false);
  if (pageAlive > 0) viewWasAlive.current = true;
  useEffect(() => {
    if (wall.isFs && viewWasAlive.current && pageAlive === 0) void wall.exit();
  }, [wall.isFs, pageAlive, wall.exit]);
  const flatTiles = useMemo(() => {
    const seen = new Set<string>();
    const out: Array<{ id: string; name: string; areaNames: string[] }> = [];
    for (const p of paged) {
      if (seen.has(p.cam.id)) continue;
      seen.add(p.cam.id);
      out.push({ id: p.cam.id, name: p.cam.name, areaNames: namesByCamera.get(p.cam.id) ?? [] });
    }
    return out;
  }, [paged, namesByCamera]);

  // One persistent wrapper div: replacing the fullscreened element itself
  // makes the browser exit fullscreen, so only the INSIDE switches.
  // One persistent wrapper div: replacing the fullscreened element itself
  // makes the browser exit fullscreen, so only the INSIDE switches.
  return (
    <div ref={wall.ref} className={wall.isFs ? 'h-full w-full bg-black' : 'space-y-4'}>
      {wall.isFs ? (
        <VideoWall tiles={flatTiles} onExit={wall.exit} onTileAlive={reportPage} />
      ) : (
        <div className="space-y-4">
          <h1 className="text-2xl font-bold tracking-tight">{tr('watch.grid')}</h1>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant={prefs.area === 'all' ? 'default' : 'outline'} size="sm" onClick={() => save({ ...prefs, area: 'all', onlyIds: null })}>
              {tr('watch.allAreas')}
            </Button>
            {areas.map((a) => (
              <Button key={a.id} variant={prefs.area === a.id ? 'default' : 'outline'} size="sm" onClick={() => save({ ...prefs, area: a.id, onlyIds: null })}>
                {a.name}
              </Button>
            ))}
            {hasUnassigned && (
              <Button variant={prefs.area === UNASSIGNED ? 'default' : 'outline'} size="sm" onClick={() => save({ ...prefs, area: UNASSIGNED, onlyIds: null })}>
                {tr('areas.unassigned')}
              </Button>
            )}
          </div>
          {pool.length > 0 && (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <Button variant={pickOpen ? 'secondary' : 'outline'} size="sm" onClick={() => setPickOpen((v) => !v)}>
                  {tr('watch.pickCameras')} ({pickedCount}/{pool.length})
                </Button>
                {pairs.length > 0 && pageAlive > 0 && (
                  <Button variant="secondary" size="sm" onClick={wall.toggle}>
                    <Maximize className="h-4 w-4" /> {tr('watch.fullscreenView')}
                  </Button>
                )}
              </div>
              {pickOpen && (
                <div className="space-y-1 rounded-md border border-border p-3">
                  {pool.map((c) => {
                    const on = !prefs.onlyIds || prefs.onlyIds.includes(c.id);
                    return (
                      <label key={c.id} className="flex cursor-pointer items-center gap-2 text-sm">
                        <input type="checkbox" checked={on} onChange={() => togglePick(c.id)} />
                        {c.name}
                      </label>
                    );
                  })}
                  <div className="flex gap-2 pt-1">
                    <Button variant="ghost" size="sm" onClick={() => save({ ...prefs, onlyIds: null })}>
                      {tr('watch.all')}
                    </Button>
                  </div>
                </div>
              )}
            </div>
          )}
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <label className="flex items-center gap-2">
              {tr('watch.columns')}
              <select
                value={prefs.cols}
                onChange={(e) => save({ ...prefs, cols: Number(e.target.value) as WatchPrefs['cols'] })}
                className="flex h-8 rounded-md border border-border bg-transparent px-2 text-sm"
              >
                {[1, 2, 3, 4].map((n) => (
                  <option key={n} value={n}>{n}</option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-2">
              {tr('watch.visible')}
              <select
                value={prefs.perPage}
                onChange={(e) => save({ ...prefs, perPage: Number(e.target.value) })}
                className="flex h-8 rounded-md border border-border bg-transparent px-2 text-sm"
              >
                {[0, 1, 2, 4, 6, 9].map((n) => (
                  <option key={n} value={n}>{n === 0 ? tr('watch.all') : n}</option>
                ))}
              </select>
            </label>
            {pageCount > 1 && (
              <span className="flex items-center gap-2">
                <Button variant="outline" size="sm" disabled={safePage === 0} onClick={() => setPage(safePage - 1)}>‹</Button>
                <span className="text-muted-foreground">{safePage + 1} / {pageCount}</span>
                <Button variant="outline" size="sm" disabled={safePage >= pageCount - 1} onClick={() => setPage(safePage + 1)}>›</Button>
              </span>
            )}
          </div>
          {pairs.length === 0 ? (
            <p className="text-sm text-muted-foreground">{tr('watch.empty')}</p>
          ) : (
            groups.map((g) => (
              <AreaSection key={g.key} name={g.name} count={g.cams.length} cols={gridCols} showHeader={prefs.area === 'all'} tiles={g.cams} namesFor={(id) => namesByCamera.get(id) ?? []} onReport={reportPage} />
            ))
          )}
        </div>
      )}
    </div>
  );
}
