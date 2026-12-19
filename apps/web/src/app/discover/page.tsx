import type { Metadata } from 'next';
import { DiscoverClient } from '@/components/social/discover-client';

export const metadata: Metadata = {
  title: 'Discover — StudyOS',
  description:
    'Find opted-in academic study partners with plain match reasons and coarse schedule overlap.',
};

export default function DiscoverPage() {
  return <DiscoverClient />;
}
