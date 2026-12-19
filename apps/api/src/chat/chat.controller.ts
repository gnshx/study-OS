import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import {
  type MessageCreate,
  MessageCreateSchema,
  type MessageUpdate,
  MessageUpdateSchema,
  type ReadAck,
  ReadAckSchema,
  UuidSchema,
  z,
} from '@studyos/contracts';
import type { Request, Response } from 'express';
import type { Actor } from '../auth/auth.types.js';
import { AppError } from '../common/app-error.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { ChatService, type MessageWithAuthor } from './chat.service.js';

const MessagesQuerySchema = z.object({
  beforeSeq: z.coerce.number().int().min(1).optional(),
  afterSeq: z.coerce.number().int().min(0).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
type MessagesQuery = z.infer<typeof MessagesQuerySchema>;

function requireActor(req: Request): Actor {
  if (!req.actor) {
    throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
  }
  return req.actor;
}

@Controller('channels')
export class ChannelsController {
  public constructor(@Inject(ChatService) private readonly chatService: ChatService) {}

  @Get(':id/messages')
  public async listMessages(
    @Req() req: Request,
    @Param('id', new ZodValidationPipe(UuidSchema)) channelId: string,
    @Query(new ZodValidationPipe(MessagesQuerySchema)) query: MessagesQuery,
  ): Promise<{ data: MessageWithAuthor[]; lastReadSeq: number; highWatermark: number }> {
    const actor = requireActor(req);
    return this.chatService.listMessages(actor.userId, channelId, query);
  }

  @Post(':id/messages')
  public async sendMessage(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Param('id', new ZodValidationPipe(UuidSchema)) channelId: string,
    @Body(new ZodValidationPipe(MessageCreateSchema)) body: MessageCreate,
  ): Promise<MessageWithAuthor> {
    const actor = requireActor(req);
    const { message, replayed } = await this.chatService.sendMessage(actor.userId, channelId, body);
    res.status(replayed ? 200 : 201);
    return message;
  }

  @Put(':id/read')
  @HttpCode(200)
  public async acknowledgeRead(
    @Req() req: Request,
    @Param('id', new ZodValidationPipe(UuidSchema)) channelId: string,
    @Body(new ZodValidationPipe(ReadAckSchema)) body: ReadAck,
  ): Promise<{ lastReadSeq: number }> {
    const actor = requireActor(req);
    return this.chatService.acknowledgeRead(actor.userId, channelId, body);
  }
}

@Controller('messages')
export class MessagesController {
  public constructor(@Inject(ChatService) private readonly chatService: ChatService) {}

  @Patch(':id')
  public async editMessage(
    @Req() req: Request,
    @Param('id', new ZodValidationPipe(UuidSchema)) messageId: string,
    @Body(new ZodValidationPipe(MessageUpdateSchema)) body: MessageUpdate,
  ): Promise<MessageWithAuthor> {
    const actor = requireActor(req);
    return this.chatService.editMessage(actor.userId, messageId, body);
  }

  @Delete(':id')
  public async deleteMessage(
    @Req() req: Request,
    @Param('id', new ZodValidationPipe(UuidSchema)) messageId: string,
  ): Promise<MessageWithAuthor> {
    const actor = requireActor(req);
    return this.chatService.deleteMessage(actor.userId, messageId);
  }
}
