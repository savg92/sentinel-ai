'use client';
import { useState } from 'react';
import { Loader2, RefreshCw, Save, Settings2 } from 'lucide-react';
import { useApplyOnvifProfile, useCamera, useOnvifEncoderOptions, useOnvifProfiles, useSetOnvifEncoder } from '../lib/queries/cameras';
import { useLocale } from './LocaleProvider';
import { Badge } from './ui/badge';
import { Button } from './ui/button';
import { Card, CardContent, CardHeader, CardTitle } from './ui/card';
import { Label } from './ui/label';
import type { OnvifEncoder, OnvifRange } from '../lib/types';

function resolution(e: { width: number | null; height: number | null }): string {
  return e.width && e.height ? `${e.width}×${e.height}` : '—';
}

/** Recorded size from the encoder bitrate. Decimal units, matching the
 * backend storage estimate (GB = 1e9 bytes). */
function formatSize(mb: number): string {
  if (mb >= 1e6) return `${(mb / 1e6).toFixed(2)} TB`;
  if (mb >= 1000) return `${(mb / 1000).toFixed(1)} GB`;
  return `${Math.round(mb)} MB`;
}

function mbPerHour(kbps: number): number {
  return (kbps * 1000 * 3600) / 8 / 1e6;
}

/** Fall back to the same rule of thumb the backend uses when a profile does
 * not publish a bitrate: ~0.1 bit per pixel per frame. */
function bitrateOf(e: { width: number | null; height: number | null; fps: number | null; bitrateKbps: number | null }): { kbps: number; assumed: boolean } | null {
  if (e.bitrateKbps && e.bitrateKbps > 0) return { kbps: e.bitrateKbps, assumed: false };
  if (e.width && e.height && e.fps) return { kbps: Math.round((e.width * e.height * e.fps * 0.1) / 1000), assumed: true };
  return null;
}

function kbpsLabel(kbps: number): string {
  return kbps >= 1000 ? `${(kbps / 1000).toFixed(kbps % 1000 === 0 ? 0 : 1)} Mbps` : `${kbps} kbps`;
}

/** Dropdown values inside the camera's advertised range, plus the current
 * value (cameras sometimes report a value outside their own range). */
function rangeValues(range: OnvifRange | null, current: number | null, fallback: number[]): string[] {
  const values = new Set<number>();
  if (range) {
    const steps = [1, 2, 5, 10, 20, 25, 50, 100];
    const wanted = (range.max - range.min) / 25;
    const step = steps.find((candidate) => candidate >= wanted) ?? Math.ceil(wanted);
    values.add(range.min);
    for (let value = Math.ceil(range.min / step) * step; value <= range.max; value += step) values.add(value);
    values.add(range.max);
  } else {
    for (const value of fallback) values.add(value);
  }
  if (current !== null && current !== undefined && current >= 0) values.add(current);
  return [...values].sort((a, b) => a - b).map(String);
}

function bitrateValues(range: OnvifRange | null, current: number | null): string[] {
  const base = [64, 128, 256, 384, 512, 768, 1000, 1500, 2000, 2500, 3000, 4000, 5000, 6000, 8000, 10000, 12000, 16000, 20000];
  const values = new Set<number>();
  for (const value of base) {
    if (!range || (value >= range.min && value <= range.max)) values.add(value);
  }
  if (range) {
    values.add(range.min);
    values.add(range.max);
  }
  if (current && current > 0) values.add(current);
  return [...values].sort((a, b) => a - b).map(String);
}

const selectClass =
  'flex h-9 w-full rounded-md border border-border bg-transparent px-3 py-1 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring';

/**
 * ONVIF media controls: the device's own stream profiles and encoder settings.
 * The recorder stores whichever stream the camera row points at, so picking a
 * profile here both switches the live source and the recording source.
 * Encoder edits happen on the camera itself and affect every consumer of that
 * encoder; their dropdowns only offer values the camera advertises as legal.
 */
