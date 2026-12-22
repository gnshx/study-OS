import type { Metadata } from 'next';
import { RadarClient } from '@/components/radar/radar-client';

export const metadata: Metadata = {
  title: 'Study Radar & Skill Exchange — StudyOS',
  description: 'Opt-in live study beacons and peer skill exchange listings.',
};

export default function RadarPage() {
  return <RadarClient />;
}
