import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import {
  type Channel,
  type InviteCreate,
  InviteCreateSchema,
  type JoinRequestAction,
  JoinRequestActionSchema,
  MemberRoleSchema,
  PaginationQuerySchema,
  type Space,
  type SpaceCreate,
  SpaceCreateSchema,
  UuidSchema,
  z,
} from '@studyos/contracts';
import type { Request, Response } from 'express';
import type { Actor } from '../auth/auth.types.js';
import { AppError } from '../common/app-error.js';
import { extractIdempotencyKey, IdempotencyService } from '../common/idempotency.service.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import {
  type InviteMetadata,
  type JoinRequestView,
  type MySpaceItem,
  type SpaceMemberPublicView,
  SpacesService,
  type SpaceSummary,
} from './spaces.service.js';

const SpacesListQuerySchema = PaginationQuerySchema.extend({
  tab: z.enum(['mine', 'discover']).default('mine'),
});
type SpacesListQuery = z.infer<typeof SpacesListQuerySchema>;

const JoinSpaceBodySchema = z
  .object({
    token: z.string().trim().min(1).max(256).optional(),
  })
  .strict();
type JoinSpaceBody = z.infer<typeof JoinSpaceBodySchema>;

const JoinRequestsQuerySchema = z.object({
  status: z.enum(['pending', 'approved', 'declined', 'cancelled']).optional(),
});
type JoinRequestsQuery = z.infer<typeof JoinRequestsQuerySchema>;

const MemberUpdateBodySchema = z
  .object({
    role: MemberRoleSchema.optional(),
    status: z.enum(['active', 'removed', 'banned']).optional(),
  })
  .strict();
type MemberUpdateBody = z.infer<typeof MemberUpdateBodySchema>;

const TransferOwnerBodySchema = z
  .object({
    newOwnerUserId: UuidSchema,
  })
  .strict();
type TransferOwnerBody = z.infer<typeof TransferOwnerBodySchema>;

const ChannelCreateBodySchema = z
  .object({
    type: z.enum(['discussion', 'resources']),
    title: z.string().trim().min(1).max(120),
  })
  .strict();
type ChannelCreateBody = z.infer<typeof ChannelCreateBodySchema>;

function requireActor(req: Request): Actor {
  if (!req.actor) {
    throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
  }
  return req.actor;
}

@Controller('spaces')
export class SpacesController {
  public constructor(
    @Inject(SpacesService) private readonly spacesService: SpacesService,
    @Inject(IdempotencyService) private readonly idempotency: IdempotencyService,
  ) {}

  @Get()
  public async listSpaces(
    @Req() req: Request,
    @Query(new ZodValidationPipe(SpacesListQuerySchema)) query: SpacesListQuery,
  ): Promise<{ data: MySpaceItem[] | SpaceSummary[]; nextCursor: string | null }> {
    const actor = requireActor(req);
    return this.spacesService.listSpaces(actor.userId, query.tab, query.limit, query.cursor);
  }

  @Post()
  @HttpCode(201)
  public async createSpace(
    @Req() req: Request,
    @Body(new ZodValidationPipe(SpaceCreateSchema)) body: SpaceCreate,
  ): Promise<{ space: Space; channels: Channel[]; role: string; memberCount: number }> {
    const actor = requireActor(req);
    return this.spacesService.createSpace(actor.userId, body);
  }

  @Get(':id')
  public async getSpace(
    @Req() req: Request,
    @Param('id', new ZodValidationPipe(UuidSchema)) spaceId: string,
  ): Promise<
    | {
        isMember: true;
        space: Space;
        role: string;
        memberCount: number;
        channels: Channel[];
        members: SpaceMemberPublicView[];
      }
    | {
        isMember: false;
        space: SpaceSummary;
      }
  > {
    const actor = requireActor(req);
    return this.spacesService.getSpaceDetail(actor.userId, spaceId);
  }

  @Post(':id/invites')
  @HttpCode(201)
  public async createInvite(
    @Req() req: Request,
    @Param('id', new ZodValidationPipe(UuidSchema)) spaceId: string,
    @Body(new ZodValidationPipe(InviteCreateSchema)) body: InviteCreate,
  ): Promise<{ token: string; invite: InviteMetadata }> {
    const actor = requireActor(req);
    return this.spacesService.createInvite(actor.userId, spaceId, body);
  }

