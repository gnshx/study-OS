import type { Metadata } from 'next';
import { HomeClient } from '@/components/home/home-client';

export const metadata: Metadata = {
  title: 'Home — StudyOS',
  description:
    'Your private StudyOS dashboard with profile readiness and personal study goals.',
};

export default function HomePage() {
  return <HomeClient />;
}
