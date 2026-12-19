import type { Metadata } from 'next';
import { FocusWorkspaceClient } from '@/components/focus/focus-workspace-client';

export const metadata: Metadata = {
  title: 'Focus workspace — StudyOS',
  description:
    'Distraction-free FocusOS timer calibrated against the StudyOS server clock.',
};

export interface FocusPageProps {
  params: Promise<{ id: string }>;
}

export default async function FocusPage({ params }: FocusPageProps) {
  const { id } = await params;
  return <FocusWorkspaceClient sessionId={id} />;
}
