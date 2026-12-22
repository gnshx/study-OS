import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Patch, Post, Req } from '@nestjs/common';
import { UuidSchema } from '@studyos/contracts';
import type { Request } from 'express';
import type { Actor } from '../auth/auth.types.js';
import { AppError } from '../common/app-error.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import {
  type ResearchExperimentCreate,
  ResearchExperimentCreateSchema,
  type ResearchHypothesisCreate,
  ResearchHypothesisCreateSchema,
  type ResearchHypothesisPatch,
  ResearchHypothesisPatchSchema,
  type ResearchPaperCreate,
  ResearchPaperCreateSchema,
  type ResearchProjectCreate,
  ResearchProjectCreateSchema,
  ResearchService,
} from './research.service.js';

function requireActor(req: Request): Actor {
  if (!req.actor) {
    throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
  }
  return req.actor;
}

@Controller('research/projects')
export class ResearchController {
  public constructor(@Inject(ResearchService) private readonly researchService: ResearchService) {}

  @Get()
  public async listProjects(@Req() req: Request) {
    const actor = requireActor(req);
    return this.researchService.listProjects(actor.userId);
  }

  @Post()
  @HttpCode(201)
  public async createProject(
    @Req() req: Request,
    @Body(new ZodValidationPipe(ResearchProjectCreateSchema)) body: ResearchProjectCreate,
  ) {
    const actor = requireActor(req);
    return this.researchService.createProject(actor.userId, body);
  }

  @Get(':id')
  public async getProject(
    @Req() req: Request,
    @Param('id', new ZodValidationPipe(UuidSchema)) projectId: string,
  ) {
    const actor = requireActor(req);
    return this.researchService.getProjectDetail(actor.userId, projectId);
  }

  @Delete(':id')
  @HttpCode(200)
  public async deleteProject(
    @Req() req: Request,
    @Param('id', new ZodValidationPipe(UuidSchema)) projectId: string,
  ) {
    const actor = requireActor(req);
    return this.researchService.deleteProject(actor.userId, projectId);
  }

  @Post(':id/papers')
  @HttpCode(201)
  public async addPaper(
    @Req() req: Request,
    @Param('id', new ZodValidationPipe(UuidSchema)) projectId: string,
    @Body(new ZodValidationPipe(ResearchPaperCreateSchema)) body: ResearchPaperCreate,
  ) {
    const actor = requireActor(req);
    return this.researchService.addPaper(actor.userId, projectId, body);
  }

  @Delete(':id/papers/:paperId')
  @HttpCode(200)
  public async deletePaper(
    @Req() req: Request,
    @Param('id', new ZodValidationPipe(UuidSchema)) projectId: string,
    @Param('paperId', new ZodValidationPipe(UuidSchema)) paperId: string,
  ) {
    const actor = requireActor(req);
    return this.researchService.deletePaper(actor.userId, projectId, paperId);
  }

  @Post(':id/hypotheses')
  @HttpCode(201)
  public async addHypothesis(
    @Req() req: Request,
    @Param('id', new ZodValidationPipe(UuidSchema)) projectId: string,
    @Body(new ZodValidationPipe(ResearchHypothesisCreateSchema)) body: ResearchHypothesisCreate,
  ) {
    const actor = requireActor(req);
    return this.researchService.addHypothesis(actor.userId, projectId, body);
  }

  @Patch(':id/hypotheses/:hypId')
  public async updateHypothesis(
    @Req() req: Request,
    @Param('id', new ZodValidationPipe(UuidSchema)) projectId: string,
    @Param('hypId', new ZodValidationPipe(UuidSchema)) hypId: string,
    @Body(new ZodValidationPipe(ResearchHypothesisPatchSchema)) body: ResearchHypothesisPatch,
  ) {
    const actor = requireActor(req);
    return this.researchService.updateHypothesis(actor.userId, projectId, hypId, body);
  }

  @Post(':id/experiments')
  @HttpCode(201)
  public async addExperiment(
    @Req() req: Request,
    @Param('id', new ZodValidationPipe(UuidSchema)) projectId: string,
    @Body(new ZodValidationPipe(ResearchExperimentCreateSchema)) body: ResearchExperimentCreate,
  ) {
    const actor = requireActor(req);
    return this.researchService.addExperiment(actor.userId, projectId, body);
  }
}
