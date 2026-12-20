import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import {
  type BlockCreate,
  BlockCreateSchema,
  type Connection,
  type ConnectionAction,
  ConnectionActionSchema,
  type ConnectionCreate,
  ConnectionCreateSchema,
  ConnectionStatusSchema,
  type DiscoverQuery,
  DiscoverQuerySchema,
  type PublicProfileProjection,
  UuidSchema,
  z,
} from '@studyos/contracts';
import type { Request, Response } from 'express';
import type { Actor } from '../auth/auth.types.js';
import { AppError } from '../common/app-error.js';
import { extractIdempotencyKey, IdempotencyService } from '../common/idempotency.service.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import {
  type BlockView,
  ConnectionsService,
  type ConnectionWithPeer,
} from './connections.service.js';

const ConnectionsListQuerySchema = z.object({
  status: ConnectionStatusSchema.optional(),
  direction: z.enum(['incoming', 'sent', 'all']).default('all'),
});
type ConnectionsListQuery = z.infer<typeof ConnectionsListQuerySchema>;

function requireActor(req: Request): Actor {
  if (!req.actor) {
    throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
  }
  return req.actor;
}

@Controller('discover')
export class DiscoverController {
  public constructor(
    @Inject(ConnectionsService) private readonly connectionsService: ConnectionsService,
  ) {}

  @Get()
  public async discover(
    @Req() req: Request,
    @Query(new ZodValidationPipe(DiscoverQuerySchema)) query: DiscoverQuery,
  ): Promise<{ data: PublicProfileProjection[]; nextCursor: string | null }> {
    const actor = requireActor(req);
    return this.connectionsService.discoverProfiles(actor.userId, query);
  }
}

@Controller('connections')
export class ConnectionsController {
  public constructor(
    @Inject(ConnectionsService) private readonly connectionsService: ConnectionsService,
    @Inject(IdempotencyService) private readonly idempotency: IdempotencyService,
  ) {}

  @Get()
  public async listConnections(
    @Req() req: Request,
    @Query(new ZodValidationPipe(ConnectionsListQuerySchema)) query: ConnectionsListQuery,
  ): Promise<{ data: ConnectionWithPeer[] }> {
    const actor = requireActor(req);
    return this.connectionsService.listConnections(actor.userId, query);
  }

  @Post()
  @HttpCode(201)
  public async createConnection(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Body(new ZodValidationPipe(ConnectionCreateSchema)) body: ConnectionCreate,
  ): Promise<Connection> {
    const actor = requireActor(req);
    const key = extractIdempotencyKey(req);
    const outcome = await this.idempotency.execute({
      actorId: actor.userId,
      operation: 'connections.create',
      key,
      requestPayload: body,
      successStatus: 201,
      res,
      handler: () => this.connectionsService.createConnection(actor.userId, body),
    });
    return outcome.body;
  }

  @Post(':id/actions')
  @HttpCode(200)
  public async performAction(
    @Req() req: Request,
    @Param('id', new ZodValidationPipe(UuidSchema)) connectionId: string,
    @Body(new ZodValidationPipe(ConnectionActionSchema)) body: ConnectionAction,
  ): Promise<ConnectionWithPeer> {
    const actor = requireActor(req);
    return this.connectionsService.performConnectionAction(actor.userId, connectionId, body);
  }
}

@Controller('blocks')
export class BlocksController {
  public constructor(
    @Inject(ConnectionsService) private readonly connectionsService: ConnectionsService,
  ) {}

  @Get()
  public async listBlocks(@Req() req: Request): Promise<{ data: BlockView[] }> {
    const actor = requireActor(req);
    return this.connectionsService.listBlocks(actor.userId);
  }

  @Post()
  @HttpCode(200)
  public async blockUser(
    @Req() req: Request,
    @Body(new ZodValidationPipe(BlockCreateSchema)) body: BlockCreate,
  ): Promise<{ ok: true }> {
    const actor = requireActor(req);
    return this.connectionsService.blockUser(actor.userId, body.targetUserId);
  }

  @Delete(':userId')
  @HttpCode(200)
  public async unblockUser(
    @Req() req: Request,
    @Param('userId', new ZodValidationPipe(UuidSchema)) targetUserId: string,
  ): Promise<{ ok: true }> {
    const actor = requireActor(req);
    return this.connectionsService.unblockUser(actor.userId, targetUserId);
  }
}
