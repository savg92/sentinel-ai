import { Injectable } from '@nestjs/common';
import { redactRtsp } from '../common/secrets';

export interface Camera {
  id: string;
  name: string;
  frigateId: string;
  rtspUrl: string;
  sourceType: string;
  retentionDays: number;
}

// M0 in-memory store; TypeORM + Postgres lands with migrations (05-data-model.md §3.2).
@Injectable()
export class CamerasService {
  private readonly cameras = new Map<string, Camera>();

  list() {
    return [...this.cameras.values()].map((c) => ({ ...c, rtspUrl: redactRtsp(c.rtspUrl) }));
  }

  create(dto: Omit<Camera, 'id'> & { id?: string }): Camera {
    const id = dto.id ?? `cam_${Date.now()}`;
    const cam: Camera = { ...dto, id };
    this.cameras.set(id, cam);
    // TODO(M0): provision in Frigate via HTTP API without manual config edits (FR-API-03).
    return { ...cam, rtspUrl: redactRtsp(cam.rtspUrl) };
  }

  stream(id: string) {
    // go2rtc WebRTC SDP config; MJPEG fallback when WebRTC unavailable (NFR-PERF-02).
    return { cameraId: id, webrtc: { url: `http://frigate:8555/webrtc?src=${id}` }, mjpegFallback: `/api/v1/cameras/${id}/mjpeg` };
  }

  recordings(id: string, from: string, to: string) {
    // FR-API-04: proxy/link to Frigate-managed recordings for a time range.
    return { cameraId: id, from, to, url: `${process.env.FRIGATE_URL ?? 'http://frigate:5000'}/vod/${id}?from=${from}&to=${to}` };
  }

  storageEstimate(id: string) {
    // FR-STORE-01 stub: real math (resolution × bitrate × retention) lands M1.
    return { cameraId: id, retentionDays: 90, estimatedGb: 42, runwayDays: 90 };
  }
}
