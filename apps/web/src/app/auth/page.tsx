import type { Metadata } from 'next';
import { AuthClient } from '@/components/auth/auth-client';

export const metadata: Metadata = {
  title: 'Sign in — StudyOS',
  description:
    'Sign in to StudyOS with adult (18+) attestation and terms acceptance.',
};

export default function AuthPage() {
  return <AuthClient />;
}