  @Post(':id/join')
  @HttpCode(200)
  public async joinSpace(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Param('id', new ZodValidationPipe(UuidSchema)) spaceId: string,
    @Body(new ZodValidationPipe(JoinSpaceBodySchema)) body: JoinSpaceBody,
  ) {
    const actor = requireActor(req);
    const key = extractIdempotencyKey(req);
    const outcome = await this.idempotency.execute({
      actorId: actor.userId,
      operation: `spaces.join:${spaceId}`,
      key,
      requestPayload: { spaceId, token: body.token ?? null },
      successStatus: 200,
      res,
      handler: () => this.spacesService.joinSpace(actor.userId, spaceId, body.token),
    });
    return outcome.body;
  }

  @Get(':id/join-requests')
  public async listJoinRequests(
    @Req() req: Request,
    @Param('id', new ZodValidationPipe(UuidSchema)) spaceId: string,
    @Query(new ZodValidationPipe(JoinRequestsQuerySchema)) query: JoinRequestsQuery,
  ): Promise<{ data: JoinRequestView[] }> {
    const actor = requireActor(req);
    return this.spacesService.listJoinRequests(actor.userId, spaceId, query.status);
  }

  @Post(':id/join-requests/:requestId/actions')
  @HttpCode(200)
  public async reviewJoinRequest(
    @Req() req: Request,
    @Param('id', new ZodValidationPipe(UuidSchema)) spaceId: string,
    @Param('requestId', new ZodValidationPipe(UuidSchema)) requestId: string,
    @Body(new ZodValidationPipe(JoinRequestActionSchema)) body: JoinRequestAction,
  ) {
    const actor = requireActor(req);
    return this.spacesService.reviewJoinRequest(actor.userId, spaceId, requestId, body);
  }

  @Patch(':id/members/:userId')
  public async updateMember(
    @Req() req: Request,
    @Param('id', new ZodValidationPipe(UuidSchema)) spaceId: string,
    @Param('userId', new ZodValidationPipe(UuidSchema)) targetUserId: string,
    @Body(new ZodValidationPipe(MemberUpdateBodySchema)) body: MemberUpdateBody,
  ) {
    const actor = requireActor(req);
    return this.spacesService.updateMember(actor.userId, spaceId, targetUserId, body);
  }

  @Post(':id/transfer')
  @HttpCode(200)
  public async transferOwnership(
    @Req() req: Request,
    @Param('id', new ZodValidationPipe(UuidSchema)) spaceId: string,
    @Body(new ZodValidationPipe(TransferOwnerBodySchema)) body: TransferOwnerBody,
  ) {
    const actor = requireActor(req);
    return this.spacesService.transferOwnership(actor.userId, spaceId, body.newOwnerUserId);
  }

  @Post(':id/leave')
  @HttpCode(200)
  public async leaveSpace(
    @Req() req: Request,
    @Param('id', new ZodValidationPipe(UuidSchema)) spaceId: string,
  ) {
    const actor = requireActor(req);
    return this.spacesService.leaveSpace(actor.userId, spaceId);
  }

  @Post(':id/close')
  @HttpCode(200)
  public async closeSpace(
    @Req() req: Request,
    @Param('id', new ZodValidationPipe(UuidSchema)) spaceId: string,
  ): Promise<Space> {
    const actor = requireActor(req);
    return this.spacesService.closeSpace(actor.userId, spaceId);
  }

  @Get(':id/channels')
  public async listChannels(
    @Req() req: Request,
    @Param('id', new ZodValidationPipe(UuidSchema)) spaceId: string,
  ): Promise<{ data: Channel[] }> {
    const actor = requireActor(req);
    return this.spacesService.listChannels(actor.userId, spaceId);
  }

  @Post(':id/channels')
  @HttpCode(201)
  public async createChannel(
    @Req() req: Request,
    @Param('id', new ZodValidationPipe(UuidSchema)) spaceId: string,
    @Body(new ZodValidationPipe(ChannelCreateBodySchema)) body: ChannelCreateBody,
  ): Promise<Channel> {
    const actor = requireActor(req);
    return this.spacesService.createChannel(actor.userId, spaceId, body);
  }
}
