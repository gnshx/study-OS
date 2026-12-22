import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Req } from '@nestjs/common';
import { UuidSchema } from '@studyos/contracts';
import type { Request } from 'express';
import type { Actor } from '../auth/auth.types.js';
import { AppError } from '../common/app-error.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import {
  type CreateStudyArtifact,
  CreateStudyArtifactSchema,
  type FlashcardReviewView,
  StudioService,
  type StudyArtifactView,
  type SubmitFlashcardReview,
  SubmitFlashcardReviewSchema,
} from './studio.service.js';

function requireActor(req: Request): Actor {
  if (!req.actor) {
    throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
  }
  return req.actor;
}

@Controller('notebooks/:notebookId/artifacts')
export class NotebookArtifactsController {
  public constructor(@Inject(StudioService) private readonly studioService: StudioService) {}

  @Get()
  public async listArtifacts(
    @Req() req: Request,
    @Param('notebookId', new ZodValidationPipe(UuidSchema)) notebookId: string,
  ): Promise<{ data: StudyArtifactView[] }> {
    const actor = requireActor(req);
    return this.studioService.listArtifacts(actor.userId, notebookId);
  }

  @Post()
  @HttpCode(201)
  public async generateArtifact(
    @Req() req: Request,
    @Param('notebookId', new ZodValidationPipe(UuidSchema)) notebookId: string,
    @Body(new ZodValidationPipe(CreateStudyArtifactSchema)) body: CreateStudyArtifact,
  ): Promise<StudyArtifactView> {
    const actor = requireActor(req);
    return this.studioService.generateArtifact(actor.userId, notebookId, body);
  }
}

@Controller('artifacts')
export class ArtifactsController {
  public constructor(@Inject(StudioService) private readonly studioService: StudioService) {}

  @Delete(':id')
  @HttpCode(200)
  public async deleteArtifact(
    @Req() req: Request,
    @Param('id', new ZodValidationPipe(UuidSchema)) artifactId: string,
  ): Promise<{ ok: true; id: string }> {
    const actor = requireActor(req);
    return this.studioService.deleteArtifact(actor.userId, artifactId);
  }

  @Get(':id/reviews')
  public async listReviews(
    @Req() req: Request,
    @Param('id', new ZodValidationPipe(UuidSchema)) artifactId: string,
  ): Promise<{ data: FlashcardReviewView[] }> {
    const actor = requireActor(req);
    return this.studioService.listReviews(actor.userId, artifactId);
  }

  @Post(':id/reviews')
  @HttpCode(200)
  public async submitReview(
    @Req() req: Request,
    @Param('id', new ZodValidationPipe(UuidSchema)) artifactId: string,
    @Body(new ZodValidationPipe(SubmitFlashcardReviewSchema)) body: SubmitFlashcardReview,
  ): Promise<FlashcardReviewView> {
    const actor = requireActor(req);
    return this.studioService.submitReview(actor.userId, artifactId, body);
  }
}
