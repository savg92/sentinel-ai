import { BadRequestException, Body, Controller, Delete, Get, Injectable, Logger, Module, NotFoundException, Param, Post, Put, Res, ServiceUnavailableException, UnprocessableEntityException } from '@nestjs/common';
import type { Response } from 'express';
import { FileInterceptor } from '@nestjs/platform-express';
import { UseInterceptors, UploadedFile, Inject, Optional } from '@nestjs/common';
import { IsOptional, IsString } from 'class-validator';
import { randomUUID } from 'crypto';
import { mkdir, readFile, unlink, writeFile } from 'fs/promises';
import * as path from 'path';
import { AuditService } from '../audit/audit.module';
import { AuditModule } from '../audit/audit.module';
import { PRISMA } from '../db/db.module';
import type { Prisma } from '../db/db.module';
import { DbModule } from '../db/db.module';
import { isUuid } from '../common/uuid';
import { readSecret } from '../common/secrets';
import { publishSite } from '../common/mqtt-pub';
import { EventsModule } from '../events/events.module';
import { EventsService } from '../events/events.service';
import { TenantModule } from '../tenant/tenant.module';
import { TenantService } from '../tenant/tenant.module';
import { RealtimeGateway } from '../realtime/realtime.module';
import { RealtimeModule } from '../realtime/realtime.module';
import { SiteId } from '../tenant/site-id';
import { RequireCapability, siteForbidden } from '../tenant/tenant.module';

export const FACE_ROLES = ['family', 'friend', 'service', 'unknown', 'visitor'] as const;

/** 05-data-model.md §3.4: role → F_identity tier used by threat scoring. */
export function identityTierFor(role: string): string {
  if (role === 'family') return 'family';
  if (role === 'unknown') return 'unknown';
  return 'visitor'; // friend, service, visitor
}

interface ExtractedFace {
  boundingBox: [number, number, number, number];
  confidence: number;
  embedding: number[];
  qualityScore: number;
  /** Base64 JPEG crop of just the face (ai-service adds it; optional for other providers). */
  thumbnail?: string;
}

const MIN_QUALITY = Number(process.env.FACE_MIN_QUALITY ?? 0.15);
// Default from ai-service/benchmarks/faces.py (best 0.76, conservative toward precision).
const MATCH_THRESHOLD = Number(process.env.FACE_MATCH_THRESHOLD ?? 0.8);
const SNAPSHOT_DIR = process.env.SNAPSHOT_DIR ?? '/data/snapshots';
const CROP_DIR = path.join(SNAPSHOT_DIR, 'faces');

@Injectable()
export class FacesService {
  private readonly log = new Logger(FacesService.name);

  constructor(
    @Optional() @Inject(PRISMA) private readonly prisma: Prisma,
    @Optional() private readonly gateway?: RealtimeGateway,
    @Optional() private readonly events?: EventsService,
    @Optional() private readonly tenants?: TenantService,
  ) {}

  private async emitRecognition(row: { id: string; eventId: string; profileId: string | null; similarity: number | null; status: string }) {
    try {
      let cameraId: string | undefined;
      let siteId: string | null = null;
      if (this.prisma) {
        const evt = await this.prisma.persistedEvent.findFirst({
          where: { OR: [{ id: row.eventId }, { frigateEventId: row.eventId }] },
          select: { cameraId: true },
        });
        cameraId = evt?.cameraId;
        if (row.profileId) {
          const profile = await this.prisma.faceProfile.findUnique({ where: { id: row.profileId }, select: { siteId: true } });
          siteId = profile?.siteId ?? null;
        }
        if (!siteId && cameraId) {
          const cam = await this.prisma.camera.findUnique({ where: { id: cameraId }, select: { siteId: true } });
          siteId = cam?.siteId ?? null;
        }
      }
      const payload = { recognitionId: row.id, ...row, ...(cameraId ? { cameraId } : {}) };
      this.gateway?.emitFaceRecognition(payload);
      publishSite(siteId, ['events', 'face_recognized'], payload);
    } catch (err) {
      this.log.debug(`face:recognition emit skipped: ${(err as Error).message}`);
    }
  }

