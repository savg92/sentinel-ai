'use client';
import { useState } from 'react';
import { Pencil, Plus, Trash2, X } from 'lucide-react';
import { useCameras } from '../../lib/queries/cameras';
import { useAddAreaCamera, useAreas, useCreateArea, useDeleteArea, useRemoveAreaCamera, useUpdateArea, type Area } from '../../lib/queries/areas';
import type { Camera } from '../../lib/types';
import { useLocale } from '../../components/LocaleProvider';
import { Button } from '../../components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/card';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '../../components/ui/dialog';
import { Input } from '../../components/ui/input';
import { Label } from '../../components/ui/label';

// Areas are property-level groupings (e.g. Front yard, Garage): cameras can
// belong to several areas at once and the Watch page groups the live view by
// them. Distinct from detection zones (per-camera polygons with threat
// multipliers), which live on the camera detail page and feed rules/analytics.
function MemberCheckboxes({ cameras, checked, onToggle }: { cameras: Camera[]; checked: string[]; onToggle: (id: string) => void }) {
  const { tr } = useLocale();
  if (cameras.length === 0) return <p className="text-sm text-muted-foreground">{tr('areas.noCameras')}</p>;
  return (
    <div className="max-h-48 space-y-1 overflow-y-auto rounded-md border border-border p-3">
      {cameras.map((c) => (
        <label key={c.id} className="flex cursor-pointer items-center gap-2 text-sm">
          <input type="checkbox" checked={checked.includes(c.id)} onChange={() => onToggle(c.id)} />
          {c.name}
        </label>
      ))}
    </div>
  );
}

