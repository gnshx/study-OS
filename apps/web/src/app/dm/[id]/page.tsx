import { ChatPanel } from '@/components/chat/chat-panel';

export default async function DirectMessagePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return (
    <ChatPanel
      channelId={id}
      heading="Direct message"
      subtitle="Private study conversation between accepted connections."
      backHref="/connections"
      backLabel="Back to connections"
      disconnectedNotice="This direct message is unavailable because the connection is disconnected or blocked."
    />
  );
}
