import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Patch, Post, Put, Req } from '@nestjs/common';
import {
  type Milestone,
  type MilestoneCreate,
  MilestoneCreateSchema,
  type Mission,
  type MissionCreate,
  MissionCreateSchema,
  type Task,
  type TaskCreate,
  TaskCreateSchema,
  type TaskProgressUpdate,
  TaskProgressUpdateSchema,
  UuidSchema,
  z,
} from '@studyos/contracts';
import type { Request } from 'express';
import type { Actor } from '../auth/auth.types.js';
import { AppError } from '../common/app-error.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import {
  type LinkedResourceSummary,
  type MissionDetail,
  type MissionPatch,
  MissionPatchSchema,
  MissionsService,
  type MissionSummary,
  type TaskProgressRecord,
} from './missions.service.js';

const AttachResourceBodySchema = z
  .object({
    resourceId: UuidSchema,
  })
  .strict();

function requireActor(req: Request): Actor {
  if (!req.actor) {
    throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
  }
  return req.actor;
}

@Controller('missions')
export class MissionsController {
  public constructor(@Inject(MissionsService) private readonly missionsService: MissionsService) {}

  @Get()
  public async listMissions(@Req() req: Request): Promise<{ data: MissionSummary[] }> {
    const actor = requireActor(req);
    return this.missionsService.listMissions(actor.userId);
  }

  @Post()
  @HttpCode(201)
  public async createMission(
    @Req() req: Request,
    @Body(new ZodValidationPipe(MissionCreateSchema)) body: MissionCreate,
  ): Promise<Mission> {
    const actor = requireActor(req);
    return this.missionsService.createMission(actor.userId, body);
  }

  @Get(':id')
  public async getMission(
    @Req() req: Request,
    @Param('id', new ZodValidationPipe(UuidSchema)) missionId: string,
  ): Promise<MissionDetail> {
    const actor = requireActor(req);
    return this.missionsService.getMissionDetail(actor.userId, missionId);
  }

  @Patch(':id')
  public async updateMission(
    @Req() req: Request,
    @Param('id', new ZodValidationPipe(UuidSchema)) missionId: string,
    @Body(new ZodValidationPipe(MissionPatchSchema)) body: MissionPatch,
  ): Promise<Mission> {
    const actor = requireActor(req);
    return this.missionsService.updateMission(actor.userId, missionId, body);
  }

  @Post(':id/milestones')
  @HttpCode(201)
  public async createMilestone(
    @Req() req: Request,
    @Param('id', new ZodValidationPipe(UuidSchema)) missionId: string,
    @Body(new ZodValidationPipe(MilestoneCreateSchema)) body: MilestoneCreate,
  ): Promise<Milestone> {
    const actor = requireActor(req);
    return this.missionsService.createMilestone(actor.userId, missionId, body);
  }

  @Post(':id/join')
  @HttpCode(200)
  public async joinMission(
    @Req() req: Request,
    @Param('id', new ZodValidationPipe(UuidSchema)) missionId: string,
  ): Promise<{ missionId: string; userId: string; status: 'active'; joined: true }> {
    const actor = requireActor(req);
    return this.missionsService.joinMission(actor.userId, missionId);
  }

  @Post(':id/leave')
  @HttpCode(200)
  public async leaveMission(
    @Req() req: Request,
    @Param('id', new ZodValidationPipe(UuidSchema)) missionId: string,
  ): Promise<{ missionId: string; userId: string; status: 'left'; left: true }> {
    const actor = requireActor(req);
    return this.missionsService.leaveMission(actor.userId, missionId);
  }

  @Post(':id/resources')
  @HttpCode(201)
  public async attachResource(
    @Req() req: Request,
    @Param('id', new ZodValidationPipe(UuidSchema)) missionId: string,
    @Body(new ZodValidationPipe(AttachResourceBodySchema)) body: z.infer<typeof AttachResourceBodySchema>,
  ): Promise<{ missionId: string; resource: LinkedResourceSummary }> {
    const actor = requireActor(req);
    return this.missionsService.attachMissionResource(actor.userId, missionId, body.resourceId);
  }

  @Delete(':id/resources/:resourceId')
  @HttpCode(200)
  public async detachResource(
    @Req() req: Request,
    @Param('id', new ZodValidationPipe(UuidSchema)) missionId: string,
    @Param('resourceId', new ZodValidationPipe(UuidSchema)) resourceId: string,
  ): Promise<{ ok: true; missionId: string; resourceId: string }> {
    const actor = requireActor(req);
    return this.missionsService.detachMissionResource(actor.userId, missionId, resourceId);
  }
}

@Controller('milestones')
export class MilestonesController {
  public constructor(@Inject(MissionsService) private readonly missionsService: MissionsService) {}

  @Post(':id/tasks')
  @HttpCode(201)
  public async createTask(
    @Req() req: Request,
    @Param('id', new ZodValidationPipe(UuidSchema)) milestoneId: string,
    @Body(new ZodValidationPipe(TaskCreateSchema)) body: TaskCreate,
  ): Promise<Task> {
    const actor = requireActor(req);
    return this.missionsService.createTask(actor.userId, milestoneId, body);
  }
}

@Controller('tasks')
export class TasksController {
  public constructor(@Inject(MissionsService) private readonly missionsService: MissionsService) {}

  @Put(':id/progress')
  public async updateProgress(
    @Req() req: Request,
    @Param('id', new ZodValidationPipe(UuidSchema)) taskId: string,
    @Body(new ZodValidationPipe(TaskProgressUpdateSchema)) body: TaskProgressUpdate,
  ): Promise<TaskProgressRecord> {
    const actor = requireActor(req);
    return this.missionsService.updateTaskProgress(actor.userId, taskId, body);
  }
}
