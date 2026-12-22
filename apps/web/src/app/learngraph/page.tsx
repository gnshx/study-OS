import type { Metadata } from 'next';
import { LearnGraphClient } from '@/components/learngraph/learngraph-client';

export const metadata: Metadata = {
  title: 'LearnGraph — StudyOS',
  description: 'Evidence-based concept mastery tracking across study topics.',
};

export default function LearnGraphPage() {
  return <LearnGraphClient />;
}