function CreateAreaDialog({ open, onOpenChange, cameras }: { open: boolean; onOpenChange: (v: boolean) => void; cameras: Camera[] }) {
  const { tr } = useLocale();
  const [name, setName] = useState('');
  const [checked, setChecked] = useState<string[]>([]);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const createArea = useCreateArea();
  const addCamera = useAddAreaCamera();

  function toggle(id: string) {
    setChecked((prev) => (prev.includes(id) ? prev.filter((c) => c !== id) : [...prev, id]));
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim() || busy) return;
    setBusy(true);
    setMsg('');
    try {
      const area = await createArea.mutateAsync({ name: name.trim() });
      for (const id of checked) {
        await addCamera.mutateAsync({ areaId: area.id, cameraId: id });
      }
      setName('');
      setChecked([]);
      onOpenChange(false);
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{tr('areas.newTitle')}</DialogTitle>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="area-name">{tr('areas.namePh')}</Label>
            <Input id="area-name" placeholder={tr('areas.namePh')} value={name} onChange={(e) => setName(e.target.value)} required />
          </div>
          <div className="space-y-2">
            <Label>{tr('areas.pickMembers')}</Label>
            <MemberCheckboxes cameras={cameras} checked={checked} onToggle={toggle} />
          </div>
          {msg && <p className="text-sm text-muted-foreground">{msg}</p>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>{tr('cameras.cancel')}</Button>
            <Button type="submit" disabled={!name.trim() || busy}><Plus /> {tr('areas.create')}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function EditAreaDialog({ area, cameras, open, onOpenChange }: { area: Area; cameras: Camera[]; open: boolean; onOpenChange: (v: boolean) => void }) {
  const { tr } = useLocale();
  const [name, setName] = useState(area.name);
  const [checked, setChecked] = useState<string[]>(area.cameras.map((c) => c.id));
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const updateArea = useUpdateArea();
  const addCamera = useAddAreaCamera();
  const removeCamera = useRemoveAreaCamera();
  const memberIds = new Set(area.cameras.map((c) => c.id));

  function toggle(id: string) {
    setChecked((prev) => (prev.includes(id) ? prev.filter((c) => c !== id) : [...prev, id]));
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim() || busy) return;
    setBusy(true);
    setMsg('');
    try {
      if (name.trim() !== area.name) await updateArea.mutateAsync({ id: area.id, name: name.trim() });
      const checkedSet = new Set(checked);
      for (const c of cameras) {
        if (checkedSet.has(c.id) && !memberIds.has(c.id)) await addCamera.mutateAsync({ areaId: area.id, cameraId: c.id });
        else if (!checkedSet.has(c.id) && memberIds.has(c.id)) await removeCamera.mutateAsync({ areaId: area.id, cameraId: c.id });
      }
      onOpenChange(false);
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{tr('areas.editTitle')}</DialogTitle>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor={`edit-area-${area.id}`}>{tr('areas.namePh')}</Label>
            <Input id={`edit-area-${area.id}`} value={name} onChange={(e) => setName(e.target.value)} required />
          </div>
          <div className="space-y-2">
            <Label>{tr('areas.pickMembers')}</Label>
            <MemberCheckboxes cameras={cameras} checked={checked} onToggle={toggle} />
          </div>
          {msg && <p className="text-sm text-muted-foreground">{msg}</p>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>{tr('cameras.cancel')}</Button>
            <Button type="submit" disabled={!name.trim() || busy}>{tr('cameras.save')}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function AreaCard({ area, cameras }: { area: Area; cameras: Camera[] }) {
  const { tr } = useLocale();
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const deleteArea = useDeleteArea();
  const removeCamera = useRemoveAreaCamera();
  const memberIds = new Set(area.cameras.map((c) => c.id));
  const inArea = cameras.filter((c) => memberIds.has(c.id));

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center justify-between gap-2">
          <span>{area.name} <span className="text-sm font-normal text-muted-foreground">({inArea.length})</span></span>
          <span className="flex items-center gap-1">
            <Button variant="ghost" size="sm" onClick={() => setEditing(true)}>
              <Pencil /> {tr('areas.edit')}
            </Button>
            {confirming ? (
              <>
                <Button variant="destructive" size="sm" onClick={() => deleteArea.mutateAsync(area.id)}>{tr('cameras.confirmDelete')}</Button>
                <Button variant="ghost" size="sm" onClick={() => setConfirming(false)}>{tr('cameras.cancel')}</Button>
              </>
            ) : (
              <Button variant="ghost" size="sm" onClick={() => setConfirming(true)}>
                <Trash2 />
              </Button>
            )}
          </span>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {inArea.length === 0 ? (
          <p className="text-sm text-muted-foreground">{tr('areas.emptyArea')}</p>
        ) : (
          <ul className="divide-y divide-border">
            {inArea.map((c) => (
              <li key={c.id} className="flex items-center justify-between py-2">
                <a href={`/watch/${c.id}`} className="font-medium text-primary underline-offset-4 hover:underline">
                  {c.name}
                </a>
                <Button
                  variant="ghost"
                  size="sm"
                  title={tr('areas.removeCamera')}
                  onClick={() => removeCamera.mutateAsync({ areaId: area.id, cameraId: c.id })}
                >
                  <X />
                </Button>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
      {editing && <EditAreaDialog area={area} cameras={cameras} open={editing} onOpenChange={setEditing} />}
    </Card>
  );
}

export default function AreasPage() {
  const { data: cameras = [] } = useCameras();
  const { data: areas = [] } = useAreas();
  const [showAdd, setShowAdd] = useState(false);
  const { tr } = useLocale();
  const assignedIds = new Set(areas.flatMap((a) => a.cameras.map((c) => c.id)));
  const unassigned = cameras.filter((c) => !assignedIds.has(c.id));

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold tracking-tight">{tr('areas.title')}</h1>
        <Button id="areas-add-toggle" variant={showAdd ? 'secondary' : 'default'} onClick={() => setShowAdd((v) => !v)}>
          <Plus /> {tr('areas.newTitle')}
        </Button>
      </div>
      <p className="text-sm text-muted-foreground">{tr('areas.subtitle')}</p>
      <div className="grid gap-4 md:grid-cols-2">
        {areas.map((a) => (
          <AreaCard key={a.id} area={a} cameras={cameras} />
        ))}
      </div>
      {unassigned.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>{tr('areas.unassigned')} ({unassigned.length})</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="divide-y divide-border">
              {unassigned.map((c) => (
                <li key={c.id} className="py-2">
                  <a href={`/cameras/${c.id}`} className="font-medium text-primary underline-offset-4 hover:underline">
                    {c.name}
                  </a>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}
      {showAdd && <CreateAreaDialog open={showAdd} onOpenChange={setShowAdd} cameras={cameras} />}
    </div>
  );
}
