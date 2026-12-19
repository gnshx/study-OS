import type { UserRole, UserStatus } from '@studyos/contracts';

export interface VerifiedIdentity {
  issuer: string;
  subject: string;
  email: string | null;
  emailVerified: boolean;
}

export interface Actor {
  userId: string;
  issuer: string;
  subject: string;
  email: string | null;
  status: UserStatus;
  role: UserRole;
}

declare global {
  namespace Express {
    interface Request {
      actor?: Actor;
    }
  }
}
