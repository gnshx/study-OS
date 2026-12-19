import {
  type CanActivate,
  type ExecutionContext,
  Inject,
  Injectable,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { ApiEnv } from '@studyos/config';
import { UserRoleSchema, UserStatusSchema } from '@studyos/contracts';
import type { Request } from 'express';
import { AppError } from '../common/app-error.js';
import { API_ENV, AUTH_VERIFIER, DATABASE_SERVICE } from '../config/tokens.js';
import type { DatabaseService } from '../database/database.service.js';
import type { AuthVerifier } from './auth-verifier.interface.js';
import type { VerifiedIdentity } from './auth.types.js';
import { assertValidCsrf } from './csrf.js';

export const IS_PUBLIC_KEY = 'studyos:isPublic';

export const Public = (): MethodDecorator & ClassDecorator => SetMetadata(IS_PUBLIC_KEY, true);

interface UserAuthRow {
  id: string;
  external_issuer: string;
  external_subject: string;
  normalized_email: string | null;
  status: string;
  platform_role: string;
}

const FIND_USER_BY_IDENTITY_SQL = `
  SELECT id, external_issuer, external_subject, normalized_email, status, platform_role
  FROM users
  WHERE external_issuer = $1 AND external_subject = $2
  LIMIT 1
`;

type ExtractedCredential = {
  source: 'bearer' | 'cookie';
  token: string;
};

function extractBearerHeader(authorization: unknown): ExtractedCredential | null {
  if (authorization === undefined) {
    return null;
  }
  if (typeof authorization !== 'string') {
    throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
  }
  const parts = authorization.trim().split(' ');
  if (parts.length !== 2) {
    throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
  }
  const [scheme, token] = parts;
  if (!scheme || !token || scheme.toLowerCase() !== 'bearer' || token.trim().length === 0) {
    throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
  }
  return { source: 'bearer', token };
}

function extractCredential(
  req: Pick<Request, 'headers' | 'cookies'>,
  sessionCookieName: string,
): ExtractedCredential {
  const bearer = extractBearerHeader(req.headers.authorization);
  if (bearer !== null) {
    return bearer;
  }

  const cookies = req.cookies as Record<string, unknown> | undefined;
  const cookieToken = cookies?.[sessionCookieName];
  if (typeof cookieToken === 'string' && cookieToken.trim().length > 0) {
    return { source: 'cookie', token: cookieToken.trim() };
  }

  throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
}

@Injectable()
export class AuthGuard implements CanActivate {
  public constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(AUTH_VERIFIER) private readonly verifier: AuthVerifier,
    @Inject(DATABASE_SERVICE) private readonly database: DatabaseService,
    @Inject(API_ENV) private readonly env: ApiEnv,
  ) {}

  public async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) {
      return true;
    }

    const req = context.switchToHttp().getRequest<Request>();
    const credential = extractCredential(req, this.env.SESSION_COOKIE_NAME);

    if (credential.source === 'cookie') {
      assertValidCsrf(req, this.env.CSRF_COOKIE_NAME);
    }

    let identity: VerifiedIdentity;
    try {
      identity = await this.verifier.verify(credential.token);
    } catch (error) {
      if (error instanceof AppError) {
        throw error;
      }
      throw new AppError(401, 'UNAUTHORIZED', 'Invalid or expired authentication token');
    }

    const result = await this.database.query<UserAuthRow>(FIND_USER_BY_IDENTITY_SQL, [
      identity.issuer,
      identity.subject,
    ]);
    const row = result.rows[0];
    if (row === undefined) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication failed');
    }

    const parsedStatus = UserStatusSchema.safeParse(row.status);
    const parsedRole = UserRoleSchema.safeParse(row.platform_role);
    if (!parsedStatus.success || !parsedRole.success) {
      throw new AppError(403, 'FORBIDDEN', 'Account access denied');
    }

    if (parsedStatus.data !== 'active') {
      throw new AppError(403, 'FORBIDDEN', 'Account is not active');
    }

    req.actor = {
      userId: row.id,
      issuer: row.external_issuer,
      subject: row.external_subject,
      email: row.normalized_email,
      status: parsedStatus.data,
      role: parsedRole.data,
    };

    return true;
  }
}
