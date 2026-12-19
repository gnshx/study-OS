import {
  ConnectionCreateSchema,
  InviteCreateSchema,
  MessageCreateSchema,
  SpaceCreateSchema,
} from '@studyos/contracts';
import { describe, expect, it } from 'vitest';
import {
  SpaceDetailResponseSchema,
  SpaceSummarySchema,
  generateClientMessageId,
  getSafeNotificationDisplay,
} from '../lib/social';
import { buildWsUrl, computeReconnectDelayMs } from '../lib/ws-client';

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
});