  private requireDb() {
    if (!this.prisma) throw new ServiceUnavailableException('face service requires Postgres + pgvector (degraded mode)');
    return this.prisma;
  }

  private aiBase(): string {
    return process.env.AI_SERVICE_URL ?? 'http://ai-service:8000';
  }

  async extract(image: Buffer): Promise<ExtractedFace[]> {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 15000);
    try {
      const form = new FormData();
      form.append('image', new Blob([new Uint8Array(image)], { type: 'image/jpeg' }), 'snapshot.jpg');
      const token = readSecret('AI_SERVICE_TOKEN', '');
      const res = await fetch(`${this.aiBase()}/faces/extract`, {
        method: 'POST',
        body: form,
        signal: ctl.signal,
        ...(token ? { headers: { 'X-AI-Token': token } } : {}),
      });
      if (!res.ok) throw new Error(`ai-service faces/extract → ${res.status}`);
      const body = (await res.json()) as { faces: ExtractedFace[] };
      return body.faces ?? [];
    } finally {
      clearTimeout(t);
    }
  }

  private async saveSnapshot(image: Buffer): Promise<string> {
    await mkdir(SNAPSHOT_DIR, { recursive: true });
    const dest = path.join(SNAPSHOT_DIR, `${Date.now()}-${randomUUID()}.jpg`);
    await writeFile(dest, image);
    return dest;
  }

  /** Persist the AI service's face crop. Null when the provider didn't send one. */
  private async saveCrop(thumbnail?: string): Promise<string | null> {
    if (!thumbnail) return null;
    try {
      const image = Buffer.from(thumbnail, 'base64');
      if (image.length === 0) return null;
      await mkdir(CROP_DIR, { recursive: true });
      const dest = path.join(CROP_DIR, `${Date.now()}-${randomUUID()}.jpg`);
      await writeFile(dest, image);
      return dest;
    } catch (err) {
      this.log.warn(`face crop not saved: ${(err as Error).message}`);
      return null;
    }
  }

  private vecLiteral(embedding: number[]): string {
    return `[${embedding.join(',')}]`;
  }

  async listProfiles(siteId?: string) {
    return this.requireDb().faceProfile.findMany({
      where: siteId ? { siteId } : {},
      orderBy: { createdAt: 'desc' },
    });
  }

  async createProfile(dto: { name: string; role?: string; notes?: string; siteId?: string }, headerSiteId?: string) {
    const prisma = this.requireDb();
    const role = dto.role ?? 'unknown';
    if (!FACE_ROLES.includes(role as (typeof FACE_ROLES)[number])) throw new Error(`unknown role: ${role}`);
    return prisma.faceProfile.create({
      data: { name: dto.name, role, identityTier: identityTierFor(role), siteId: dto.siteId ?? headerSiteId ?? null, notes: dto.notes ?? null },
    });
  }

  private async checkProfileSite(id: string, siteId?: string) {
    if (!siteId || !isUuid(id)) return;
    const prisma = this.requireDb();
    const profile = await prisma.faceProfile.findUnique({ where: { id } });
    if (profile && profile.siteId && profile.siteId !== siteId) siteForbidden();
  }

  async updateProfile(id: string, dto: { name?: string; role?: string; notes?: string }, siteId?: string) {
    const prisma = this.requireDb();
    await this.checkProfileSite(id, siteId);
    if (dto.role && !FACE_ROLES.includes(dto.role as (typeof FACE_ROLES)[number])) throw new Error(`unknown role: ${dto.role}`);
    try {
      return await prisma.faceProfile.update({
        where: { id },
        data: {
          ...(dto.name ? { name: dto.name } : {}),
          ...(dto.role ? { role: dto.role, identityTier: identityTierFor(dto.role) } : {}),
          ...(dto.notes !== undefined ? { notes: dto.notes ?? null } : {}),
        },
      });
    } catch {
      return null;
    }
  }

  async deleteProfile(id: string, siteId?: string) {
    // Enrolled embeddings cascade per FK; recognitions keep history with profile set null.
    const prisma = this.requireDb();
    await this.checkProfileSite(id, siteId);
    await prisma.faceRecognition.updateMany({ where: { profileId: id }, data: { profileId: null } });
    await prisma.faceProfile.delete({ where: { id } }).catch(() => null);
    return { id, deleted: true };
  }

  /** Enroll a reference photo (FR-FRS-05): detect → quality gate → store pgvector embedding. */
  async enroll(profileId: string, image: Buffer) {
    const prisma = this.requireDb();
    if (!isUuid(profileId)) throw new Error('profile not found');
    const profile = await prisma.faceProfile.findUnique({ where: { id: profileId } });
    if (!profile) throw new Error('profile not found');
    const faces = await this.extract(image);
    const best = faces.sort((a, b) => b.qualityScore - a.qualityScore)[0];
    if (!best) throw new UnprocessableEntityException('no face detected in photo');
    if (best.qualityScore < MIN_QUALITY) throw new UnprocessableEntityException(`low quality crop (${best.qualityScore.toFixed(2)} < ${MIN_QUALITY})`);
    const snapshotPath = await this.saveSnapshot(image);
    await prisma.$executeRaw`INSERT INTO face_embeddings (profile_id, embedding, snapshot_path, confidence)
      VALUES (${profileId}::uuid, ${this.vecLiteral(best.embedding)}::vector, ${snapshotPath}, ${best.confidence})`;
    return { profileId, snapshotPath, qualityScore: best.qualityScore };
  }

  /** Client-safe row: never leak server file paths, expose whether a photo exists. */
  private publicRow<T extends { snapshotPath?: string | null; cropPath?: string | null }>(row: T) {
    const { snapshotPath, cropPath, ...rest } = row;
    return { ...rest, hasPhoto: !!(cropPath ?? snapshotPath) };
  }

  /** Raw queue rows (internal: reindex needs the file paths). */
  private async unassignedRows(siteId?: string) {
    const prisma = this.requireDb();
    if (!siteId) return prisma.faceRecognition.findMany({ where: { profileId: null }, orderBy: { createdAt: 'desc' }, take: 100 });
    const cams = await prisma.camera.findMany({ where: { siteId }, select: { id: true } });
    const cameraIds = cams.map((c) => c.id);
    const evts = await prisma.persistedEvent.findMany({ where: { cameraId: { in: cameraIds } }, select: { id: true, frigateEventId: true }, take: 500 });
    const eventKeys = new Set<string>();
    for (const e of evts) {
      eventKeys.add(e.id);
      eventKeys.add(e.frigateEventId);
    }
    const rows = await prisma.faceRecognition.findMany({ where: { profileId: null }, orderBy: { createdAt: 'desc' }, take: 200 });
    return rows.filter((r) => eventKeys.has(r.eventId));
  }

  async unassigned(siteId?: string) {
    return (await this.unassignedRows(siteId)).map((r) => this.publicRow(r));
  }

  /** Site that owns a recognition, resolved through its event → camera. */
  private async eventSite(eventId: string): Promise<string | null> {
    if (!this.prisma || !isUuid(eventId)) return null;
    const evt = await this.prisma.persistedEvent.findFirst({
      where: { OR: [{ id: eventId }, { frigateEventId: eventId }] },
      select: { cameraId: true },
    });
    if (!evt) return null;
    const cam = await this.prisma.camera.findUnique({ where: { id: evt.cameraId }, select: { siteId: true } });
    return cam?.siteId ?? null;
  }

  private async assertRecognitionSite(eventId: string, siteId?: string): Promise<void> {
    if (!siteId) return;
    const owner = await this.eventSite(eventId);
    if (owner && owner !== siteId) siteForbidden();
  }

  private async recognitionImage(rec: { cropPath: string | null; snapshotPath: string | null }): Promise<Buffer> {
    const file = rec.cropPath ?? rec.snapshotPath;
    if (!file) throw new NotFoundException('no photo stored for this recognition');
    try {
      return await readFile(file);
    } catch {
      throw new NotFoundException('photo file is no longer available');
    }
  }

  /** Face crop for the review queue / event detail (JWT-guarded; the UI turns it into a blob URL). */
  async photo(recognitionId: string, siteId?: string): Promise<{ data: Buffer; contentType: string }> {
    const prisma = this.requireDb();
    if (!isUuid(recognitionId)) throw new NotFoundException('recognition not found');
    const rec = await prisma.faceRecognition.findUnique({ where: { id: recognitionId } });
    if (!rec) throw new NotFoundException('recognition not found');
    await this.assertRecognitionSite(rec.eventId, siteId);
    return { data: await this.recognitionImage(rec), contentType: 'image/jpeg' };
  }

  /** "Add this person": create the profile from the stored face crop and enroll it in one step. */
  async promote(recognitionId: string, dto: { name?: string; role?: string }, siteId?: string) {
    const prisma = this.requireDb();
    if (!isUuid(recognitionId)) throw new NotFoundException('recognition not found');
    const rec = await prisma.faceRecognition.findUnique({ where: { id: recognitionId } });
    if (!rec) throw new NotFoundException('recognition not found');
    await this.assertRecognitionSite(rec.eventId, siteId);
    if (rec.profileId) throw new BadRequestException('recognition is already assigned to a profile');
    const name = (dto.name ?? '').trim();
    if (!name) throw new BadRequestException('name is required');
    const role = dto.role ?? 'visitor';
    if (!FACE_ROLES.includes(role as (typeof FACE_ROLES)[number])) throw new BadRequestException(`unknown role: ${role}`);
    // Enroll from the full snapshot when it exists (Haar detection is more
    // reliable on a whole frame than on a tight crop); fall back to the crop.
    let image: Buffer;
    try {
      image = rec.snapshotPath ? await readFile(rec.snapshotPath) : await this.recognitionImage(rec);
    } catch {
      image = await this.recognitionImage(rec);
    }
    const owner = siteId ?? (await this.eventSite(rec.eventId));
    const profile = await prisma.faceProfile.create({
      data: { name, role, identityTier: identityTierFor(role), siteId: owner ?? null },
    });
    try {
      await this.enroll(profile.id, image);
    } catch (err) {
      await prisma.faceProfile.delete({ where: { id: profile.id } }).catch(() => null);
      throw err;
    }
    const row = await prisma.faceRecognition.update({ where: { id: recognitionId }, data: { profileId: profile.id } }).catch(() => null);
    await this.updateVisitorHistory(profile.id);
    if (row) await this.events?.applyIdentityTier(row.eventId, profile.identityTier).catch(() => null);
    if (row) void this.emitRecognition({ id: row.id, eventId: row.eventId, profileId: profile.id, similarity: row.similarity, status: 'assigned' });
    return profile;
  }

  /**
   * Auto-recognition for a freshly ingested event. `loadSnapshot` lets the
   * caller supply the image (LightNVR event snapshots); without it the Frigate
   * event endpoint is used. Retried briefly — MQTT can beat the image write.
   * Best-effort by design: a camera without a usable face must never fail
   * event ingestion.
   */
  async recognizeFromNvr(eventUuid: string, eventId: string, loadSnapshot?: () => Promise<Buffer>): Promise<void> {
    if (!this.prisma || process.env.FACE_AUTO_RECOGNIZE === '0') return;
    const existing = await this.prisma.faceRecognition.findFirst({ where: { eventId: eventUuid }, select: { id: true } });
    if (existing) return;
    const load = loadSnapshot ?? (() => this.frigateSnapshot(eventId));
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const image = await load();
        if (image.length > 0) {
          await this.recognize(eventUuid, image);
          return;
        }
      } catch (err) {
        this.log.debug(`auto-recognition snapshot retry ${attempt + 1}: ${(err as Error).message}`);
      }
      await new Promise((r) => setTimeout(r, 800));
    }
    this.log.debug(`auto-recognition skipped for ${eventId}: no snapshot`);
  }

  private async frigateSnapshot(frigateEventId: string): Promise<Buffer> {
    const base = process.env.FRIGATE_URL ?? 'http://frigate:5000';
    const res = await fetch(`${base}/api/events/${encodeURIComponent(frigateEventId)}/snapshot.jpg`);
    if (!res.ok) throw new Error(`frigate snapshot ${res.status}`);
    return Buffer.from(await res.arrayBuffer());
  }

  /** Backwards-compatible name used by the Frigate ingest path. */
  async recognizeFromFrigate(eventUuid: string, frigateEventId: string): Promise<void> {
    return this.recognizeFromNvr(eventUuid, frigateEventId);
  }

  /** pgvector HNSW cosine match shared by live recognition and site reindex. */
  private async matchBest(embedding: number[]): Promise<{ profile_id: string; similarity: number } | null> {
    const prisma = this.requireDb();
    try {
      const rows = await prisma.$queryRaw<Array<{ profile_id: string; similarity: number }>>`
        SELECT profile_id, 1 - (embedding <=> ${this.vecLiteral(embedding)}::vector) AS similarity
        FROM face_embeddings
        ORDER BY embedding <=> ${this.vecLiteral(embedding)}::vector
        LIMIT 1`;
      return rows[0] ?? null;
    } catch (err) {
      this.log.error(`pgvector match failed: ${(err as Error).message}`);
      return null;
    }
  }

  /** Identify a snapshot: extract → pgvector HNSW cosine match (FR-FRS-04) → auto-assign or queue. */
  async recognize(eventId: string | undefined, image: Buffer) {
    const prisma = this.requireDb();
    const faces = await this.extract(image);
    const best = faces.sort((a, b) => b.qualityScore - a.qualityScore)[0];
    if (!best) throw new UnprocessableEntityException('no face detected in snapshot');
    const snapshotPath = await this.saveSnapshot(image);
    const cropPath = await this.saveCrop(best.thumbnail);
    const eid = eventId ?? randomUUID();

    const match = await this.matchBest(best.embedding);

    if (match && match.similarity >= MATCH_THRESHOLD) {
      const row = await prisma.faceRecognition.create({
        data: { eventId: eid, profileId: match.profile_id, similarity: match.similarity, snapshotPath, cropPath },
      });
      const profile = await prisma.faceProfile.findUnique({ where: { id: match.profile_id } });
      await this.updateVisitorHistory(match.profile_id);
      if (profile) await this.events?.applyIdentityTier(eid, profile.identityTier).catch(() => null);
      void this.emitRecognition({ id: row.id, eventId: eid, profileId: match.profile_id, similarity: match.similarity, status: 'assigned' });
      return { status: 'assigned', recognitionId: row.id, profileId: match.profile_id, similarity: match.similarity };
    }
    const row = await prisma.faceRecognition.create({
      data: { eventId: eid, profileId: null, similarity: match?.similarity ?? null, snapshotPath, cropPath },
    });
    void this.emitRecognition({ id: row.id, eventId: eid, profileId: null, similarity: match?.similarity ?? null, status: 'unassigned' });
    return { status: 'unassigned', recognitionId: row.id, profileId: null, similarity: match?.similarity ?? null };
  }

  /** Re-run matching for a site's unassigned queue (sentinel/commands/face_reindex). */
  async reindexSite(siteId: string): Promise<{ siteId: string; examined: number; assigned: number }> {
    if (!this.tenants) return await this.reindexSiteInner(siteId);
    return await this.tenants.transact(siteId, () => this.reindexSiteInner(siteId));
  }

  private async reindexSiteInner(siteId: string): Promise<{ siteId: string; examined: number; assigned: number }> {
    const prisma = this.requireDb();
    const queue = await this.unassignedRows(siteId);
    let assigned = 0;
    for (const rec of queue) {
      if (!rec.snapshotPath) continue;
      let image: Buffer;
      try {
        image = await readFile(rec.snapshotPath);
      } catch {
        continue;
      }
      let faces: ExtractedFace[];
      try {
        faces = await this.extract(image);
      } catch {
        continue;
      }
      const best = faces.sort((a, b) => b.qualityScore - a.qualityScore)[0];
      if (!best) continue;
      const match = await this.matchBest(best.embedding);
      if (match && match.similarity >= MATCH_THRESHOLD) {
        await prisma.faceRecognition.update({ where: { id: rec.id }, data: { profileId: match.profile_id, similarity: match.similarity } }).catch(() => null);
        await this.updateVisitorHistory(match.profile_id);
        assigned += 1;
      } else {
        await prisma.faceRecognition.update({ where: { id: rec.id }, data: { similarity: match?.similarity ?? null } }).catch(() => null);
      }
    }
    return { siteId, examined: queue.length, assigned };
  }

  async assign(recognitionId: string, profileId: string, siteId?: string) {
    const prisma = this.requireDb();
    await this.checkProfileSite(profileId, siteId);
    try {
      const row = await prisma.faceRecognition.update({ where: { id: recognitionId }, data: { profileId } });
      await this.updateVisitorHistory(profileId);
      const profile = await prisma.faceProfile.findUnique({ where: { id: profileId } });
      if (profile) await this.events?.applyIdentityTier(row.eventId, profile.identityTier).catch(() => null);
      void this.emitRecognition({ id: row.id, eventId: row.eventId, profileId, similarity: row.similarity, status: 'assigned' });
      return row;
    } catch {
      return null;
    }
  }

  async reject(recognitionId: string) {
    const prisma = this.requireDb();
    const row = await prisma.faceRecognition.findUnique({ where: { id: recognitionId } });
    if (row?.snapshotPath) await unlink(row.snapshotPath).catch(() => null);
    if (row?.cropPath) await unlink(row.cropPath).catch(() => null);
    await prisma.faceRecognition.delete({ where: { id: recognitionId } }).catch(() => null);
    return { id: recognitionId, deleted: true };
  }

  /** Visitor history per identity (FR-FRS-06): first/last seen + visit count. */
  async history(profileId: string, siteId?: string) {
    const prisma = this.requireDb();
    if (!isUuid(profileId)) return null;
    await this.checkProfileSite(profileId, siteId);
    const profile = await prisma.faceProfile.findUnique({ where: { id: profileId } });
    if (!profile) return null;
    const recent = await prisma.faceRecognition.findMany({ where: { profileId }, orderBy: { createdAt: 'desc' }, take: 50 });
    return { ...profile, recent: recent.map((r) => this.publicRow(r)) };
  }

  private async updateVisitorHistory(profileId: string): Promise<void> {
    if (!this.prisma) return;
    const agg = await this.prisma.faceRecognition.aggregate({
      where: { profileId },
      _count: true,
      _min: { createdAt: true },
      _max: { createdAt: true },
    });
    await this.prisma.faceProfile.update({
      where: { id: profileId },
      data: { firstSeen: agg._min.createdAt, lastSeen: agg._max.createdAt, visitCount: agg._count },
    }).catch((err: Error) => this.log.error(`visitor history: ${err.message}`));
  }
}

