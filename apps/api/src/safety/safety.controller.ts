import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query, Req } from '@nestjs/common';
import {
  type AppealCreate,
  AppealCreateSchema,
  type ModerationAction,
  ModerationActionSchema,
  type ReportCreate,
  ReportCreateSchema,
  ReportStatusSchema,
  UuidSchema,
  z,
} from '@studyos/contracts';
import type { Request } from 'express';
import type { Actor } from '../auth/auth.types.js';
import { AppError } from '../common/app-error.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { SafetyService } from './safety.service.js';
import { TelemetryService } from './telemetry.service.js';

const ReportListQuerySchema = z.object({
  status: ReportStatusSchema.optional(),
});

const AppealReviewBodySchema = z
  .object({
    resolution: z.string().trim().min(5).max(1000),
  })
  .strict();

const TelemetryEventBodySchema = z
  .object({
    eventType: z.string().trim().min(1).max(100),
    dimensions: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();

function requireActor(req: Request): Actor {
  if (!req.actor) {
    throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
  }
  return req.actor;
}

@Controller('reports')
export class ReportsController {
  public constructor(@Inject(SafetyService) private readonly safetyService: SafetyService) {}

  @Post()
  @HttpCode(201)
  public async createReport(
    @Req() req: Request,
    @Body(new ZodValidationPipe(ReportCreateSchema)) body: ReportCreate,
  ) {
    const actor = requireActor(req);
    return this.safetyService.createReport(actor, body, req.requestId);
  }
}

@Controller('admin')
export class AdminModerationController {
  public constructor(@Inject(SafetyService) private readonly safetyService: SafetyService) {}

  @Get('reports')
  public async listReports(
    @Req() req: Request,
    @Query(new ZodValidationPipe(ReportListQuerySchema)) query: z.infer<typeof ReportListQuerySchema>,
  ) {
    const actor = requireActor(req);
    return this.safetyService.listAdminReports(actor, query.status);
  }

  @Post('reports/:id/actions')
  @HttpCode(200)
  public async actOnReport(
    @Req() req: Request,
    @Param('id', new ZodValidationPipe(UuidSchema)) reportId: string,
    @Body(new ZodValidationPipe(ModerationActionSchema)) body: ModerationAction,
  ) {
    const actor = requireActor(req);
    return this.safetyService.applyModerationAction(actor, reportId, body, req.requestId);
  }

  @Get('appeals')
  public async listAppeals(@Req() req: Request) {
    const actor = requireActor(req);
    return this.safetyService.listAdminAppeals(actor);
  }

  @Post('appeals/:id/review')
  @HttpCode(200)
  public async reviewAppeal(
    @Req() req: Request,
    @Param('id', new ZodValidationPipe(UuidSchema)) appealId: string,
    @Body(new ZodValidationPipe(AppealReviewBodySchema)) body: z.infer<typeof AppealReviewBodySchema>,
  ) {
    const actor = requireActor(req);
    return this.safetyService.reviewAppeal(actor, appealId, body.resolution, req.requestId);
  }
}

@Controller('appeals')
export class AppealsController {
  public constructor(@Inject(SafetyService) private readonly safetyService: SafetyService) {}

  @Get('mine')
  public async listMine(@Req() req: Request) {
    const actor = requireActor(req);
    return this.safetyService.listMyAppeals(actor);
  }

  @Post()
  @HttpCode(201)
  public async createAppeal(
    @Req() req: Request,
    @Body(new ZodValidationPipe(AppealCreateSchema)) body: AppealCreate,
  ) {
    const actor = requireActor(req);
    return this.safetyService.createAppeal(actor, body, req.requestId);
  }
}

@Controller('me/data-requests')
export class DataExportController {
  public constructor(@Inject(SafetyService) private readonly safetyService: SafetyService) {}

  @Get()
  public async listMine(@Req() req: Request) {
    const actor = requireActor(req);
    return this.safetyService.listMyDataRequests(actor);
  }

  @Post(':id/export')
  @HttpCode(200)
  public async downloadExport(
    @Req() req: Request,
    @Param('id', new ZodValidationPipe(UuidSchema)) dataRequestId: string,
  ) {
    const actor = requireActor(req);
    return this.safetyService.buildAuthorizedExportBundle(actor, dataRequestId, req.requestId);
  }
}

@Controller('telemetry')
export class TelemetryController {
  public constructor(@Inject(TelemetryService) private readonly telemetry: TelemetryService) {}

  @Post('events')
  @HttpCode(202)
  public async recordEvent(
    @Req() req: Request,
    @Body(new ZodValidationPipe(TelemetryEventBodySchema)) body: z.infer<typeof TelemetryEventBodySchema>,
  ) {
    const actor = requireActor(req);
    return this.telemetry.recordEvent(actor.userId, body.eventType, body.dimensions);
  }
}
