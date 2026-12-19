'use client';

import { useQuery } from '@tanstack/react-query';
import { ChatPanel } from '@/components/chat/chat-panel';
import { SESSION_QUERY_KEYS, getMe } from '@/lib/session';
import { SOCIAL_QUERY_KEYS, getSpaceDetail, isSpaceStaff } from '@/lib/social';

export interface SpaceChannelClientProps {
  spaceId: string;
  channelId: string;
}

export function SpaceChannelClient({ spaceId, channelId }: SpaceChannelClientProps) {
  const meQuery = useQuery({
    queryKey: SESSION_QUERY_KEYS.me,
    queryFn: ({ signal }) => getMe(signal),
    retry: false,
  });

  const spaceDetailQuery = useQuery({
    queryKey: SOCIAL_QUERY_KEYS.spaceDetail(spaceId),
    queryFn: ({ signal }) => getSpaceDetail(spaceId, signal),
    enabled: Boolean(meQuery.data),
    retry: false,
  });

  const canModerate = isSpaceStaff(spaceDetailQuery.data?.myRole);
  const matchedChannel = spaceDetailQuery.data?.channels?.find(
    (channel) => channel.id === channelId,
  );
  const heading = matchedChannel?.title
    ? `# ${matchedChannel.title}`
    : 'Space channel';
  const spaceTitle = spaceDetailQuery.data?.space.title;

  return (
    <ChatPanel
      channelId={channelId}
      heading={heading}
      subtitle={
        spaceTitle
          ? `Discussion in ${spaceTitle} with live updates and idempotent delivery.`
          : 'Chronological discussion with live updates and idempotent delivery.'
      }
      backHref={`/spaces/${encodeURIComponent(spaceId)}`}
      backLabel={spaceTitle ? `Back to ${spaceTitle}` : 'Back to space'}
      canModerate={canModerate}
    />
  );
}
