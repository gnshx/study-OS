import {
  AppealCreateSchema,
  IsoDateTimeSchema,
  ModerationActionSchema,
  ReportCreateSchema,
  ReportStatusSchema,
  ReportTargetTypeSchema,
  UuidSchema,
  type AppealCreate,
  type ModerationAction,
  type ReportCreate,
  type ReportStatus,
} from '@studyos/contracts';
import { z } from 'zod';
import { apiFetch } from './api-client';
import { getSessionCsrfToken } from './session';

export const ReportSummarySchema = z.object({
  id: UuidSchema,
  reporterId: UuidSchema,
  targetType: ReportTargetTypeSchema,
  targetId: UuidSchema,
  reason: z.string(),
  contextNote: z.string().nullable(),
  status: ReportStatusSchema,
  assignedTo: UuidSchema.nullable(),
  resolutionReason: z.string().nullable(),
  reviewedAt: IsoDateTimeSchema.nullable(),
  createdAt: IsoDateTimeSchema,
  updatedAt: IsoDateTimeSchema,
  minimalEvidence: z.record(z.string(), z.unknown()),
});
export type ReportSummary = z.infer<typeof ReportSummarySchema>;

export const AppealItemSchema = z.object({
  id: UuidSchema,
  requesterId: UuidSchema,
  actionId: UuidSchema,
  explanation: z.string(),
  state: z.enum(['pending', 'reviewed']),
  resolution: z.string().nullable(),
  reviewerId: UuidSchema.nullable(),
  createdAt: IsoDateTimeSchema,
  updatedAt: IsoDateTimeSchema,
});
export type AppealItem = z.infer<typeof AppealItemSchema>;

export async function submitReport(input: ReportCreate, csrfToken?: string) {
  const valid = ReportCreateSchema.parse(input);
  return apiFetch('/api/v1/reports', {
    method: 'POST',
    body: valid,
    csrfToken: csrfToken ?? getSessionCsrfToken(),
    schema: z.object({ id: UuidSchema, status: ReportStatusSchema, createdAt: IsoDateTimeSchema }),
  });
}

export async function listAdminReports(status?: ReportStatus) {
  const qs = status ? `?status=${encodeURIComponent(status)}` : '';
  return apiFetch(`/api/v1/admin/reports${qs}`, {
    schema: z.object({ data: z.array(ReportSummarySchema) }),
  });
}

export async function actOnReport(reportId: string, input: ModerationAction, csrfToken?: string) {
  const valid = ModerationActionSchema.parse(input);
  return apiFetch(`/api/v1/admin/reports/${encodeURIComponent(reportId)}/actions`, {
    method: 'POST',
    body: valid,
    csrfToken: csrfToken ?? getSessionCsrfToken(),
    schema: z.object({
      actionId: UuidSchema,
      reportId: UuidSchema,
      actionType: z.string(),
      status: ReportStatusSchema,
    }),
  });
}

export async function listAdminAppeals() {
  return apiFetch('/api/v1/admin/appeals', {
    schema: z.object({ data: z.array(AppealItemSchema) }),
  });
}

export async function reviewAppeal(appealId: string, resolution: string, csrfToken?: string) {
  return apiFetch(`/api/v1/admin/appeals/${encodeURIComponent(appealId)}/review`, {
    method: 'POST',
    body: { resolution },
    csrfToken: csrfToken ?? getSessionCsrfToken(),
    schema: AppealItemSchema,
  });
}

export async function submitAppeal(input: AppealCreate, csrfToken?: string) {
  const valid = AppealCreateSchema.parse(input);
  return apiFetch('/api/v1/appeals', {
    method: 'POST',
    body: valid,
    csrfToken: csrfToken ?? getSessionCsrfToken(),
    schema: AppealItemSchema,
  });
}
