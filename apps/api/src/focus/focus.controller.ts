import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Put, Query, Req } from '@nestjs/common';
import {
  type FocusSession,
  type FocusSessionAction,
  FocusSessionActionSchema,
  type FocusSessionCreate,
  FocusSessionCreateSchema,
  type FocusSessionState,
  FocusSessionStateSchema,
  UuidSchema,
  z,
} from '@studyos/contracts';
import type { Request } from 'express';
import type { Actor } from '../auth/auth.types.js';
import { AppError } from '../common/app-error.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import {
  type FocusParticipantView,
  type FocusReflectionApiInput,
  FocusReflectionApiSchema,
  FocusService,
  type FocusSessionDetail,
  type SessionLinkedResourceSummary,
} from './focus.service.js';

const AttachSessionResourceBodySchema = z
  .object({
    resourceId: UuidSchema,
  })
  .strict();

const SessionListQuerySchema = z.object({
  state: FocusSessionStateSchema.optional(),
});

type SessionListQuery = z.infer<typeof SessionListQuerySchema>;

function requireActor(req: Request): Actor {
  if (!req.actor) {
    throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
  }
  return req.actor;
}

@Controller('sessions')
export class FocusController {
  public constructor(@Inject(FocusService) private readonly focusService: FocusService) {}

  @Get()
  public async listSessions(
    @Req() req: Request,
    @Query(new ZodValidationPipe(SessionListQuerySchema)) query: SessionListQuery,
  ): Promise<{ data: FocusSession[]; serverTime: string }> {
    const actor = requireActor(req);
    const stateFilter: FocusSessionState | undefined = query.state;
    return this.focusService.listSessions(actor.userId, stateFilter);
  }

  @Post()
  @HttpCode(201)
  public async createSession(
    @Req() req: Request,
    @Body(new ZodValidationPipe(FocusSessionCreateSchema)) body: FocusSessionCreate,
  ): Promise<FocusSession> {
    const actor = requireActor(req);
    return this.focusService.createSession(actor.userId, body);
  }

  @Get(':id')
  public async getSession(
    @Req() req: Request,
    @Param('id', new ZodValidationPipe(UuidSchema)) sessionId: string,
  ): Promise<FocusSessionDetail> {
    const actor = requireActor(req);
    return this.focusService.getSessionDetail(actor.userId, sessionId);
  }

  @Post(':id/actions')
  @HttpCode(200)
  public async applyAction(
    @Req() req: Request,
    @Param('id', new ZodValidationPipe(UuidSchema)) sessionId: string,
    @Body(new ZodValidationPipe(FocusSessionActionSchema)) body: FocusSessionAction,
  ): Promise<FocusSession> {
    const actor = requireActor(req);
    return this.focusService.applyAction(actor.userId, sessionId, body);
  }

  @Post(':id/join')
  @HttpCode(200)
  public async joinSession(
    @Req() req: Request,
    @Param('id', new ZodValidationPipe(UuidSchema)) sessionId: string,
  ): Promise<FocusParticipantView> {
    const actor = requireActor(req);
    return this.focusService.joinSession(actor.userId, sessionId);
  }

  @Post(':id/leave')
  @HttpCode(200)
  public async leaveSession(
    @Req() req: Request,
    @Param('id', new ZodValidationPipe(UuidSchema)) sessionId: string,
  ): Promise<FocusParticipantView> {
    const actor = requireActor(req);
    return this.focusService.leaveSession(actor.userId, sessionId);
  }

  @Put(':id/reflection')
  public async putReflection(
    @Req() req: Request,
    @Param('id', new ZodValidationPipe(UuidSchema)) sessionId: string,
    @Body(new ZodValidationPipe(FocusReflectionApiSchema)) body: FocusReflectionApiInput,
  ): Promise<FocusParticipantView> {
    const actor = requireActor(req);
    return this.focusService.putReflection(actor.userId, sessionId, body);
  }

  @Post(':id/resources')
  @HttpCode(201)
  public async attachResource(
    @Req() req: Request,
    @Param('id', new ZodValidationPipe(UuidSchema)) sessionId: string,
    @Body(new ZodValidationPipe(AttachSessionResourceBodySchema))
    body: z.infer<typeof AttachSessionResourceBodySchema>,
  ): Promise<{ sessionId: string; resource: SessionLinkedResourceSummary }> {
    const actor = requireActor(req);
    return this.focusService.attachSessionResource(actor.userId, sessionId, body.resourceId);
  }

  @Delete(':id/resources/:resourceId')
  @HttpCode(200)
  public async detachResource(
    @Req() req: Request,
    @Param('id', new ZodValidationPipe(UuidSchema)) sessionId: string,
    @Param('resourceId', new ZodValidationPipe(UuidSchema)) resourceId: string,
  ): Promise<{ ok: true; sessionId: string; resourceId: string }> {
    const actor = requireActor(req);
    return this.focusService.detachSessionResource(actor.userId, sessionId, resourceId);
  }
}
