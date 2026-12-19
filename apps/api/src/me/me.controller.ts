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
  Req,
  Res,
} from '@nestjs/common';
import type { ApiEnv } from '@studyos/config';
import {
  type DataRequest,
  type DataRequestCreate,
  DataRequestCreateSchema,
  type Goal,
  type PreferencesUpdate,
  PreferencesUpdateSchema,
  type ProfileUpdate,
  ProfileUpdateSchema,
  UuidSchema,
} from '@studyos/contracts';
import type { Request, Response } from 'express';
import { clearAuthCookies } from '../auth/auth.service.js';
import type { Actor } from '../auth/auth.types.js';
import { AppError } from '../common/app-error.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { API_ENV } from '../config/tokens.js';
import {
  type MeResponse,
  MeService,
  type PreferencesUpdateResponse,
} from './me.service.js';
import { type GoalCreateInput, GoalCreateSchema } from './profile-mappers.js';

function requireActor(req: Request): Actor {
  if (!req.actor) {
    throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
  }
  return req.actor;
}

@Controller('me')
export class MeController {
  public constructor(
    @Inject(MeService) private readonly meService: MeService,
    @Inject(API_ENV) private readonly env: ApiEnv,
  ) {}

  @Get()
  public async getMe(@Req() req: Request): Promise<MeResponse> {
    const actor = requireActor(req);
    return this.meService.getMe(actor.userId);
  }

  @Patch('profile')
  public async updateProfile(
    @Req() req: Request,
    @Body(new ZodValidationPipe(ProfileUpdateSchema)) body: ProfileUpdate,
  ): Promise<MeResponse> {
    const actor = requireActor(req);
    return this.meService.updateProfile(actor.userId, body);
  }

  @Post('goals')
  @HttpCode(201)
  public async addGoal(
    @Req() req: Request,
    @Body(new ZodValidationPipe(GoalCreateSchema)) body: GoalCreateInput,
  ): Promise<Goal> {
    const actor = requireActor(req);
    return this.meService.addGoal(actor.userId, body);
  }

  @Delete('goals/:id')
  @HttpCode(200)
  public async deleteGoal(
    @Req() req: Request,
    @Param('id', new ZodValidationPipe(UuidSchema)) goalId: string,
  ): Promise<{ ok: true }> {
    const actor = requireActor(req);
    return this.meService.deleteGoal(actor.userId, goalId);
  }

  @Patch('preferences')
  public async updatePreferences(
    @Req() req: Request,
    @Body(new ZodValidationPipe(PreferencesUpdateSchema)) body: PreferencesUpdate,
  ): Promise<PreferencesUpdateResponse> {
    const actor = requireActor(req);
    return this.meService.updatePreferences(actor.userId, body);
  }

  @Post('data-requests')
  @HttpCode(202)
  public async createDataRequest(
    @Req() req: Request,
    @Body(new ZodValidationPipe(DataRequestCreateSchema)) body: DataRequestCreate,
    @Res({ passthrough: true }) res: Response,
  ): Promise<DataRequest> {
    const actor = requireActor(req);
    const dataRequest = await this.meService.createDataRequest(actor.userId, body, req.requestId);
    if (body.type === 'delete') {
      clearAuthCookies(res, this.env);
    }
    return dataRequest;
  }
}
