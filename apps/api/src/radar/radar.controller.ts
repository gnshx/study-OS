import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Put, Query, Req } from '@nestjs/common';
import { UuidSchema, z } from '@studyos/contracts';
import type { Request } from 'express';
import type { Actor } from '../auth/auth.types.js';
import { AppError } from '../common/app-error.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import {
  type RadarPresenceUpsert,
  RadarPresenceUpsertSchema,
  type RadarPresenceView,
  RadarService,
  type SkillEntryView,
  SkillKindSchema,
  type SkillUpsert,
  SkillUpsertSchema,
} from './radar.service.js';

const SkillsQuerySchema = z.object({
  kind: SkillKindSchema.optional(),
  topicSlug: z.string().trim().min(1).max(120).optional(),
});

function requireActor(req: Request): Actor {
  if (!req.actor) {
    throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
  }
  return req.actor;
}

@Controller('radar')
export class RadarController {
  public constructor(@Inject(RadarService) private readonly radarService: RadarService) {}

  @Get()
  public async listRadar(@Req() req: Request): Promise<{ data: RadarPresenceView[] }> {
    const actor = requireActor(req);
    return this.radarService.listRadar(actor.userId);
  }

  @Put('presence')
  @HttpCode(200)
  public async upsertPresence(
    @Req() req: Request,
    @Body(new ZodValidationPipe(RadarPresenceUpsertSchema)) body: RadarPresenceUpsert,
  ): Promise<RadarPresenceView> {
    const actor = requireActor(req);
    return this.radarService.upsertPresence(actor.userId, body);
  }

  @Delete('presence')
  @HttpCode(200)
  public async clearPresence(@Req() req: Request): Promise<{ ok: true }> {
    const actor = requireActor(req);
    return this.radarService.clearPresence(actor.userId);
  }
}

@Controller('skills')
export class SkillsController {
  public constructor(@Inject(RadarService) private readonly radarService: RadarService) {}

  @Get()
  public async listSkills(
    @Req() req: Request,
    @Query(new ZodValidationPipe(SkillsQuerySchema)) query: z.infer<typeof SkillsQuerySchema>,
  ): Promise<{ data: SkillEntryView[] }> {
    const actor = requireActor(req);
    return this.radarService.listSkills(actor.userId, query);
  }

  @Post()
  @HttpCode(201)
  public async upsertSkill(
    @Req() req: Request,
    @Body(new ZodValidationPipe(SkillUpsertSchema)) body: SkillUpsert,
  ): Promise<SkillEntryView> {
    const actor = requireActor(req);
    return this.radarService.upsertSkill(actor.userId, body);
  }

  @Delete(':id')
  @HttpCode(200)
  public async deleteSkill(
    @Req() req: Request,
    @Param('id', new ZodValidationPipe(UuidSchema)) skillId: string,
  ): Promise<{ ok: true; id: string }> {
    const actor = requireActor(req);
    return this.radarService.deleteSkill(actor.userId, skillId);
  }
}