class CreateProfileDto {
  @IsString() name!: string;
  @IsString() @IsOptional() role?: string;
  @IsString() @IsOptional() siteId?: string;
  @IsString() @IsOptional() notes?: string;
}

class AssignDto {
  @IsString() profileId!: string;
}

class PromoteDto {
  @IsString() name!: string;
  @IsString() @IsOptional() role?: string;
}

@Controller('faces')
export class FacesController {
  constructor(
    private readonly faces: FacesService,
    private readonly audit: AuditService,
  ) {}

  @Get('profiles') profiles(@SiteId() siteId: string) {
    return this.faces.listProfiles(siteId);
  }

  @Post('profiles')
  @RequireCapability('faces.manage')
  async createProfile(@SiteId() siteId: string, @Body() dto: CreateProfileDto) {
    const profile = await this.faces.createProfile(dto, siteId);
    this.audit.record('face_profile.enroll', 'face_profile', undefined, siteId);
    return profile;
  }

  @Put('profiles/:id')
  @RequireCapability('faces.manage')
  updateProfile(@SiteId() siteId: string, @Param('id') id: string, @Body() dto: Partial<CreateProfileDto>) {
    return this.faces.updateProfile(id, dto, siteId);
  }

  @Delete('profiles/:id')
  @RequireCapability('faces.manage')
  deleteProfile(@SiteId() siteId: string, @Param('id') id: string) {
    return this.faces.deleteProfile(id, siteId);
  }

