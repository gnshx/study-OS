import type { Metadata } from 'next';
import { ResearchClient } from '@/components/research/research-client';

export const metadata: Metadata = {
  title: 'ResearchHub — StudyOS',
  description: 'Structured literature matrix, hypotheses, and experiment tracking.',
};

export default function ResearchPage() {
  return <ResearchClient />;
}
