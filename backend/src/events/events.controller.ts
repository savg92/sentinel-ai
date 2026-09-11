import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { EventsService } from './events.service';

@Controller('events')
export class EventsController {
  constructor(private readonly events: EventsService) {}

  @Get()
  list(
    @Query('camera') camera?: string,
    @Query('threatScoreMin') threatScoreMin?: string,
    @Query('dateFrom') from?: string,
    @Query('dateTo') to?: string,
  ) {
    return this.events.list({ camera, threatScoreMin: threatScoreMin ? Number(threatScoreMin) : undefined, from, to });
  }

  @Get(':id') get(@Param('id') id: string) { return this.events.get(id); }

  @Post(':id/bookmark') bookmark(@Param('id') id: string, @Body() body: { note?: string }) {
    return this.events.bookmark(id, body?.note);
  }
}
