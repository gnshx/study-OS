import {
  AppealCreateSchema,
  DataRequestSchema,
  IsoDateTimeSchema,
  ModerationActionSchema,
  ReportCreateSchema,
  ReportStatusSchema,
  ReportTargetTypeSchema,
  UuidSchema,
  type AppealCreate,
  type ModerationAction,
  type ReportCreate,
  type ReportReason,
  type ReportStatus,
} from '@studyos/contracts';
import { z } from 'zod';
import { apiFetch } from './api-client';
import { getSessionCsrfToken } from './session';

export const SAFETY_QUERY_KEYS = {
  myAppeals: ['appeals', 'mine'] as const,
  myDataRequests: ['me', 'data-requests'] as const,
};

export const REPORT_REASON_LABELS: Record<ReportReason, string> = {
  harassment: 'Harassment or abusive behavior',
  spam: 'Spam or unwanted solicitation',
  inappropriate_content: 'Inappropriate content',
  safety_concern: 'Safety concern',
  impersonation: 'Impersonation',
  copyright: 'Copyright issue',
  other: 'Other',
};

export const AppealResolutionSchema = z
  .string()
  .trim()
  .min(5, 'Resolution must be at least 5 characters.')
  .max(1000, 'Resolution must be 1000 characters or fewer.');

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
  const validReportId = UuidSchema.parse(reportId);
  const valid = ModerationActionSchema.parse(input);
  return apiFetch(`/api/v1/admin/reports/${encodeURIComponent(validReportId)}/actions`, {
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
  const validAppealId = UuidSchema.parse(appealId);
  const validResolution = AppealResolutionSchema.parse(resolution);
  return apiFetch(`/api/v1/admin/appeals/${encodeURIComponent(validAppealId)}/review`, {
    method: 'POST',
    body: { resolution: validResolution },
    csrfToken: csrfToken ?? getSessionCsrfToken(),
    schema: AppealItemSchema,
  });
}

export async function listMyAppeals(signal?: AbortSignal) {
  return apiFetch('/api/v1/appeals/mine', {
    schema: z.object({ data: z.array(AppealItemSchema) }),
    signal,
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

export async function listMyDataRequests(signal?: AbortSignal) {
  return apiFetch('/api/v1/me/data-requests', {
    schema: z.object({ data: z.array(DataRequestSchema) }),
    signal,
  });
}

export async function downloadDataExport(
  dataRequestId: string,
  csrfToken?: string,
  signal?: AbortSignal,
) {
  const validRequestId = UuidSchema.parse(dataRequestId);
  return apiFetch(`/api/v1/me/data-requests/${encodeURIComponent(validRequestId)}/export`, {
    method: 'POST',
    csrfToken: csrfToken ?? getSessionCsrfToken(),
    schema: z.record(z.string(), z.unknown()),
    signal,
  });
}