  @Post('profiles/:id/enroll')
  @RequireCapability('faces.manage')
  @UseInterceptors(FileInterceptor('image'))
  enroll(@SiteId() siteId: string, @Param('id') id: string, @UploadedFile() file?: { buffer: Buffer }) {
    if (!file) throw new UnprocessableEntityException('multipart field "image" is required');
    const res = this.faces.enroll(id, file.buffer);
    this.audit.record('face_profile.enroll', 'face_profile', undefined, siteId);
    return res;
  }

  @Get('profiles/:id/history') history(@SiteId() siteId: string, @Param('id') id: string) {
    return this.faces.history(id, siteId);
  }

  @Get('unassigned') unassigned(@SiteId() siteId: string) {
    return this.faces.unassigned(siteId);
  }

  @Get('recognitions/:id/photo')
  async photo(@SiteId() siteId: string, @Param('id') id: string, @Res() res: Response) {
    const { data, contentType } = await this.faces.photo(id, siteId);
    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.send(data);
  }

  @Post('recognitions/:id/promote')
  @RequireCapability('faces.manage')
  async promote(@SiteId() siteId: string, @Param('id') id: string, @Body() dto: PromoteDto) {
    const profile = await this.faces.promote(id, dto, siteId);
    this.audit.record('face_profile.promote', 'face_profile', undefined, siteId);
    return profile;
  }

