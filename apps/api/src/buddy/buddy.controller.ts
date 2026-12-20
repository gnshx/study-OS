import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Patch, Post, Req, Res } from '@nestjs/common';
import { UuidSchema } from '@studyos/contracts';
import type { Request, Response } from 'express';
import type { Actor } from '../auth/auth.types.js';
import { AppError } from '../common/app-error.js';
import { extractIdempotencyKey, IdempotencyService } from '../common/idempotency.service.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import {
  BuddyMemoryKeySchema,
  type BuddyMemoryListResponse,
  type BuddyMemoryRecord,
  type BuddyMemoryUpsert,
  BuddyMemoryUpsertSchema,
  type BuddyProposalConfirmResponse,
  type BuddyProposalView,
  BuddyService,
  type BuddySuggestionRequest,
  BuddySuggestionRequestSchema,
  type BuddySuggestionResponse,
} from './buddy.service.js';

function requireActor(req: Request): Actor {
  if (!req.actor) {
    throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
  }
  return req.actor;
}

@Controller('buddy')
export class BuddyController {
  public constructor(
    @Inject(BuddyService) private readonly buddyService: BuddyService,
    @Inject(IdempotencyService) private readonly idempotency: IdempotencyService,
  ) {}

  @Get('memory')
  public async getMemory(@Req() req: Request): Promise<BuddyMemoryListResponse> {
    const actor = requireActor(req);
    return this.buddyService.getMemory(actor.userId);
  }

  @Patch('memory/:key')
  public async upsertMemory(
    @Req() req: Request,
    @Param('key', new ZodValidationPipe(BuddyMemoryKeySchema)) key: string,
    @Body(new ZodValidationPipe(BuddyMemoryUpsertSchema)) body: BuddyMemoryUpsert,
  ): Promise<BuddyMemoryRecord> {
    const actor = requireActor(req);
    return this.buddyService.upsertMemory(actor.userId, key, body);
  }

  @Delete('memory/:key')
  public async deleteMemory(
    @Req() req: Request,
    @Param('key', new ZodValidationPipe(BuddyMemoryKeySchema)) key: string,
  ): Promise<{ key: string; deleted: boolean }> {
    const actor = requireActor(req);
    return this.buddyService.deleteMemory(actor.userId, key);
  }

  @Post('suggestions')
  @HttpCode(201)
  public async createSuggestion(
    @Req() req: Request,
    @Body(new ZodValidationPipe(BuddySuggestionRequestSchema)) body: BuddySuggestionRequest,
  ): Promise<BuddySuggestionResponse> {
    const actor = requireActor(req);
    return this.buddyService.createSuggestion(actor.userId, body);
  }

  @Get('proposals')
  public async listProposals(@Req() req: Request): Promise<{ data: BuddyProposalView[] }> {
    const actor = requireActor(req);
    return this.buddyService.listProposals(actor.userId);
  }

  @Post('proposals/:id/confirm')
  @HttpCode(200)
  public async confirmProposal(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Param('id', new ZodValidationPipe(UuidSchema)) proposalId: string,
  ): Promise<BuddyProposalConfirmResponse> {
    const actor = requireActor(req);
    const key = extractIdempotencyKey(req);
    const outcome = await this.idempotency.execute({
      actorId: actor.userId,
      operation: `buddy.confirm:${proposalId}`,
      key,
      requestPayload: { proposalId },
      successStatus: 200,
      res,
      handler: () => this.buddyService.confirmProposal(actor.userId, proposalId),
    });
    return outcome.body;
  }

  @Post('proposals/:id/reject')
  @HttpCode(200)
  public async rejectProposal(
    @Req() req: Request,
    @Param('id', new ZodValidationPipe(UuidSchema)) proposalId: string,
  ): Promise<BuddyProposalView> {
    const actor = requireActor(req);
    return this.buddyService.rejectProposal(actor.userId, proposalId);
  }
}
