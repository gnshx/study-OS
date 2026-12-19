'use client';

import type { SpaceJoinPolicy, SpaceVisibility } from '@studyos/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { KeyRound, Plus, Users } from 'lucide-react';
import Link from 'next/link';
import { useId, useState } from 'react';
import { AppShell } from '@/components/shell/app-shell';
import { AuthRequiredCard } from '@/components/shell/auth-required-card';
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  EmptyState,
  ErrorPanel,
} from '@/components/ui';
import { ApiError } from '@/lib/api-client';
import { SESSION_QUERY_KEYS, getMe } from '@/lib/session';
import {
  MEMBER_ROLE_LABELS,
  SOCIAL_QUERY_KEYS,
  SPACE_JOIN_POLICY_LABELS,
  SPACE_VISIBILITY_LABELS,
  createSpace,
  joinSpace,
  listSpaces,
} from '@/lib/social';

export function SpacesClient() {
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<'mine' | 'discover'>('mine');

  const titleId = useId();
  const descId = useId();
  const rulesId = useId();
  const visId = useId();
  const joinId = useId();
  const inviteSpaceId = useId();
  const inviteTokenId = useId();

  const [showCreate, setShowCreate] = useState(false);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [rules, setRules] = useState('');
  const [visibility, setVisibility] = useState<SpaceVisibility>('private');
  const [joinPolicy, setJoinPolicy] = useState<SpaceJoinPolicy>('invite');
  const [formError, setFormError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const [tokenSpaceId, setTokenSpaceId] = useState('');
  const [inviteToken, setInviteToken] = useState('');
  const [joinNotice, setJoinNotice] = useState<string | null>(null);
  const [joinError, setJoinError] = useState<string | null>(null);
  const [joining, setJoining] = useState(false);

  const meQuery = useQuery({
    queryKey: SESSION_QUERY_KEYS.me,
    queryFn: ({ signal }) => getMe(signal),
    retry: false,
  });

  const spacesQuery = useQuery({
    queryKey: SOCIAL_QUERY_KEYS.spaces(tab),
    queryFn: ({ signal }) => listSpaces(tab, signal),
    enabled: Boolean(meQuery.data),
    retry: false,
  });

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim()) {
      setFormError('Space title is required.');
      return;
    }
    setFormError(null);
    setCreating(true);
    try {
      await createSpace({
        title: title.trim(),
        description: description.trim(),
        rules: rules.trim(),
        visibility,
        joinPolicy,
      });
      setTitle('');
      setDescription('');
      setRules('');
      setShowCreate(false);
      await queryClient.invalidateQueries({ queryKey: SOCIAL_QUERY_KEYS.spacesAll });
      setTab('mine');
    } catch (error) {
      setFormError(error instanceof ApiError ? error.message : 'Unable to create space.');
    } finally {
      setCreating(false);
    }
  }

  async function handleInviteJoin(e: React.FormEvent) {
    e.preventDefault();
    setJoinError(null);
    setJoinNotice(null);
    if (!tokenSpaceId.trim() || !inviteToken.trim()) {
      setJoinError('Space ID and invite token are both required.');
      return;
    }
    setJoining(true);
    try {
      await joinSpace(tokenSpaceId.trim(), { token: inviteToken.trim() });
      setJoinNotice('Joined space successfully.');
      setInviteToken('');
      setTokenSpaceId('');
      await queryClient.invalidateQueries({ queryKey: SOCIAL_QUERY_KEYS.spacesAll });
      setTab('mine');
    } catch (error) {
      setJoinError(error instanceof ApiError ? error.message : 'Unable to redeem invite token.');
    } finally {
      setJoining(false);
    }
  }

  async function handlePublicJoin(spaceId: string) {
    setJoinError(null);
    setJoinNotice(null);
    try {
      const res = await joinSpace(spaceId, {});
      setJoinNotice(
        res.joinRequest ? 'Join request submitted for staff review.' : 'Joined public space.',
      );
      await queryClient.invalidateQueries({ queryKey: SOCIAL_QUERY_KEYS.spacesAll });
    } catch (error) {
      setJoinError(error instanceof ApiError ? error.message : 'Unable to join space.');
    }
  }

  if (meQuery.error instanceof ApiError && meQuery.error.status === 401) {
    return (
      <AppShell>
        <AuthRequiredCard />
      </AppShell>
    );
  }

  const spaces = spacesQuery.data?.data ?? [];

  return (
    <AppShell>
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-[28px] leading-[36px] font-semibold tracking-tight text-ink">
              Study Spaces
            </h1>
            <p className="mt-1 text-[14px] text-ink-muted">
              Persistent academic communities with channels, member roles, invites, and shared resources.
            </p>
          </div>
          <Button onClick={() => setShowCreate((prev) => !prev)}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            {showCreate ? 'Close form' : 'Create space'}
          </Button>
        </div>

        {showCreate && (
          <Card>
            <CardHeader>
              <CardTitle>Create a study space</CardTitle>
              <CardDescription>
                Private spaces stay invisible to non-members and require a single-use or limited-use invite.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={(e) => void handleCreate(e)} className="grid gap-4">
                <div>
                  <label htmlFor={titleId} className="mb-1 block text-[14px] font-medium text-ink">
                    Title
                  </label>
                  <input
                    id={titleId}
                    type="text"
                    required
                    maxLength={120}
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    className="h-10 w-full rounded-[var(--radius-sm)] border border-line bg-canvas px-3 text-[14px] text-ink"
                  />
                </div>
                <div>
                  <label htmlFor={descId} className="mb-1 block text-[14px] font-medium text-ink">
                    Purpose / description
                  </label>
                  <textarea
                    id={descId}
                    rows={2}
                    maxLength={2000}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    className="w-full rounded-[var(--radius-sm)] border border-line bg-canvas px-3 py-2 text-[14px] text-ink"
                  />
                </div>
                <div>
                  <label htmlFor={rulesId} className="mb-1 block text-[14px] font-medium text-ink">
                    Group rules (optional)
                  </label>
                  <textarea
                    id={rulesId}
                    rows={2}
                    maxLength={4000}
                    value={rules}
                    onChange={(e) => setRules(e.target.value)}
                    className="w-full rounded-[var(--radius-sm)] border border-line bg-canvas px-3 py-2 text-[14px] text-ink"
                  />
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label htmlFor={visId} className="mb-1 block text-[14px] font-medium text-ink">
                      Visibility
                    </label>
                    <select
                      id={visId}
                      value={visibility}
                      onChange={(e) => setVisibility(e.target.value as SpaceVisibility)}
                      className="h-10 w-full rounded-[var(--radius-sm)] border border-line bg-canvas px-3 text-[14px] text-ink"
                    >
                      <option value="private">Private (invite only)</option>
                      <option value="public">Public directory metadata</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor={joinId} className="mb-1 block text-[14px] font-medium text-ink">
                      Join policy
                    </label>
                    <select
                      id={joinId}
                      value={joinPolicy}
                      onChange={(e) => setJoinPolicy(e.target.value as SpaceJoinPolicy)}
                      className="h-10 w-full rounded-[var(--radius-sm)] border border-line bg-canvas px-3 text-[14px] text-ink"
                    >
                      <option value="invite">Invite token only</option>
                      <option value="approval">Approval required</option>
                      <option value="open">Open join</option>
                    </select>
                  </div>
                </div>
                {formError && (
                  <p role="alert" className="text-[13px] text-err">
                    {formError}
                  </p>
                )}
                <div className="flex gap-2">
                  <Button type="submit" loading={creating}>
                    Create space
                  </Button>
                  <Button type="button" variant="secondary" onClick={() => setShowCreate(false)}>
                    Cancel
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>
        )}

        <Card subtle>
          <CardContent className="p-4">
            <form
              onSubmit={(e) => void handleInviteJoin(e)}
              className="grid items-end gap-3 sm:grid-cols-[1fr_1fr_auto]"
            >
              <div>
                <label htmlFor={inviteSpaceId} className="mb-1 block text-[12px] font-medium text-ink-muted">
                  Space ID
                </label>
                <input
                  id={inviteSpaceId}
                  type="text"
                  value={tokenSpaceId}
                  onChange={(e) => setTokenSpaceId(e.target.value)}
                  placeholder="UUID of the space"
                  className="h-10 w-full rounded-[var(--radius-sm)] border border-line bg-panel px-3 font-code text-[13px] text-ink"
                />
              </div>
              <div>
                <label htmlFor={inviteTokenId} className="mb-1 block text-[12px] font-medium text-ink-muted">
                  Invite token
                </label>
                <input
                  id={inviteTokenId}
                  type="text"
                  autoComplete="off"
                  spellCheck={false}
                  autoCorrect="off"
                  autoCapitalize="off"
                  value={inviteToken}
                  onChange={(e) => setInviteToken(e.target.value)}
                  placeholder="Paste single-use invite token"
                  className="h-10 w-full rounded-[var(--radius-sm)] border border-line bg-panel px-3 font-code text-[13px] text-ink"
                />
              </div>
              <Button type="submit" variant="secondary" loading={joining} className="h-10">
                <KeyRound className="h-4 w-4" aria-hidden="true" />
                Redeem invite
              </Button>
            </form>
            {joinNotice && <p className="mt-2 text-[13px] text-ok">{joinNotice}</p>}
            {joinError && (
              <p role="alert" className="mt-2 text-[13px] text-err">
                {joinError}
              </p>
            )}
          </CardContent>
        </Card>

        <div className="flex gap-2 border-b border-line pb-2">
          <button
            type="button"
            onClick={() => setTab('mine')}
            className={`rounded-[var(--radius-sm)] px-3 py-1.5 text-[14px] font-medium ${
              tab === 'mine' ? 'bg-accent text-on-accent' : 'text-ink-muted hover:bg-panel-alt hover:text-ink'
            }`}
          >
            My spaces
          </button>
          <button
            type="button"
            onClick={() => setTab('discover')}
            className={`rounded-[var(--radius-sm)] px-3 py-1.5 text-[14px] font-medium ${
              tab === 'discover' ? 'bg-accent text-on-accent' : 'text-ink-muted hover:bg-panel-alt hover:text-ink'
            }`}
          >
            Discover public
          </button>
        </div>

        {spacesQuery.isError ? (
          <ErrorPanel
            message={spacesQuery.error instanceof ApiError ? spacesQuery.error.message : 'Unable to load spaces.'}
            onRetry={() => void spacesQuery.refetch()}
          />
        ) : spacesQuery.isLoading ? (
          <p className="text-[14px] text-ink-muted">Loading spaces...</p>
        ) : spaces.length === 0 ? (
          <EmptyState
            icon={<Users className="h-5 w-5" aria-hidden="true" />}
            title={tab === 'mine' ? 'No spaces joined yet' : 'No public spaces found'}
            description={
              tab === 'mine'
                ? 'Create a private course group, redeem an invite token, or browse public spaces.'
                : 'Public study spaces appear here once created by learners.'
            }
          />
        ) : (
          <div className="grid gap-4 sm:grid-cols-2">
            {spaces.map((space) => (
              <Card key={space.id}>
                <CardHeader>
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <CardTitle>{space.title}</CardTitle>
                    <span className="rounded-full border border-line bg-panel-alt px-2.5 py-0.5 text-[12px] font-medium text-ink">
                      {SPACE_VISIBILITY_LABELS[space.visibility]}
                    </span>
                  </div>
                  <CardDescription>
                    {space.description || 'No description provided.'}
                  </CardDescription>
                </CardHeader>
                <CardContent className="flex flex-wrap items-center justify-between gap-2 pt-0">
                  <div className="flex flex-wrap items-center gap-2 text-[12px] text-ink-muted">
                    <span>{SPACE_JOIN_POLICY_LABELS[space.joinPolicy]}</span>
                    {space.memberCount !== undefined && <span>• {space.memberCount} members</span>}
                    {space.myRole && <span>• {MEMBER_ROLE_LABELS[space.myRole]}</span>}
                  </div>
                  {tab === 'mine' ? (
                    <Link
                      href={`/spaces/${encodeURIComponent(space.id)}`}
                      className="inline-flex h-9 items-center rounded-[var(--radius-sm)] bg-accent px-3 text-[13px] font-medium text-on-accent hover:opacity-90"
                    >
                      Open space
                    </Link>
                  ) : (
                    <Button size="sm" variant="secondary" onClick={() => void handlePublicJoin(space.id)}>
                      {space.joinPolicy === 'approval' ? 'Request join' : 'Join'}
                    </Button>
                  )}
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </div>
    </AppShell>
  );
}
