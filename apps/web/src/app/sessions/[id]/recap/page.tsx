import type { Metadata } from 'next';
import { SessionRecapClient } from '@/components/focus/session-recap-client';

export const metadata: Metadata = {
  title: 'Session recap — StudyOS',
  description:
    'Review actual focus time and record an optional private reflection.',
};

export interface SessionRecapPageProps {
  params: Promise<{ id: string }>;
}

export default async function SessionRecapPage({
  params,
}: SessionRecapPageProps) {
  const { id } = await params;
  return <SessionRecapClient sessionId={id} />;
}
