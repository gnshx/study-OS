import { SpaceChannelClient } from '@/components/spaces/space-channel-client';

export default async function SpaceChannelPage({
  params,
}: {
  params: Promise<{ id: string; channelId: string }>;
}) {
  const { id, channelId } = await params;
  return <SpaceChannelClient spaceId={id} channelId={channelId} />;
}
