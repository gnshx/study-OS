import type { Metadata } from 'next';
import { BuddyClient } from '@/components/buddy/buddy-client';

export const metadata: Metadata = {
  title: 'StudyBuddy — StudyOS',
  description:
    'Private study guidance with inspectable memory and explicit proposal confirmation.',
};

export default function BuddyPage() {
  return <BuddyClient />;
}
