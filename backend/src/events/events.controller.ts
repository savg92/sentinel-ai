import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { RulesService } from '../rules/rules.module';
import { SiteId } from '../tenant/site-id';
import { EventsService } from './events.service';

@Controller('events')
export class EventsController {
  constructor(
    private readonly events: EventsService,
    private readonly rules: RulesService,
  ) {}

  @Get()
  list(
    @SiteId() siteId: string,
    @Query('camera') camera?: string,
    @Query('zone') zone?: string,
    @Query('faceProfileId') faceProfileId?: string,
    @Query('threatScoreMin') threatScoreMin?: string,
    @Query('dateFrom') from?: string,
    @Query('dateTo') to?: string,
  ) {
    return this.events.list({ camera, zone, faceProfileId, threatScoreMin: threatScoreMin ? Number(threatScoreMin) : undefined, from, to, siteId });
  }

  @Get(':id')
  async get(@SiteId() siteId: string, @Param('id') id: string) {
    const event = await this.events.get(id, siteId);
    if (!event) return null;
    // Detailed payload: snapshot/timeline metadata + behavior flags + threat breakdown (06-api-spec §1.5).
    // Use the resolved UUID: callers may pass a Frigate event id, which is not a UUID
    // and would make the behavior/rule-match queries fail.
    return {
      ...event,
      behavior: await this.events.getBehavior(event.eventId),
      ruleMatches: await this.rules.matchesFor(event.eventId),
    };
  }

  @Post(':id/bookmark') bookmark(@SiteId() siteId: string, @Param('id') id: string, @Body() body: { note?: string }) {
    return this.events.bookmark(id, body?.note, siteId);
  }
}