  @Post('recognitions')
  @UseInterceptors(FileInterceptor('image'))
  recognize(@Body() body: { eventId?: string }, @UploadedFile() file?: { buffer: Buffer }) {
    if (!file) throw new UnprocessableEntityException('multipart field "image" is required');
    return this.faces.recognize(body?.eventId, file.buffer);
  }

  @Post('recognitions/:id/assign')
  @RequireCapability('faces.manage')
  async assign(@SiteId() siteId: string, @Param('id') id: string, @Body() dto: AssignDto) {
    const row = await this.faces.assign(id, dto.profileId, siteId);
    this.audit.record('face.assign', 'face_recognition', undefined, siteId);
    return row;
  }

  @Post('recognitions/:id/reject')
  @RequireCapability('faces.manage')
  async reject(@SiteId() siteId: string, @Param('id') id: string) {
    const res = await this.faces.reject(id);
    this.audit.record('face.reject', 'face_recognition', undefined, siteId);
    return res;
  }

  @Post('reindex')
  @RequireCapability('faces.manage')
  async reindex(@SiteId() siteId: string) {
    const cmd = { site_id: siteId, at: new Date().toISOString() };
    this.audit.record('face.reindex', 'face_recognition', undefined, siteId);
    if (process.env.SKIP_MQTT === '1') return { ...await this.faces.reindexSite(siteId), via: 'inline' };
    publishSite(siteId, ['commands', 'face_reindex'], cmd);
    return { siteId, via: 'mqtt', published: true };
  }
}

@Module({ imports: [DbModule, AuditModule, RealtimeModule, EventsModule, TenantModule], controllers: [FacesController], providers: [FacesService], exports: [FacesService] })
export class FacesModule {}
