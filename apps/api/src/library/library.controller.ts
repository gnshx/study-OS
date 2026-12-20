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
  Query,
  Req,
  Res,
} from '@nestjs/common';
import {
  type PrivateNoteCreate,
  PrivateNoteCreateSchema,
  type Resource,
  ResourceLifecycleSchema,
  type ResourceLinkCreate,
  ResourceLinkCreateSchema,
  type ResourceUploadRequest,
  ResourceUploadRequestSchema,
  ScopeSchema,
  type ShareResource,
  ShareResourceSchema,
  UuidSchema,
  z,
} from '@studyos/contracts';
import type { Request, Response } from 'express';
import type { Actor } from '../auth/auth.types.js';
import { AppError } from '../common/app-error.js';
import { extractIdempotencyKey, IdempotencyService } from '../common/idempotency.service.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import {
  type CompleteUploadResponse,
  LibraryService,
  type PrivateNotePatch,
  PrivateNotePatchSchema,
  type PrivateNoteView,
  type ResourceDetail,
  type UploadInitResponse,
} from './library.service.js';

const ResourceListQuerySchema = z.object({
  scope: ScopeSchema.optional(),
  spaceId: UuidSchema.optional(),
  lifecycle: ResourceLifecycleSchema.optional(),
});
type ResourceListQuery = z.infer<typeof ResourceListQuerySchema>;

function requireActor(req: Request): Actor {
  if (!req.actor) {
    throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
  }
  return req.actor;
}

@Controller('resources')
export class LibraryController {
  public constructor(
    @Inject(LibraryService) private readonly libraryService: LibraryService,
    @Inject(IdempotencyService) private readonly idempotency: IdempotencyService,
  ) {}

  @Post('uploads')
  @HttpCode(201)
  public async initUpload(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Body(new ZodValidationPipe(ResourceUploadRequestSchema)) body: ResourceUploadRequest,
  ): Promise<UploadInitResponse> {
    const actor = requireActor(req);
    const key = extractIdempotencyKey(req);
    const outcome = await this.idempotency.execute({
      actorId: actor.userId,
      operation: 'resources.uploads',
      key,
      requestPayload: body,
      successStatus: 201,
      res,
      handler: () => this.libraryService.initUpload(actor.userId, body),
    });
    return outcome.body;
  }

  @Post('links')
  @HttpCode(201)
  public async createLink(
    @Req() req: Request,
    @Body(new ZodValidationPipe(ResourceLinkCreateSchema)) body: ResourceLinkCreate,
  ): Promise<Resource> {
    const actor = requireActor(req);
    return this.libraryService.createLink(actor.userId, body);
  }

  @Get()
  public async listResources(
    @Req() req: Request,
    @Query(new ZodValidationPipe(ResourceListQuerySchema)) query: ResourceListQuery,
  ): Promise<{ data: ResourceDetail[] }> {
    const actor = requireActor(req);
    return this.libraryService.listResources(actor.userId, query);
  }

  @Get(':id')
  public async getResource(
    @Req() req: Request,
    @Param('id', new ZodValidationPipe(UuidSchema)) resourceId: string,
  ): Promise<ResourceDetail> {
    const actor = requireActor(req);
    return this.libraryService.getResource(actor.userId, resourceId);
  }

  @Post(':id/complete-upload')
  @HttpCode(200)
  public async completeUpload(
    @Req() req: Request,
    @Param('id', new ZodValidationPipe(UuidSchema)) resourceId: string,
  ): Promise<CompleteUploadResponse> {
    const actor = requireActor(req);
    return this.libraryService.completeUpload(actor.userId, resourceId);
  }

  @Post(':id/read-url')
  @HttpCode(200)
  public async createReadUrl(
    @Req() req: Request,
    @Param('id', new ZodValidationPipe(UuidSchema)) resourceId: string,
  ): Promise<{ url: string; expiresInSeconds: number }> {
    const actor = requireActor(req);
    return this.libraryService.createReadUrl(actor.userId, resourceId);
  }

  @Post(':id/share')
  @HttpCode(201)
  public async shareResource(
    @Req() req: Request,
    @Param('id', new ZodValidationPipe(UuidSchema)) resourceId: string,
    @Body(new ZodValidationPipe(ShareResourceSchema)) body: ShareResource,
  ): Promise<ResourceDetail> {
    const actor = requireActor(req);
    return this.libraryService.shareResource(actor.userId, resourceId, body);
  }

  @Delete(':id')
  public async deleteResource(
    @Req() req: Request,
    @Param('id', new ZodValidationPipe(UuidSchema)) resourceId: string,
  ): Promise<{ id: string; lifecycle: 'deleted'; deletedAt: string }> {
    const actor = requireActor(req);
    return this.libraryService.deleteResource(actor.userId, resourceId);
  }

  @Get(':id/notes')
  public async listNotes(
    @Req() req: Request,
    @Param('id', new ZodValidationPipe(UuidSchema)) resourceId: string,
  ): Promise<{ data: PrivateNoteView[] }> {
    const actor = requireActor(req);
    return this.libraryService.listNotes(actor.userId, resourceId);
  }

  @Post(':id/notes')
  @HttpCode(201)
  public async createNote(
    @Req() req: Request,
    @Param('id', new ZodValidationPipe(UuidSchema)) resourceId: string,
    @Body(new ZodValidationPipe(PrivateNoteCreateSchema)) body: PrivateNoteCreate,
  ): Promise<PrivateNoteView> {
    const actor = requireActor(req);
    return this.libraryService.createNote(actor.userId, resourceId, body);
  }
}

@Controller('notes')
export class NotesController {
  public constructor(@Inject(LibraryService) private readonly libraryService: LibraryService) {}

  @Patch(':id')
  public async updateNote(
    @Req() req: Request,
    @Param('id', new ZodValidationPipe(UuidSchema)) noteId: string,
    @Body(new ZodValidationPipe(PrivateNotePatchSchema)) body: PrivateNotePatch,
  ): Promise<PrivateNoteView> {
    const actor = requireActor(req);
    return this.libraryService.updateNote(actor.userId, noteId, body);
  }

  @Delete(':id')
  public async deleteNote(
    @Req() req: Request,
    @Param('id', new ZodValidationPipe(UuidSchema)) noteId: string,
  ): Promise<{ id: string; deleted: true }> {
    const actor = requireActor(req);
    return this.libraryService.deleteNote(actor.userId, noteId);
  }
}
