import type { Metadata } from 'next';
import { LibraryClient } from '@/components/library/library-client';

export const metadata: Metadata = {
  title: 'Library — StudyOS',
  description:
    'Private-by-default PDF documents and study links with copy-on-share support.',
};

export default function LibraryPage() {
  return <LibraryClient />;
}
