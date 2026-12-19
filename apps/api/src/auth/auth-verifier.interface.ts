import { AppError } from '../common/app-error.js';
import type { VerifiedIdentity } from './auth.types.js';

export interface AuthVerifier {
  verify(token: string): Promise<VerifiedIdentity>;
}

export class UnconfiguredOidcAuthVerifier implements AuthVerifier {
  public async verify(_token: string): Promise<VerifiedIdentity> {
    throw new AppError(
      503,
      'SERVICE_UNAVAILABLE',
      'OIDC identity verification is not configured',
    );
  }
}
