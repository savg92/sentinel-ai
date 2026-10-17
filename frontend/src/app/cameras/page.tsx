'use client';
import { useState } from 'react';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { apiJson } from '../../lib/api-client';
import { useCameras, useCreateCamera, useDeleteCamera, useDiscoverCamera, useReprovisionCamera, useUpdateCamera } from '../../lib/queries/cameras';
import type { Camera } from '../../lib/types';
import { useLocale } from '../../components/LocaleProvider';
import { useToast } from '../../components/Toast';
import { Button } from '../../components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/card';
import { Input } from '../../components/ui/input';
import { Label } from '../../components/ui/label';

// FR-API-03: add a camera via RTSP/ONVIF details, provisioned into Frigate without manual config edits.
// IP Webcam serves its RTSP variants as *.sdp paths (h264_ulaw.sdp, ...) —
// flag them so the user picks the codec knowing the resolution tradeoff.
const isIpWebcamRtsp = (u: string) => /^rtsp:\/\/[^/\s]+\/[^\s?]*\.sdp([?#]\S*)?$/i.test(u.trim());

export default function CamerasPage() {
  const { data: cameras = [], isLoading } = useCameras();
  const createCamera = useCreateCamera();
  const deleteCamera = useDeleteCamera();
  const discoverCamera = useDiscoverCamera();
  const [showAdd, setShowAdd] = useState(false);
  const [name, setName] = useState('');
  const [rtspUrl, setRtspUrl] = useState('');
  const [showFind, setShowFind] = useState(false);
  const [msg, setMsg] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editUrl, setEditUrl] = useState('');
  const [editOriginalUrl, setEditOriginalUrl] = useState('');
  const [editOnvif, setEditOnvif] = useState('');
  const [editOriginalOnvif, setEditOriginalOnvif] = useState('');
  const [confirming, setConfirming] = useState<string | null>(null);
  const [discHost, setDiscHost] = useState('');
  const [discPort, setDiscPort] = useState('8080');
  const [discUser, setDiscUser] = useState('');
  const [discPass, setDiscPass] = useState('');
  const [discMsg, setDiscMsg] = useState('');
  const { tr } = useLocale();
  const toast = useToast();
  const updateCamera = useUpdateCamera(editing ?? '');
  const reprovisionCamera = useReprovisionCamera();

  async function add(e: React.FormEvent) {
    e.preventDefault();
    const submitted = name;
    setName('');
    setRtspUrl('');
    setShowAdd(false);
    toast.push('info', `${submitted} — provisioning (Frigate restarts, ~1 min)…`);
    try {
      // The row renders optimistically; this await only resolves the final
      // provisioning verdict, which is what the toast reports.
      const cam = await createCamera.mutateAsync({ name: submitted, rtspUrl });
      const p = (cam as Camera).provisioning;
      toast.push(p && p.ok ? 'success' : 'error', p && p.ok ? `${submitted} — live in Frigate` : `${submitted} — ${p ? p.reason : 'added, picture pending'}`);
    } catch (err) {
      toast.push('error', err instanceof Error ? err.message : 'failed');
    }
  }

  function beginEdit(c: Camera) {
    setEditing(c.id);
    setEditName(c.name);
    setEditUrl('');
    setEditOriginalUrl('');
    setEditOnvif('');
    setEditOriginalOnvif('');
    setConfirming(null);
    // Prefill stored values (URL redacted) so fields are never mysteriously
    // blank; the save below only sends what actually changed.
    apiJson<{ rtspUrl?: unknown; onvifHost?: unknown }>(`/cameras/${c.id}`)
      .then((d) => {
        const row = (d ?? {}) as { rtspUrl?: unknown; onvifHost?: unknown };
        if (typeof row.rtspUrl === 'string') {
          setEditUrl(row.rtspUrl);
          setEditOriginalUrl(row.rtspUrl);
        }
        if (typeof row.onvifHost === 'string') {
          setEditOnvif(row.onvifHost);
          setEditOriginalOnvif(row.onvifHost);
        }
      })
      .catch(() => null);
  }

  async function saveEdit(id: string) {
    const body: Record<string, string | null> = {};
    if (editName) body.name = editName;
    if (editUrl && editUrl !== editOriginalUrl) body.rtspUrl = editUrl;
    if (editOnvif !== editOriginalOnvif) body.onvifHost = editOnvif;
    try {
      await updateCamera.mutateAsync(body);
      setEditing(null);
      setMsg('');
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'failed');
    }
  }

  async function discover(e: React.FormEvent) {
    e.preventDefault();
    setDiscMsg('');
    try {
      const found = await discoverCamera.mutateAsync({
        host: discHost,
        port: discPort ? Number(discPort) : undefined,
        username: discUser || undefined,
        password: discPass || undefined,
      });
      if (found.rtspUrl) {
        setRtspUrl(found.rtspUrl);
        setDiscMsg(tr('cameras.discovered'));
      } else {
        setDiscMsg(tr('cameras.empty'));
      }
    } catch (err) {
      setDiscMsg(err instanceof Error ? err.message : 'failed');
    }
  }

  async function remove(id: string) {
    const victim = cameras.find((c) => c.id === id);
    setConfirming(null);
    toast.push('info', `Deleting ${victim?.name ?? 'camera'} — Frigate restarts, ~1 min…`);
    try {
      await deleteCamera.mutateAsync(id);
      toast.push('success', `${victim?.name ?? 'Camera'} deleted`);
    } catch (err) {
      toast.push('error', err instanceof Error ? err.message : 'failed');
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold tracking-tight">{tr('cameras.title')}</h1>
        <Button id="cameras-add-toggle" variant={showAdd ? 'secondary' : 'default'} onClick={() => setShowAdd((v) => !v)}>
          <Plus /> {tr('cameras.addTitle')}
        </Button>
      </div>
      <Card>
        <CardContent className="pt-6">
          {isLoading ? (
            <p className="text-sm text-muted-foreground">{tr('events.loading')}</p>
          ) : cameras.length === 0 ? (
            <p className="text-sm text-muted-foreground">{tr('cameras.empty')}</p>
          ) : (
            <ul className="divide-y divide-border">
              {cameras.map((c) => (
                <li key={c.id} className="space-y-3 py-3">
                  <div className="flex items-center justify-between gap-3">
                    <a href={`/cameras/${c.id}`} className="font-medium text-primary underline-offset-4 hover:underline">
                      {c.name}
                    </a>
                    <div className="flex items-center gap-2">
                      {c.inFrigate ? (
                        <span className="rounded-md bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary">{tr('cameras.live')}</span>
                      ) : (
                        <span className="rounded-md bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">{tr('cameras.notConfigured')}</span>
                      )}
                      {!c.inFrigate && (
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={async () => {
                            const nm = c.name;
                            toast.push('info', `Reconnecting ${nm} — Frigate restarts, ~1 min…`);
                            try {
                              const cam = await reprovisionCamera.mutateAsync(c.id);
                              const p = (cam as Camera).provisioning;
                              toast.push(p && p.ok ? 'success' : 'error', p && p.ok ? `${nm} — live again` : `${nm} — ${p ? p.reason : 'pending'}`);
                            } catch (err) {
                              toast.push('error', err instanceof Error ? err.message : 'failed');
                            }
                          }}
                        >
                          {tr('cameras.reconnect')}
                        </Button>
                      )}
                      <span className="text-sm text-muted-foreground">({c.sourceType})</span>
                      <Button variant="ghost" size="sm" onClick={() => (editing === c.id ? setEditing(null) : beginEdit(c))}>
                        <Pencil /> {tr('cameras.edit')}
                      </Button>
                      {confirming === c.id ? (
                        <>
                          <Button variant="destructive" size="sm" onClick={() => remove(c.id)}>{tr('cameras.confirmDelete')}</Button>
                          <Button variant="ghost" size="sm" onClick={() => setConfirming(null)}>{tr('cameras.cancel')}</Button>
                        </>
                      ) : (
                        <Button variant="ghost" size="sm" onClick={() => setConfirming(c.id)}>
                          <Trash2 /> {tr('cameras.delete')}
                        </Button>
                      )}
                    </div>
                  </div>
                  {editing === c.id && (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        saveEdit(c.id);
                      }}
                      className="flex flex-wrap items-end gap-3 rounded-md border border-border p-3"
                    >
                      <div className="space-y-2">
                        <Label htmlFor={`edit-name-${c.id}`}>{tr('cameras.namePh')}</Label>
                        <Input id={`edit-name-${c.id}`} value={editName} onChange={(e) => setEditName(e.target.value)} />
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor={`edit-url-${c.id}`}>{tr('cameras.streamUrlLabel')}</Label>
                        <Input
                          id={`edit-url-${c.id}`}
                          placeholder={tr('cameras.rtspPh')}
                          value={editUrl}
                          onChange={(e) => setEditUrl(e.target.value)}
                        />
                        {isIpWebcamRtsp(editUrl) && (
                          <p className="max-w-md text-sm text-destructive">{tr('cameras.ipcamRtspWarn')}</p>
                        )}
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor={`edit-onvif-${c.id}`}>{tr('cameras.onvifOptional')}</Label>
                        <Input
                          id={`edit-onvif-${c.id}`}
                          placeholder={tr('cameras.onvifHostPh')}
                          value={editOnvif}
                          onChange={(e) => setEditOnvif(e.target.value)}
                        />
                      </div>
                      <Button type="submit" size="sm">{tr('cameras.save')}</Button>
                    </form>
                  )}
                </li>
              ))}
            </ul>
          )}
          {msg && <p className="pt-3 text-sm text-muted-foreground">{msg}</p>}
        </CardContent>
      </Card>
      {showAdd && (
        <Card>
          <CardHeader>
            <CardTitle>{tr('cameras.addTitle')}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <ol className="list-decimal space-y-1 pl-5 text-sm text-muted-foreground">
              <li>{tr('cameras.guide1')}</li>
              <li>{tr('cameras.guide2')}</li>
              <li>{tr('cameras.guide3')}</li>
            </ol>
            <form onSubmit={add} className="grid gap-4 md:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="cam-name">{tr('cameras.namePh')}</Label>
                <Input id="cam-name" placeholder={tr('cameras.namePh')} value={name} onChange={(e) => setName(e.target.value)} required />
              </div>
              <div className="space-y-2">
                <Label htmlFor="cam-rtsp">{tr('cameras.streamUrlLabel')}</Label>
                <Input id="cam-rtsp" placeholder={tr('cameras.rtspPh')} value={rtspUrl} onChange={(e) => setRtspUrl(e.target.value)} required />
                {rtspUrl.includes('/onvif/') && (
                  <p className="text-sm text-destructive">{tr('cameras.onvifWarn')}</p>
                )}
                {isIpWebcamRtsp(rtspUrl) && (
                  <p className="text-sm text-destructive">{tr('cameras.ipcamRtspWarn')}</p>
                )}
              </div>
              <div className="md:col-span-2">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setShowFind((v) => !v)}
                >
                  {tr('cameras.findToggle')}
                </Button>
              </div>
              {showFind && (
                <>
                  <div className="space-y-2 md:col-span-2">
                    <p className="text-sm text-muted-foreground">{tr('cameras.findHelp')}</p>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="disc-host">{tr('cameras.discHostPh')}</Label>
                    <Input id="disc-host" placeholder={tr('cameras.discHostPh')} value={discHost} onChange={(e) => setDiscHost(e.target.value)} />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="disc-port">{tr('cameras.discPortPh')}</Label>
                    <Input id="disc-port" placeholder={tr('cameras.discPortPh')} value={discPort} onChange={(e) => setDiscPort(e.target.value)} inputMode="numeric" />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="disc-user">{tr('cameras.discUserPh')}</Label>
                    <Input id="disc-user" placeholder={tr('cameras.discUserPh')} value={discUser} onChange={(e) => setDiscUser(e.target.value)} />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="disc-pass">{tr('cameras.discPassPh')}</Label>
                    <Input id="disc-pass" placeholder={tr('cameras.discPassPh')} type="password" value={discPass} onChange={(e) => setDiscPass(e.target.value)} />
                  </div>
                  <div className="flex items-end gap-3 md:col-span-2">
                    <Button type="button" variant="secondary" onClick={discover}>{tr('cameras.discover')}</Button>
                    {discMsg && <p className="text-sm text-muted-foreground">{discMsg}</p>}
                  </div>
                </>
              )}
              <div className="flex items-end gap-3">
                <Button type="submit">
                  <Plus /> {tr('cameras.add')}
                </Button>
              </div>
            </form>
            <p className="text-sm text-muted-foreground">{tr('cameras.frigateNote')}</p>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
