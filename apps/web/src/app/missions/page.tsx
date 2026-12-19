import type { Metadata } from 'next';
import { MissionsClient } from '@/components/missions/missions-client';

export const metadata: Metadata = {
  title: 'Missions — StudyOS',
  description:
    'Browse and create Learning Missions with milestones, required tasks, and focus sessions.',
};

export default function MissionsPage() {
  return <MissionsClient />;
}
