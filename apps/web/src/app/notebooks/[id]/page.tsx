import type { Metadata } from 'next';
import { NotebookDetailClient } from '@/components/notebooks/notebook-detail-client';

export const metadata: Metadata = {
  title: 'Notebook Q&A — StudyOS',
  description:
    'Ask cited questions grounded in attached notebook sources using local retrieval.',
};

export interface NotebookDetailPageProps {
  params: Promise<{ id: string }>;
}

export default async function NotebookDetailPage({
  params,
}: NotebookDetailPageProps) {
  const { id } = await params;
  return <NotebookDetailClient notebookId={id} />;
}
