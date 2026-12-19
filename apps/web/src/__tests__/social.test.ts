import {
  ConnectionCreateSchema,
  InviteCreateSchema,
  MessageCreateSchema,
  SpaceCreateSchema,
} from '@studyos/contracts';
import { describe, expect, it } from 'vitest';
import {
  JoinRequestActionResponseSchema,
  JoinSpaceResponseSchema,
  LeaveSpaceResponseSchema,
  MemberUpdateResponseSchema,
  SpaceDetailResponseSchema,
  SpaceSummarySchema,
  SpacesListResponseSchema,
  TransferOwnershipResponseSchema,
  generateClientMessageId,
  getSafeNotificationDisplay,
} from '../lib/social';
import {
  buildWsUrl,
  computeReconnectDelayMs,
  shouldReconnectAfterClose,
} from '../lib/ws-client';

describe('social contracts, ws URL safety, and chat helpers', () => {
  it('validates Space, Invite, Connection, and Message contracts', () => {
    expect(
      SpaceCreateSchema.safeParse({
        title: 'Distributed Algorithms',
        visibility: 'private',
        joinPolicy: 'invite',
      }).success,
    ).toBe(true);
    expect(InviteCreateSchema.safeParse({ expiresInHours: 24, maxUses: 5 }).success).toBe(true);
    expect(InviteCreateSchema.safeParse({ expiresInHours: 24, maxUses: 0 }).success).toBe(false);
    expect(
      ConnectionCreateSchema.safeParse({
        targetUserId: '11111111-1111-4111-8111-111111111111',
        introMessage: 'Studying Raft together',
      }).success,
    ).toBe(true);
    expect(
      MessageCreateSchema.safeParse({
        clientMessageId: '11111111-1111-4111-8111-111111111111',
        bodyText: 'Hello group',
      }).success,
    ).toBe(true);
    expect(
      MessageCreateSchema.safeParse({
        clientMessageId: '11111111-1111-4111-8111-111111111111',
        bodyText: '   ',
      }).success,
    ).toBe(false);
  });

  it('normalizes live API space summary and detail payloads', () => {
    const parsedSummary = SpaceSummarySchema.parse({
      id: '11111111-1111-4111-8111-111111111111',
      title: 'Systems Lab',
      slug: 'systems-lab',
      description: 'Notes',
      visibility: 'public',
      joinPolicy: 'open',
      status: 'active',
      role: 'owner',
      memberCount: 3,
      createdAt: '2026-12-19T00:00:00.000Z',
      updatedAt: '2026-12-19T00:00:00.000Z',
    });
    expect(parsedSummary.myRole).toBe('owner');

    const parsedDetail = SpaceDetailResponseSchema.parse({
      isMember: true,
      space: {
        id: '11111111-1111-4111-8111-111111111111',
        ownerId: '22222222-2222-4222-8222-222222222222',
        title: 'Systems Lab',
        slug: 'systems-lab',
        description: 'Notes',
        rules: '',
        visibility: 'private',
        joinPolicy: 'invite',
        status: 'active',
        version: 1,
        createdAt: '2026-12-19T00:00:00.000Z',
        updatedAt: '2026-12-19T00:00:00.000Z',
      },
      role: 'admin',
      memberCount: 2,
      channels: [],
      members: [],
    });
    expect(parsedDetail.myRole).toBe('admin');
    expect(parsedDetail.isMember).toBe(true);
  });

  it('converts API base URL to ws/wss without query-string tokens', () => {
    expect(buildWsUrl('http://localhost:4000')).toBe('ws://localhost:4000/ws/v1');
    expect(buildWsUrl('https://api.studyos.example/')).toBe('wss://api.studyos.example/ws/v1');
    expect(buildWsUrl('http://localhost:4000')).not.toContain('?');
    expect(computeReconnectDelayMs(0)).toBe(1000);
    expect(computeReconnectDelayMs(10)).toBe(30000);
  });

  it('generates distinct RFC-4122 UUID clientMessageIds and privacy-safe notifications', () => {
    const a = generateClientMessageId();
    const b = generateClientMessageId();
    expect(a).not.toBe(b);
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);

    const safe = getSafeNotificationDisplay({
      id: '11111111-1111-4111-8111-111111111111',
      type: 'dm.message',
      objectType: 'connection',
      objectId: '22222222-2222-4222-8222-222222222222',
      payloadMinimal: { secretSnippet: 'should never appear' },
      createdAt: '2026-12-19T00:00:00.000Z',
    });
    expect(safe.title).toBe('New direct message');
    expect(safe.title).not.toContain('secretSnippet');
  });

  it('normalizes live API responses for spaces list, join, join-request actions, member patch, transfer, and leave', () => {
    const spaceId = '11111111-1111-4111-8111-111111111111';
    const userA = '22222222-2222-4222-8222-222222222222';
    const userB = '33333333-3333-4333-8333-333333333333';
    const reqId = '44444444-4444-4444-8444-444444444444';
    const now = '2026-12-19T10:00:00.000Z';

    const list = SpacesListResponseSchema.parse({
      data: [],
      nextCursor: 'cursor-page-2',
    });
    expect(list.nextCursor).toBe('cursor-page-2');

    const joined = JoinSpaceResponseSchema.parse({
      joined: true,
      alreadyMember: false,
      status: 'active',
      role: 'member',
    });
    expect(joined.joined).toBe(true);
    expect(joined.alreadyMember).toBe(false);
    expect(joined.status).toBe('active');
    expect(joined.role).toBe('member');

    const pending = JoinSpaceResponseSchema.parse({
      joined: false,
      pendingRequest: true,
      joinRequest: {
        id: reqId,
        spaceId,
        status: 'pending',
        createdAt: now,
      },
    });
    expect(pending.joinRequest?.id).toBe(reqId);

    const memberPatch = MemberUpdateResponseSchema.parse({
      userId: userB,
      role: 'moderator',
      status: 'active',
      updatedAt: now,
    });
    expect(memberPatch.member).toEqual({
      userId: userB,
      role: 'moderator',
      status: 'active',
      updatedAt: now,
    });

    const joinAction = JoinRequestActionResponseSchema.parse({
      id: reqId,
      spaceId,
      userId: userB,
      status: 'approved',
      reviewedAt: now,
    });
    expect(joinAction.ok).toBe(true);

    const transferred = TransferOwnershipResponseSchema.parse({
      space: {
        id: spaceId,
        ownerId: userB,
        title: 'Systems Lab',
        slug: 'systems-lab',
        description: 'Notes',
        rules: '',
        visibility: 'private',
        joinPolicy: 'invite',
        status: 'active',
        version: 2,
        createdAt: now,
        updatedAt: now,
      },
      previousOwnerId: userA,
      newOwnerId: userB,
    });
    expect(transferred.ok).toBe(true);

    const left = LeaveSpaceResponseSchema.parse({
      left: true,
      spaceId,
    });
    expect(left.ok).toBe(true);
  });

  it('stops WS auto-reconnect on terminal close codes and keeps transient codes retryable', () => {
    for (const code of [1008, 4001, 4003, 4401, 4403]) {
      expect(shouldReconnectAfterClose(code)).toBe(false);
    }
    for (const code of [1000, 1001, 1006, 1011, 1012]) {
      expect(shouldReconnectAfterClose(code)).toBe(true);
    }
    expect(() => buildWsUrl('bare-host-without-scheme')).toThrow();
    expect(() => buildWsUrl('https://user:pass@api.example.test')).toThrow();
  });
});
