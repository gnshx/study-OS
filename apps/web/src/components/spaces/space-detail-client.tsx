'use client';

import type { MemberRole } from '@studyos/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  Copy,
  EyeOff,
  Flag,
  Hash,
  KeyRound,
  LogOut,
  Plus,
  ShieldAlert,
  Target,
} from 'lucide-react';
import Link from 'next/link';
import { useId, useState } from 'react';
import { ReportDialog, type ReportTarget } from '@/components/safety/report-dialog';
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
import {
  MISSIONS_QUERY_KEYS,
  MISSION_STATUS_LABELS,
  createMission,
  joinMission,
  leaveMission,
  listMissions,
} from '@/lib/missions';
import { SESSION_QUERY_KEYS, getMe } from '@/lib/session';
import {
  CHANNEL_TYPE_LABELS,
  MEMBER_ROLE_LABELS,
  SOCIAL_QUERY_KEYS,
  SPACE_JOIN_POLICY_LABELS,
  SPACE_VISIBILITY_LABELS,
  actOnJoinRequest,
  closeSpace,
  createSpaceChannel,
  createSpaceInvite,
  getSpaceDetail,
  isSpaceStaff,
  joinSpace,
  leaveSpace,
  listJoinRequests,
  transferSpaceOwnership,
  updateSpaceMember,
} from '@/lib/social';

