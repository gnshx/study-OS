import type { Metadata } from 'next';
import { OnboardingClient } from '@/components/onboarding/onboarding-client';

export const metadata: Metadata = {
  title: 'Profile setup — StudyOS',
  description:
    'Configure your display name, study topics, timezone, and privacy default.',
};

export default function OnboardingPage() {
  return <OnboardingClient />;
}
