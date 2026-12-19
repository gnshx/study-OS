import { Body, Controller, Get, HttpCode, Inject, Param, Post, Put, Req } from '@nestjs/common';
import {
  type AiMessageCreate,
  AiMessageCreateSchema,
  type AiThreadCreate,
  AiThreadCreateSchema,
  UuidSchema,
} from '@studyos/contracts';
import type { Request } from 'express';
import type { Actor } from '../auth/auth.types.js';
import { AppError } from '../common/app-error.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import {
  type AiMessageAnswerResponse,
  AiService,
  type AiThreadView,
  type NotebookCreateApi,
  NotebookCreateApiSchema,
  type NotebookDetail,
  type NotebookResourcesPut,
  NotebookResourcesPutSchema,
  type NotebookView,
  type ThreadMessageView,
} from './ai.service.js';

function requireActor(req: Request): Actor {
  if (!req.actor) {
    throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
  }
  return req.actor;
}

@Controller('notebooks')
export class NotebooksController {
  public constructor(@Inject(AiService) private readonly aiService: AiService) {}

  @Get()
  public async listNotebooks(@Req() req: Request): Promise<{ data: NotebookView[] }> {
    const actor = requireActor(req);
    return this.aiService.listNotebooks(actor.userId);
  }

  @Post()
  @HttpCode(201)
  public async createNotebook(
    @Req() req: Request,
    @Body(new ZodValidationPipe(NotebookCreateApiSchema)) body: NotebookCreateApi,
  ): Promise<NotebookView> {
    const actor = requireActor(req);
    return this.aiService.createNotebook(actor.userId, body);
  }

  @Get(':id')
  public async getNotebook(
    @Req() req: Request,
    @Param('id', new ZodValidationPipe(UuidSchema)) notebookId: string,
  ): Promise<NotebookDetail> {
    const actor = requireActor(req);
    return this.aiService.getNotebookDetail(actor.userId, notebookId);
  }

  @Put(':id/resources')
  public async setNotebookResources(
    @Req() req: Request,
    @Param('id', new ZodValidationPipe(UuidSchema)) notebookId: string,
    @Body(new ZodValidationPipe(NotebookResourcesPutSchema)) body: NotebookResourcesPut,
  ): Promise<NotebookDetail> {
    const actor = requireActor(req);
    return this.aiService.setNotebookResources(actor.userId, notebookId, body);
  }

  @Post(':id/threads')
  @HttpCode(201)
  public async createThread(
    @Req() req: Request,
    @Param('id', new ZodValidationPipe(UuidSchema)) notebookId: string,
    @Body(new ZodValidationPipe(AiThreadCreateSchema)) body: AiThreadCreate,
  ): Promise<AiThreadView> {
    const actor = requireActor(req);
    return this.aiService.createThread(actor.userId, notebookId, body);
  }
}

@Controller('threads')
export class ThreadsController {
  public constructor(@Inject(AiService) private readonly aiService: AiService) {}

  @Get(':id/messages')
  public async listMessages(
    @Req() req: Request,
    @Param('id', new ZodValidationPipe(UuidSchema)) threadId: string,
  ): Promise<{ data: ThreadMessageView[] }> {
    const actor = requireActor(req);
    return this.aiService.listThreadMessages(actor.userId, threadId);
  }

  @Post(':id/messages')
  @HttpCode(201)
  public async postMessage(
    @Req() req: Request,
    @Param('id', new ZodValidationPipe(UuidSchema)) threadId: string,
    @Body(new ZodValidationPipe(AiMessageCreateSchema)) body: AiMessageCreate,
  ): Promise<AiMessageAnswerResponse> {
    const actor = requireActor(req);
    return this.aiService.postThreadMessage(actor.userId, threadId, body);
  }
}
