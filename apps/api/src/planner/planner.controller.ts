import { Controller, Get, Inject, Query, Req } from '@nestjs/common';
import { type PlannerQuery, PlannerQuerySchema } from '@studyos/contracts';
import type { Request } from 'express';
import type { Actor } from '../auth/auth.types.js';
import { AppError } from '../common/app-error.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { type PlannerResponse, PlannerService } from './planner.service.js';

function requireActor(req: Request): Actor {
  if (!req.actor) {
    throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
  }
  return req.actor;
}

@Controller('planner')
export class PlannerController {
  public constructor(@Inject(PlannerService) private readonly plannerService: PlannerService) {}

  @Get()
  public async getPlanner(
    @Req() req: Request,
    @Query(new ZodValidationPipe(PlannerQuerySchema)) query: PlannerQuery,
  ): Promise<PlannerResponse> {
    const actor = requireActor(req);
    return this.plannerService.getPlanner(actor.userId, query);
  }
}