export function OnvifMediaCard({ cameraId }: { cameraId: string }) {
  const { tr } = useLocale();
  const { data: camera } = useCamera(cameraId);
  const { data, isLoading, error, refetch, isFetching } = useOnvifProfiles(cameraId, true);
  const applyProfile = useApplyOnvifProfile(cameraId);
  const [msg, setMsg] = useState('');
  const [configOpen, setConfigOpen] = useState(false);
  const [encoderToken, setEncoderToken] = useState('');

  const profiles = data?.profiles ?? [];
  const encoders = data?.encoders ?? [];
  const currentEncoder = encoders.find((e) => e.token === encoderToken) ?? encoders[0];
  const retentionDays = camera?.retentionDays && camera.retentionDays > 0 ? camera.retentionDays : 90;

  async function useProfile(token: string) {
    setMsg('');
    try {
      const cam = await applyProfile.mutateAsync(token);
      setMsg(
        cam?.provisioning?.ok === false
          ? tr('cameras.onvifProfileDeferred', { reason: cam.provisioning.reason })
          : tr('cameras.onvifProfileApplied'),
      );
    } catch (err) {
      setMsg(err instanceof Error ? err.message : tr('cameras.onvifFailed'));
    }
  }

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0">
        <CardTitle>{tr('cameras.onvifTitle')}</CardTitle>
        <Button type="button" size="sm" variant="outline" onClick={() => setConfigOpen((open) => !open)}>
          <Settings2 className="h-4 w-4" />
          {configOpen ? tr('cameras.onvifHideConfig') : tr('cameras.onvifConfigure')}
        </Button>
      </CardHeader>
      <CardContent className="space-y-5">
        <p className="text-sm text-muted-foreground">{tr('cameras.onvifHelp')}</p>

        {isLoading ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> {tr('cameras.onvifLoading')}
          </p>
        ) : error ? (
          <div className="flex flex-wrap items-center gap-3">
            <p className="text-sm text-muted-foreground">{tr('cameras.onvifFailed')}</p>
            <Button type="button" variant="outline" size="sm" onClick={() => void refetch()} disabled={isFetching}>
              {isFetching ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />} {tr('cameras.onvifRetry')}
            </Button>
          </div>
        ) : (
          <>
            <div className="space-y-2">
              <h3 className="text-sm font-medium">{tr('cameras.onvifProfiles')}</h3>
              <ul className="divide-y divide-border rounded-lg border border-border">
                {profiles.map((p) => {
                  const bitrate = bitrateOf(p);
                  return (
                    <li key={p.token} className="flex flex-wrap items-center justify-between gap-3 px-3 py-2">
                      <div className="min-w-0">
                        <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                          <span className="truncate">{p.name || p.token}</span>
                          <Badge variant="secondary">{p.encoding ?? '—'}</Badge>
                          <Badge variant="secondary">{resolution(p)}</Badge>
                          {p.fps ? <Badge variant="secondary">{p.fps} fps</Badge> : null}
                        </p>
                        <p className="truncate text-xs text-muted-foreground">{p.token}</p>
                        {bitrate ? (
                          <StorageEstimate kbps={bitrate.kbps} assumed={bitrate.assumed} retentionDays={retentionDays} />
                        ) : null}
                      </div>
                      <Button type="button" size="sm" variant="outline" disabled={applyProfile.isPending} onClick={() => void useProfile(p.token)}>
                        {applyProfile.isPending && applyProfile.variables === p.token ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                        {tr('cameras.onvifUseProfile')}
                      </Button>
                    </li>
                  );
                })}
                {profiles.length === 0 && <li className="px-3 py-2 text-sm text-muted-foreground">{tr('cameras.onvifNoProfiles')}</li>}
              </ul>
            </div>

            {configOpen && (
              <div className="space-y-3">
                <h3 className="text-sm font-medium">{tr('cameras.onvifEncoders')}</h3>
                <p className="text-xs text-muted-foreground">{tr('cameras.onvifEncoderHelp')}</p>
                {encoders.length > 0 && currentEncoder ? (
                  <EncoderConfig
                    key={currentEncoder.token}
                    cameraId={cameraId}
                    encoder={currentEncoder}
                    encoders={encoders}
                    retentionDays={retentionDays}
                    onSelect={setEncoderToken}
                    onDone={setMsg}
                  />
                ) : (
                  <p className="text-sm text-muted-foreground">{tr('cameras.onvifNoEncoders')}</p>
                )}
              </div>
            )}
          </>
        )}

        {msg && <p className="text-sm text-muted-foreground">{msg}</p>}
      </CardContent>
    </Card>
  );
}

