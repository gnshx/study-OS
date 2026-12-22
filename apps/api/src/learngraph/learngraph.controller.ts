import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Req } from '@nestjs/common';
import { UuidSchema } from '@studyos/contracts';
import type { Request } from 'express';
import type { Actor } from '../auth/auth.types.js';
import { AppError } from '../common/app-error.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import {
  LearnGraphService,
  type RecordConceptEvidence,
  RecordConceptEvidenceSchema,
} from './learngraph.service.js';

function requireActor(req: Request): Actor {
  if (!req.actor) {
    throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
  }
  return req.actor;
}

@Controller('learngraph')
export class LearnGraphController {
  public constructor(
    @Inject(LearnGraphService) private readonly learnGraphService: LearnGraphService,
  ) {}

  @Get()
  public async getLearnGraph(@Req() req: Request) {
    const actor = requireActor(req);
    return this.learnGraphService.getLearnGraph(actor.userId);
  }

  @Post('evidence')
  @HttpCode(200)
  public async recordEvidence(
    @Req() req: Request,
    @Body(new ZodValidationPipe(RecordConceptEvidenceSchema)) body: RecordConceptEvidence,
  ) {
    const actor = requireActor(req);
    return this.learnGraphService.recordEvidence(actor.userId, body);
  }

  @Delete(':id')
  @HttpCode(200)
  public async deleteConcept(
    @Req() req: Request,
    @Param('id', new ZodValidationPipe(UuidSchema)) conceptId: string,
  ) {
    const actor = requireActor(req);
    return this.learnGraphService.deleteConcept(actor.userId, conceptId);
  }
}