export function SpaceDetailClient({ spaceId }: { spaceId: string }) {
  const queryClient = useQueryClient();
  const channelTitleId = useId();
  const channelTypeId = useId();
  const transferTargetId = useId();
  const missionTitleId = useId();
  const missionOutcomeId = useId();

  const [newChannelTitle, setNewChannelTitle] = useState('');
  const [newChannelType, setNewChannelType] = useState<'discussion' | 'resources'>('discussion');
  const [generatedToken, setGeneratedToken] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [transferUserId, setTransferUserId] = useState('');
  const [newMissionTitle, setNewMissionTitle] = useState('');
  const [newMissionOutcome, setNewMissionOutcome] = useState('');
  const [missionBusyId, setMissionBusyId] = useState<string | null>(null);
  const [creatingMission, setCreatingMission] = useState(false);
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [actionErr, setActionErr] = useState<string | null>(null);
  const [reportTarget, setReportTarget] = useState<ReportTarget | null>(null);

  const meQuery = useQuery({
    queryKey: SESSION_QUERY_KEYS.me,
    queryFn: ({ signal }) => getMe(signal),
    retry: false,
  });

  const detailQuery = useQuery({
    queryKey: SOCIAL_QUERY_KEYS.spaceDetail(spaceId),
    queryFn: ({ signal }) => getSpaceDetail(spaceId, signal),
    enabled: Boolean(meQuery.data),
    retry: false,
  });

  const staff = isSpaceStaff(detailQuery.data?.myRole);
  const joinRequestsQuery = useQuery({
    queryKey: SOCIAL_QUERY_KEYS.joinRequests(spaceId),
    queryFn: ({ signal }) => listJoinRequests(spaceId, signal),
    enabled: Boolean(meQuery.data && staff),
    retry: false,
  });

  const missionsQuery = useQuery({
    queryKey: MISSIONS_QUERY_KEYS.list,
    queryFn: ({ signal }) => listMissions(signal),
    enabled: Boolean(meQuery.data && detailQuery.data?.isMember),
    retry: false,
  });
  const spaceMissions = (missionsQuery.data?.data ?? []).filter(
    (mission) => mission.scope === 'space' && mission.spaceId === spaceId,
  );

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: SOCIAL_QUERY_KEYS.spaceDetail(spaceId) });
    void queryClient.invalidateQueries({ queryKey: SOCIAL_QUERY_KEYS.joinRequests(spaceId) });
    void queryClient.invalidateQueries({ queryKey: SOCIAL_QUERY_KEYS.spacesAll });
  };

  async function handleGenerateInvite() {
    setActionErr(null);
    setActionMsg(null);
    setCopied(false);
    try {
      const res = await createSpaceInvite(spaceId, { expiresInHours: 72, maxUses: 10 });
      setGeneratedToken(res.token);
      setActionMsg('One-time display invite created. Copy it now — only its SHA-256 hash is stored.');
    } catch (error) {
      setActionErr(error instanceof ApiError ? error.message : 'Unable to create invite.');
    }
  }

  async function handleCopyToken() {
    if (!generatedToken) return;
    try {
      await navigator.clipboard.writeText(generatedToken);
      setCopied(true);
    } catch {
      setActionErr('Clipboard copy failed; select and copy the token manually.');
    }
  }

  async function handleCreateChannel(e: React.FormEvent) {
    e.preventDefault();
    if (!newChannelTitle.trim()) return;
    setActionErr(null);
    try {
      await createSpaceChannel(spaceId, { title: newChannelTitle.trim(), type: newChannelType });
      setNewChannelTitle('');
      refresh();
    } catch (error) {
      setActionErr(error instanceof ApiError ? error.message : 'Unable to create channel.');
    }
  }

  async function handleRoleChange(userId: string, role: MemberRole) {
    setActionErr(null);
    try {
      await updateSpaceMember(spaceId, userId, { role });
      refresh();
    } catch (error) {
      setActionErr(error instanceof ApiError ? error.message : 'Unable to update role.');
    }
  }

  async function handleBan(userId: string) {
    setActionErr(null);
    try {
      await updateSpaceMember(spaceId, userId, { status: 'banned' });
      refresh();
    } catch (error) {
      setActionErr(error instanceof ApiError ? error.message : 'Unable to ban member.');
    }
  }

  async function handleReviewRequest(requestId: string, action: 'approve' | 'decline') {
    setActionErr(null);
    try {
      await actOnJoinRequest(spaceId, requestId, { action });
      refresh();
    } catch (error) {
      setActionErr(error instanceof ApiError ? error.message : 'Unable to review request.');
    }
  }

  async function handleTransfer() {
    if (!transferUserId) return;
    setActionErr(null);
    setActionMsg(null);
    try {
      await transferSpaceOwnership(spaceId, transferUserId);
      setActionMsg('Ownership transferred.');
      setTransferUserId('');
      refresh();
    } catch (error) {
      setActionErr(error instanceof ApiError ? error.message : 'Unable to transfer ownership.');
    }
  }

  async function handleLeave() {
    setActionErr(null);
    try {
      await leaveSpace(spaceId);
      setActionMsg('You left this space.');
      refresh();
    } catch (error) {
      setActionErr(
        error instanceof ApiError
          ? error.message
          : 'Unable to leave space. Owners must transfer ownership or close the space first.',
      );
    }
  }

  async function handleCloseSpace() {
    setActionErr(null);
    try {
      await closeSpace(spaceId);
      setActionMsg('Space closed.');
      refresh();
    } catch (error) {
      setActionErr(error instanceof ApiError ? error.message : 'Unable to close space.');
    }
  }

  async function handlePublicJoin() {
    setActionErr(null);
    setActionMsg(null);
    try {
      const res = await joinSpace(spaceId, {});
      setActionMsg(res.joinRequest ? 'Join request sent.' : 'Joined space.');
      refresh();
    } catch (error) {
      setActionErr(error instanceof ApiError ? error.message : 'Unable to join space.');
    }
  }

  async function handleCreateSpaceMission(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = newMissionTitle.trim();
    if (!trimmed) return;
    setActionErr(null);
    setActionMsg(null);
    setCreatingMission(true);
    try {
      await createMission({
        scope: 'space',
        spaceId,
        title: trimmed,
        description: '',
        outcome: newMissionOutcome.trim(),
      });
      setNewMissionTitle('');
      setNewMissionOutcome('');
      setActionMsg('Space mission created.');
      await queryClient.invalidateQueries({ queryKey: MISSIONS_QUERY_KEYS.list });
    } catch (error) {
      setActionErr(
        error instanceof ApiError ? error.message : 'Unable to create space mission.',
      );
    } finally {
      setCreatingMission(false);
    }
  }

  async function handleMissionMembership(missionId: string, action: 'join' | 'leave') {
    setActionErr(null);
    setActionMsg(null);
    setMissionBusyId(missionId);
    try {
      if (action === 'join') {
        await joinMission(missionId);
        setActionMsg('Joined space mission.');
      } else {
        await leaveMission(missionId);
        setActionMsg('Left space mission.');
      }
      await queryClient.invalidateQueries({ queryKey: MISSIONS_QUERY_KEYS.list });
    } catch (error) {
      setActionErr(
        error instanceof ApiError
          ? error.message
          : `Unable to ${action} space mission.`,
      );
    } finally {
      setMissionBusyId(null);
    }
  }

  if (meQuery.error instanceof ApiError && meQuery.error.status === 401) {
    return (
      <AppShell>
        <AuthRequiredCard />
      </AppShell>
    );
  }

  if (detailQuery.isError) {
    return (
      <AppShell>
        <div className="mx-auto max-w-4xl">
          <ErrorPanel
            message={
              detailQuery.error instanceof ApiError
                ? detailQuery.error.message
                : 'Space unavailable or access denied.'
            }
          />
        </div>
      </AppShell>
    );
  }

  const detail = detailQuery.data;
  const currentUserId = meQuery.data?.user.id;
  const activeMembers = (detail?.members ?? []).filter((m) => m.status === 'active');
  const transferableMembers = activeMembers.filter((m) => m.userId !== currentUserId);
  const pendingRequests = (joinRequestsQuery.data?.data ?? []).filter(
    (r) => !r.status || r.status === 'pending',
  );

  return (
    <AppShell>
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
        <div>
          <Link
            href="/spaces"
            className="mb-2 inline-flex items-center gap-1.5 text-[14px] font-medium text-ink-muted hover:text-ink"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            All spaces
          </Link>
          {detail && (
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h1 className="text-[28px] leading-[36px] font-semibold tracking-tight text-ink">
                  {detail.space.title}
                </h1>
                <p className="mt-1 text-[14px] text-ink-muted">
                  {detail.space.description || 'No description yet.'}
                </p>
                <div className="mt-2 flex flex-wrap gap-2 text-[12px] text-ink-muted">
                  <span className="rounded-full border border-line bg-panel-alt px-2.5 py-0.5 text-ink">
                    {SPACE_VISIBILITY_LABELS[detail.space.visibility]}
                  </span>
                  <span className="rounded-full border border-line bg-panel-alt px-2.5 py-0.5 text-ink">
                    {SPACE_JOIN_POLICY_LABELS[detail.space.joinPolicy]}
                  </span>
                  {detail.myRole && (
                    <span className="rounded-full border border-accent/40 bg-accent/10 px-2.5 py-0.5 text-ink">
                      Role: {MEMBER_ROLE_LABELS[detail.myRole]}
                    </span>
                  )}
                </div>
              </div>
              {detail.isMember ? (
                <div className="flex flex-wrap gap-2">
                  {staff && (
                    <Button variant="secondary" size="sm" onClick={() => void handleGenerateInvite()}>
                      <KeyRound className="h-4 w-4" aria-hidden="true" />
                      Create invite
                    </Button>
                  )}
                  <Button
                    variant="tertiary"
                    size="sm"
                    onClick={() =>
                      setReportTarget({
                        targetType: 'space',
                        targetId: spaceId,
                        label: detail.space.title,
                      })
                    }
                    className="text-ink-muted hover:text-warn"
                  >
                    <Flag className="h-4 w-4" aria-hidden="true" />
                    Report
                  </Button>
                  <Button variant="secondary" size="sm" onClick={() => void handleLeave()}>
                    <LogOut className="h-4 w-4" aria-hidden="true" />
                    Leave
                  </Button>
                  {detail.myRole === 'owner' && detail.space.status === 'active' && (
                    <Button variant="destructive" size="sm" onClick={() => void handleCloseSpace()}>
                      Close space
                    </Button>
                  )}
                </div>
              ) : (
                <div className="flex flex-wrap gap-2">
                  <Button onClick={() => void handlePublicJoin()}>
                    {detail.space.joinPolicy === 'approval' ? 'Request to join' : 'Join space'}
                  </Button>
                  <Button
                    variant="tertiary"
                    size="sm"
                    onClick={() =>
                      setReportTarget({
                        targetType: 'space',
                        targetId: spaceId,
                        label: detail.space.title,
                      })
                    }
                    className="text-ink-muted hover:text-warn"
                  >
                    <Flag className="h-4 w-4" aria-hidden="true" />
                    Report
                  </Button>
                </div>
              )}
            </div>
          )}
        </div>

        {actionMsg && (
          <Card subtle>
            <CardContent className="p-4 text-[13px] text-ok">{actionMsg}</CardContent>
          </Card>
        )}
        {actionErr && <ErrorPanel message={actionErr} />}

        {generatedToken && (
          <Card>
            <CardHeader>
              <CardTitle>Invite token (shown once)</CardTitle>
              <CardDescription>
                Share Space ID <span className="font-code">{spaceId}</span> and this token with invited learners.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-wrap items-center gap-2">
              <code className="break-all rounded-[var(--radius-sm)] border border-line bg-canvas px-3 py-2 font-code text-[13px] text-ink">
                {generatedToken}
              </code>
              <Button variant="secondary" size="sm" onClick={() => void handleCopyToken()}>
                <Copy className="h-4 w-4" aria-hidden="true" />
                {copied ? 'Copied' : 'Copy'}
              </Button>
              <Button
                variant="tertiary"
                size="sm"
                onClick={() => {
                  setGeneratedToken(null);
                  setCopied(false);
                }}
              >
                <EyeOff className="h-4 w-4" aria-hidden="true" />
                Clear &amp; hide
              </Button>
            </CardContent>
          </Card>
        )}

        {detail?.isMember && (
          <>
            {detail.space.rules && (
              <Card subtle>
                <CardContent className="p-4">
                  <p className="text-[12px] font-semibold text-ink-muted">Space rules</p>
                  <p className="mt-1 whitespace-pre-wrap text-[14px] text-ink">{detail.space.rules}</p>
                </CardContent>
              </Card>
            )}

            <div className="grid gap-6 lg:grid-cols-2">
              <Card>
                <CardHeader>
                  <CardTitle>Channels</CardTitle>
                  <CardDescription>Sequence-ordered discussion and resource threads.</CardDescription>
                </CardHeader>
                <CardContent className="flex flex-col gap-3">
                  {(detail.channels ?? []).length === 0 ? (
                    <EmptyState title="No channels" description="Channels appear here once created." />
                  ) : (
                    (detail.channels ?? []).map((ch) => (
                      <Link
                        key={ch.id}
                        href={`/spaces/${encodeURIComponent(spaceId)}/channels/${encodeURIComponent(ch.id)}`}
                        className="flex items-center justify-between rounded-[var(--radius-sm)] border border-line bg-panel-alt/50 px-3 py-2.5 hover:bg-panel-alt"
                      >
                        <span className="inline-flex items-center gap-2 text-[14px] font-medium text-ink">
                          <Hash className="h-4 w-4 text-ink-muted" aria-hidden="true" />
                          {ch.title}
                        </span>
                        <span className="text-[12px] text-ink-muted">{CHANNEL_TYPE_LABELS[ch.type]}</span>
                      </Link>
                    ))
                  )}

                  {staff && (
                    <form
                      onSubmit={(e) => void handleCreateChannel(e)}
                      className="mt-2 grid gap-2 border-t border-line pt-3 sm:grid-cols-[1fr_auto_auto]"
                    >
                      <label htmlFor={channelTitleId} className="sr-only">
                        New channel title
                      </label>
                      <input
                        id={channelTitleId}
                        type="text"
                        placeholder="New channel name"
                        value={newChannelTitle}
                        onChange={(e) => setNewChannelTitle(e.target.value)}
                        className="h-9 rounded-[var(--radius-sm)] border border-line bg-canvas px-3 text-[13px] text-ink"
                      />
                      <label htmlFor={channelTypeId} className="sr-only">
                        Channel type
                      </label>
                      <select
                        id={channelTypeId}
                        value={newChannelType}
                        onChange={(e) =>
                          setNewChannelType(e.target.value as 'discussion' | 'resources')
                        }
                        className="h-9 rounded-[var(--radius-sm)] border border-line bg-canvas px-2 text-[13px] text-ink"
                      >
                        <option value="discussion">Discussion</option>
                        <option value="resources">Resources</option>
                      </select>
                      <Button type="submit" size="sm">
                        <Plus className="h-4 w-4" aria-hidden="true" />
                        Add
                      </Button>
                    </form>
                  )}
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle>Members ({activeMembers.length})</CardTitle>
                  <CardDescription>Public names and roles only — emails stay private.</CardDescription>
                </CardHeader>
                <CardContent className="flex flex-col gap-2">
                  {activeMembers.map((member) => (
                    <div
                      key={member.userId}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-sm)] border border-line bg-panel-alt/50 px-3 py-2"
                    >
                      <div>
                        <p className="text-[14px] font-medium text-ink">{member.displayName}</p>
                        <p className="text-[12px] text-ink-muted">{MEMBER_ROLE_LABELS[member.role]}</p>
                      </div>
                      {detail.myRole === 'owner' && member.userId !== currentUserId && (
                        <div className="flex items-center gap-1.5">
                          <select
                            aria-label={`Change role for ${member.displayName}`}
                            value={member.role}
                            onChange={(e) =>
                              void handleRoleChange(member.userId, e.target.value as MemberRole)
                            }
                            className="h-8 rounded border border-line bg-panel px-2 text-[12px] text-ink"
                          >
                            <option value="member">Member</option>
                            <option value="moderator">Moderator</option>
                            <option value="admin">Admin</option>
                          </select>
                          <Button
                            variant="destructive"
                            size="sm"
                            onClick={() => void handleBan(member.userId)}
                          >
                            Ban
                          </Button>
                        </div>
                      )}
                    </div>
                  ))}

                  {detail.myRole === 'owner' && transferableMembers.length > 0 && (
                    <div className="mt-3 flex flex-wrap items-end gap-2 border-t border-line pt-3">
                      <div className="flex-1">
                        <label
                          htmlFor={transferTargetId}
                          className="mb-1 flex items-center gap-1 text-[12px] font-medium text-ink-muted"
                        >
                          <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                          Transfer ownership
                        </label>
                        <select
                          id={transferTargetId}
                          value={transferUserId}
                          onChange={(e) => setTransferUserId(e.target.value)}
                          className="h-9 w-full rounded-[var(--radius-sm)] border border-line bg-canvas px-2 text-[13px] text-ink"
                        >
                          <option value="">Select member...</option>
                          {transferableMembers.map((m) => (
                            <option key={m.userId} value={m.userId}>
                              {m.displayName}
                            </option>
                          ))}
                        </select>
                      </div>
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={!transferUserId}
                        onClick={() => void handleTransfer()}
                      >
                        Transfer
                      </Button>
                    </div>
                  )}
                </CardContent>
              </Card>
            </div>

            <Card>
              <CardHeader>
                <div className="flex items-center gap-2">
                  <Target className="h-4 w-4 text-accent" aria-hidden="true" />
                  <CardTitle>Space missions ({spaceMissions.length})</CardTitle>
                </div>
                <CardDescription>
                  Shared Learning Missions for this space. Each member tracks their
                  own task progress independently.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                {missionsQuery.isError ? (
                  <ErrorPanel
                    message="Could not load space missions."
                    onRetry={() => {
                      void missionsQuery.refetch();
                    }}
                  />
                ) : spaceMissions.length === 0 ? (
                  <EmptyState
                    title="No space missions yet"
                    description="Create a shared mission below so space members can join and track progress together."
                  />
                ) : (
                  <ul className="space-y-2.5">
                    {spaceMissions.map((mission) => (
                      <li
                        key={mission.id}
                        className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-sm)] border border-line bg-panel-alt/50 px-3.5 py-3"
                      >
                        <div className="min-w-0 flex-1">
                          <Link
                            href={`/missions/${encodeURIComponent(mission.id)}`}
                            className="text-[14px] font-semibold text-ink hover:text-accent"
                          >
                            {mission.title}
                          </Link>
                          <p className="text-[12px] text-ink-muted">
                            {MISSION_STATUS_LABELS[mission.status]} ·{' '}
                            {mission.completedRequiredTasks}/
                            {mission.totalRequiredTasks} required tasks done
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <Button
                            size="sm"
                            variant="secondary"
                            loading={missionBusyId === mission.id}
                            disabled={missionBusyId !== null}
                            onClick={() => void handleMissionMembership(mission.id, 'join')}
                          >
                            Join
                          </Button>
                          <Button
                            size="sm"
                            variant="tertiary"
                            disabled={missionBusyId !== null}
                            onClick={() => void handleMissionMembership(mission.id, 'leave')}
                          >
                            Leave
                          </Button>
                          <Link
                            href={`/missions/${encodeURIComponent(mission.id)}`}
                            className="inline-flex h-8 items-center rounded-[var(--radius-sm)] border border-line bg-panel px-2.5 text-[12px] font-medium text-ink hover:bg-panel-alt"
                          >
                            Open
                          </Link>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}

                <form
                  onSubmit={(e) => void handleCreateSpaceMission(e)}
                  className="grid items-end gap-2 border-t border-line pt-3 sm:grid-cols-[1fr_1fr_auto]"
                >
                  <div>
                    <label
                      htmlFor={missionTitleId}
                      className="mb-1 block text-[12px] font-medium text-ink-muted"
                    >
                      New space mission title
                    </label>
                    <input
                      id={missionTitleId}
                      type="text"
                      maxLength={160}
                      value={newMissionTitle}
                      onChange={(e) => setNewMissionTitle(e.target.value)}
                      placeholder="e.g. Midterm problem set sprint"
                      className="h-9 w-full rounded-[var(--radius-sm)] border border-line bg-canvas px-3 text-[13px] text-ink"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor={missionOutcomeId}
                      className="mb-1 block text-[12px] font-medium text-ink-muted"
                    >
                      Outcome (optional)
                    </label>
                    <input
                      id={missionOutcomeId}
                      type="text"
                      maxLength={500}
                      value={newMissionOutcome}
                      onChange={(e) => setNewMissionOutcome(e.target.value)}
                      placeholder="Target deliverable"
                      className="h-9 w-full rounded-[var(--radius-sm)] border border-line bg-canvas px-3 text-[13px] text-ink"
                    />
                  </div>
                  <Button
                    type="submit"
                    size="sm"
                    className="h-9"
                    loading={creatingMission}
                    disabled={!newMissionTitle.trim()}
                  >
                    <Plus className="h-4 w-4" aria-hidden="true" />
                    Create mission
                  </Button>
                </form>
              </CardContent>
            </Card>

            {staff && pendingRequests.length > 0 && (
              <Card>
                <CardHeader>
                  <CardTitle>Pending join requests</CardTitle>
                </CardHeader>
                <CardContent className="flex flex-col gap-2">
                  {pendingRequests.map((req) => (
                    <div
                      key={req.id}
                      className="flex items-center justify-between gap-2 rounded-[var(--radius-sm)] border border-line bg-panel-alt/40 px-3 py-2"
                    >
                      <span className="text-[14px] text-ink">
                        {req.displayName ?? req.userId}
                      </span>
                      <div className="flex gap-2">
                        <Button
                          size="sm"
                          onClick={() => void handleReviewRequest(req.id, 'approve')}
                        >
                          Approve
                        </Button>
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => void handleReviewRequest(req.id, 'decline')}
                        >
                          Decline
                        </Button>
                      </div>
                    </div>
                  ))}
                </CardContent>
              </Card>
            )}
          </>
        )}
      </div>
      <ReportDialog
        target={reportTarget}
        onClose={() => setReportTarget(null)}
        onSubmitted={(target) => {
          setActionMsg(`Report submitted for ${target.label}.`);
        }}
      />
    </AppShell>
  );
}
