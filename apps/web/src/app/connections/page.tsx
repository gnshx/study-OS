import type { Metadata } from 'next';
import { ConnectionsClient } from '@/components/social/connections-client';

export const metadata: Metadata = {
  title: 'Connections — StudyOS',
  description:
    'Manage incoming, sent, and accepted study partner connections and your blocked list.',
};

export default function ConnectionsPage() {
  return <ConnectionsClient />;
}
