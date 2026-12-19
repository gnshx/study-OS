import type { Metadata } from 'next';
import { Suspense } from 'react';
import { ResourceReaderClient } from '@/components/library/resource-reader-client';

export const metadata: Metadata = {
  title: 'Resource Reader — StudyOS',
  description:
    'Read PDFs or external study links alongside private personal notes.',
};

export interface ResourceDetailPageProps {
  params: Promise<{ id: string }>;
}

export default async function ResourceDetailPage({
  params,
}: ResourceDetailPageProps) {
  const { id } = await params;
  return (
    <Suspense
      fallback={
        <div
          aria-busy="true"
          aria-label="Loading resource reader"
          className="min-h-screen bg-canvas p-8"
        >
          <div className="mx-auto h-64 max-w-[1280px] animate-pulse rounded-[var(--radius-card)] bg-panel-alt" />
        </div>
      }
    >
      <ResourceReaderClient resourceId={id} />
    </Suspense>
  );
}
