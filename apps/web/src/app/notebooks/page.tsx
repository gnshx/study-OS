import type { Metadata } from 'next';
import { NotebooksClient } from '@/components/notebooks/notebooks-client';

export const metadata: Metadata = {
  title: 'Knowledge Notebooks — StudyOS',
  description:
    'Organize ready sources into Knowledge Notebooks for cited, source-grounded Q&A.',
};

export default function NotebooksPage() {
  return <NotebooksClient />;
}