function StorageEstimate({ kbps, assumed, retentionDays }: { kbps: number; assumed: boolean; retentionDays: number }) {
  const { tr } = useLocale();
  const hour = mbPerHour(kbps);
  return (
    <span className="text-xs text-muted-foreground">
      {tr('cameras.onvifStorage', {
        hour: formatSize(hour),
        day: formatSize(hour * 24),
        total: formatSize(hour * 24 * retentionDays),
        days: retentionDays,
      })}
      {assumed ? ` · ${tr('cameras.onvifStorageEstimated')}` : ''}
    </span>
  );
}

function EncoderConfig({
  cameraId,
  encoder,
  encoders,
  retentionDays,
  onSelect,
  onDone,
}: {
  cameraId: string;
  encoder: OnvifEncoder;
  encoders: OnvifEncoder[];
  retentionDays: number;
  onSelect: (token: string) => void;
  onDone: (msg: string) => void;
}) {
  const { tr } = useLocale();
  const setEncoder = useSetOnvifEncoder(cameraId);
  const { data: options, isLoading: optionsLoading } = useOnvifEncoderOptions(cameraId, encoder.token, true);
  const [width, setWidth] = useState(encoder.width != null ? String(encoder.width) : '');
  const [height, setHeight] = useState(encoder.height != null ? String(encoder.height) : '');
  const [quality, setQuality] = useState(encoder.quality != null ? String(encoder.quality) : '');
  const [fps, setFps] = useState(encoder.fps != null ? String(encoder.fps) : '');
  const [bitrate, setBitrate] = useState(encoder.bitrateKbps != null ? String(encoder.bitrateKbps) : '');

  const resolutions = new Map<string, { width: number; height: number }>();
  for (const res of options?.resolutions ?? []) resolutions.set(`${res.width}x${res.height}`, res);
  if (encoder.width && encoder.height) resolutions.set(`${encoder.width}x${encoder.height}`, { width: encoder.width, height: encoder.height });
  const resolutionValues = [...resolutions.values()].sort((a, b) => b.width * b.height - a.width * a.height);

  const fpsValues = rangeValues(options?.fps ?? null, encoder.fps, [5, 10, 15, 20, 25, 30]);
  const qualityValues = rangeValues(options?.quality ?? null, encoder.quality, [10, 20, 30, 40, 50, 60, 70, 80, 90, 100]);
  const bitrateChoices = bitrateValues(options?.bitrateKbps ?? null, encoder.bitrateKbps);

  const selectedWidth = Number(width);
  const selectedHeight = Number(height);
  const selectedFps = Number(fps);
  const derivedKbps =
    selectedWidth && selectedHeight && selectedFps
      ? Math.round((selectedWidth * selectedHeight * selectedFps * 0.1) / 1000)
      : 0;
  const estimateKbps = Number(bitrate) > 0 ? Number(bitrate) : derivedKbps;
  const estimateAssumed = !(Number(bitrate) > 0);

  async function apply() {
    const patch: Record<string, number> = {};
    if (quality !== '') patch.quality = Number(quality);
    if (fps !== '') patch.fps = Number(fps);
    if (bitrate !== '') patch.bitrateKbps = Number(bitrate);
    if (width !== '' && height !== '') {
      patch.width = Number(width);
      patch.height = Number(height);
    }
    try {
      const res = await setEncoder.mutateAsync({ token: encoder.token, patch });
      const now = res.encoders.find((e) => e.token === encoder.token);
      // Some cameras (e.g. IP Webcam) answer SetVideoEncoderConfiguration
      // with success but keep their old values. Report that honestly instead
      // of claiming a change that never happened.
      const applied =
        !!now &&
        Object.entries(patch).every(([key, value]) => {
          const actual = key === 'width' ? now.width : key === 'height' ? now.height : key === 'fps' ? now.fps : key === 'quality' ? now.quality : now.bitrateKbps;
          return actual === value;
        });
      onDone(applied ? tr('cameras.onvifSaved') : tr('cameras.onvifEncoderIgnored'));
    } catch (err) {
      onDone(err instanceof Error ? err.message : tr('cameras.onvifFailed'));
    }
  }

  return (
    <div className="space-y-4 rounded-lg border border-border p-3">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <div className="space-y-1">
          <Label htmlFor="onvif-encoder">{tr('cameras.onvifEncoder')}</Label>
          <select id="onvif-encoder" value={encoder.token} onChange={(e) => onSelect(e.target.value)} className={selectClass}>
            {encoders.map((e) => (
              <option key={e.token} value={e.token}>
                {e.name || e.token} · {e.encoding ?? '—'} · {resolution(e)}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1">
          <Label htmlFor="onvif-resolution">{tr('cameras.onvifResolution')}</Label>
          <select
            id="onvif-resolution"
            value={width && height ? `${width}x${height}` : ''}
            onChange={(e) => {
              const [nextWidth, nextHeight] = e.target.value.split('x');
              setWidth(nextWidth);
              setHeight(nextHeight);
            }}
            className={selectClass}
            disabled={resolutionValues.length === 0}
          >
            {resolutionValues.length === 0 && <option value="">{tr('cameras.onvifOptionUnavailable')}</option>}
            {resolutionValues.map((res) => (
              <option key={`${res.width}x${res.height}`} value={`${res.width}x${res.height}`}>
                {res.width}×{res.height}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1">
          <Label htmlFor="onvif-fps">{tr('cameras.onvifFps')}</Label>
          <select id="onvif-fps" value={fps} onChange={(e) => setFps(e.target.value)} className={selectClass}>
            {fps === '' && <option value="">{tr('cameras.onvifOptionUnavailable')}</option>}
            {fpsValues.map((value) => (
              <option key={value} value={value}>
                {value} fps
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1">
          <Label htmlFor="onvif-quality">{tr('cameras.onvifQuality')}</Label>
          <select id="onvif-quality" value={quality} onChange={(e) => setQuality(e.target.value)} className={selectClass}>
            {quality === '' && <option value="">{tr('cameras.onvifOptionUnavailable')}</option>}
            {qualityValues.map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1">
          <Label htmlFor="onvif-bitrate">{tr('cameras.onvifBitrate')}</Label>
          <select id="onvif-bitrate" value={bitrate} onChange={(e) => setBitrate(e.target.value)} className={selectClass}>
            {bitrate === '' && <option value="">{tr('cameras.onvifOptionUnavailable')}</option>}
            {bitrateChoices.map((value) => (
              <option key={value} value={value}>
                {kbpsLabel(Number(value))}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1">
          <Label>{tr('cameras.onvifCapabilities')}</Label>
          <div className="flex min-h-9 flex-wrap items-center gap-1">
            <Badge variant="secondary">{options?.encoding ?? encoder.encoding ?? '—'}</Badge>
            {(options?.h264Profiles ?? []).map((profile) => (
              <Badge key={profile} variant="secondary">{profile}</Badge>
            ))}
            {optionsLoading && <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />}
          </div>
        </div>
      </div>

      {estimateKbps > 0 && <StorageEstimate kbps={estimateKbps} assumed={estimateAssumed} retentionDays={retentionDays} />}
      <p className="text-xs text-muted-foreground">{tr('cameras.onvifEncoderNote')}</p>
      <Button type="button" size="sm" onClick={() => void apply()} disabled={setEncoder.isPending}>
        {setEncoder.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} {tr('cameras.onvifApplyEncoder')}
      </Button>
    </div>
  );
}
