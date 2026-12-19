import type { Metadata } from 'next';
import { MissionDetailClient } from '@/components/missions/mission-detail-client';

export const metadata: Metadata = {
  title: 'Mission — StudyOS',
  description:
    'Manage mission milestones, track personal task progress, and start focused study sessions.',
};

export interface MissionDetailPageProps {
  params: Promise<{ id: string }>;
}

export default async function MissionDetailPage({
  params,
}: MissionDetailPageProps) {
  const { id } = await params;
  return <MissionDetailClient missionId={id} />;
}
