import { IsoDateTimeSchema, UuidSchema } from './common.js';
import { z } from './zod.js';

export const TermsVersionSchema = z.string().trim().min(1).max(64);
export type TermsVersion = z.infer<typeof TermsVersionSchema>;

export const UserStatusSchema = z
  .enum(['active', 'suspended', 'deleting', 'deleted'])
  .openapi('UserStatus');
export type UserStatus = z.infer<typeof UserStatusSchema>;

export const UserRoleSchema = z.enum(['user', 'moderator', 'admin']).openapi('UserRole');
export type UserRole = z.infer<typeof UserRoleSchema>;

export const AuthBootstrapRequestSchema = z
  .object({
    identityToken: z.string().trim().min(1).max(4096).optional(),
    adultAttested: z.literal(true, {
      errorMap: () => ({ message: 'Adult (18+) attestation is required' }),
    }),
    termsVersion: TermsVersionSchema,
  })
  .strict()
  .openapi('AuthBootstrapRequest');
export type AuthBootstrapRequest = z.infer<typeof AuthBootstrapRequestSchema>;

export const SessionUserSchema = z
  .object({
    id: UuidSchema,
    email: z.string().email().nullable(),
    emailVerified: z.boolean(),
    status: UserStatusSchema,
    role: UserRoleSchema,
    onboardingComplete: z.boolean(),
    adultAttestedAt: IsoDateTimeSchema,
    termsVersion: TermsVersionSchema,
    termsAcceptedAt: IsoDateTimeSchema,
    createdAt: IsoDateTimeSchema,
  })
  .strict()
  .openapi('SessionUser');
export type SessionUser = z.infer<typeof SessionUserSchema>;

export const AuthBootstrapResponseSchema = z
  .object({
    user: SessionUserSchema,
    onboardingRequired: z.boolean(),
    csrfToken: z.string().min(1).max(256).optional(),
  })
  .strict()
  .openapi('AuthBootstrapResponse');
export type AuthBootstrapResponse = z.infer<typeof AuthBootstrapResponseSchema>;

export const DataRequestTypeSchema = z.enum(['export', 'delete']).openapi('DataRequestType');
export type DataRequestType = z.infer<typeof DataRequestTypeSchema>;

export const DataRequestStateSchema = z
  .enum(['pending', 'processing', 'complete', 'failed'])
  .openapi('DataRequestState');
export type DataRequestState = z.infer<typeof DataRequestStateSchema>;

export const DataRequestCreateSchema = z
  .object({
    type: DataRequestTypeSchema,
    confirm: z.literal(true, {
      errorMap: () => ({ message: 'Explicit confirmation is required' }),
    }),
    reason: z.string().trim().max(500).optional(),
  })
  .strict()
  .openapi('DataRequestCreate');
export type DataRequestCreate = z.infer<typeof DataRequestCreateSchema>;

export const DataRequestSchema = z
  .object({
    id: UuidSchema,
    userId: UuidSchema,
    type: DataRequestTypeSchema,
    state: DataRequestStateSchema,
    requestedAt: IsoDateTimeSchema,
    completionAt: IsoDateTimeSchema.nullable(),
    expiresAt: IsoDateTimeSchema.nullable(),
  })
  .strict()
  .openapi('DataRequest');
export type DataRequest = z.infer<typeof DataRequestSchema>;
