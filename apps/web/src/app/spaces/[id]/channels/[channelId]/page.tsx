import { ChatPanel } from '@/components/chat/chat-panel';

export default async function SpaceChannelPage({
  params,
}: {
  params: Promise<{ id: string; channelId: string }>;
}) {
  const { id, channelId } = await params;
  return (
    <ChatPanel
      channelId={channelId}
      heading="Space channel"
      subtitle="Chronological discussion with live updates and idempotent delivery."
      backHref={`/spaces/${encodeURIComponent(id)}`}
      backLabel="Back to space"
    />
  );
}
