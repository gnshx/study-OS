import { Body, Controller, Get, HttpCode, Inject, Post, Req, Res } from '@nestjs/common';
import type { ApiEnv } from '@studyos/config';
import {
  type AuthBootstrapRequest,
  AuthBootstrapRequestSchema,
  type AuthBootstrapResponse,
} from '@studyos/contracts';
import type { Request, Response } from 'express';
import { AppError } from '../common/app-error.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { API_ENV } from '../config/tokens.js';
import {
  type DevTokenRequest,
  DevTokenRequestSchema,
} from '../me/profile-mappers.js';
import { Public } from './auth.guard.js';
import { AuthService } from './auth.service.js';

function extractBootstrapToken(
  body: AuthBootstrapRequest,
  req: Pick<Request, 'headers' | 'cookies'>,
  sessionCookieName: string,
): string {
  if (typeof body.identityToken === 'string' && body.identityToken.trim().length > 0) {
    return body.identityToken.trim();
  }

  const authorization = req.headers.authorization;
  if (authorization !== undefined) {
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
    return token.trim();
  }

  const cookies = req.cookies as Record<string, unknown> | undefined;
  const cookieToken = cookies?.[sessionCookieName];
  if (typeof cookieToken === 'string' && cookieToken.trim().length > 0) {
    return cookieToken.trim();
  }

  throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
}

@Controller('auth')
export class AuthController {
  public constructor(
    @Inject(AuthService) private readonly authService: AuthService,
    @Inject(API_ENV) private readonly env: ApiEnv,
  ) {}

  @Public()
  @Get('mode')
  public getMode(): { authMode: 'dev_fixture' | 'oidc' } {
    return this.authService.getAuthMode();
  }

  @Public()
  @Post('dev-token')
  @HttpCode(200)
  public issueDevToken(
    @Body(new ZodValidationPipe(DevTokenRequestSchema)) body: DevTokenRequest,
  ): { identityToken: string; expiresInSeconds: number } {
    return this.authService.issueDevToken(body);
  }

  @Public()
  @Post('bootstrap')
  @HttpCode(200)
  public async bootstrap(
    @Body(new ZodValidationPipe(AuthBootstrapRequestSchema)) body: AuthBootstrapRequest,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthBootstrapResponse> {
    const identityToken = extractBootstrapToken(body, req, this.env.SESSION_COOKIE_NAME);
    return this.authService.bootstrap(identityToken, body, res);
  }

  @Public()
  @Post('logout')
  @HttpCode(200)
  public logout(@Res({ passthrough: true }) res: Response): { ok: true } {
    return this.authService.logout(res);
  }
}
