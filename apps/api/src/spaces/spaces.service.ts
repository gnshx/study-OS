import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import {
  type Channel,
  ChannelSchema,
  type InviteCreate,
  type JoinRequestAction,
  type MemberRole,
  type MemberStatus,
  type Space,
  type SpaceCreate,
  SpaceJoinPolicySchema,
  SpaceSchema,
  SpaceStatusSchema,
  SpaceVisibilitySchema,
  UuidSchema,
  z,
} from '@studyos/contracts';
import type { PoolClient } from 'pg';
import { AppError } from '../common/app-error.js';
import { DATABASE_SERVICE } from '../config/tokens.js';
import type { DatabaseService } from '../database/database.service.js';
import { getPgErrorCode, toIsoString } from '../me/profile-mappers.js';
import { WsGatewayService } from '../realtime/ws-gateway.js';

const ROLE_RANK: Record<MemberRole, number> = {
  member: 1,
  moderator: 2,
  admin: 3,
  owner: 4,
};

const STAFF_ROLES = new Set<MemberRole>(['owner', 'admin', 'moderator']);

export interface SpaceSummary {
  id: string;
  title: string;
  slug: string;
  description: string;
  visibility: 'public' | 'private';
  joinPolicy: 'open' | 'invite' | 'approval';
  status: 'active' | 'closed';
  memberCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface MySpaceItem extends Space {
  role: MemberRole;
  memberCount: number;
}

export interface SpaceMemberPublicView {
  userId: string;
  displayName: string;
  avatarResourceId: string | null;
  role: MemberRole;
  status: MemberStatus;
  joinedAt: string;
}

export interface InviteMetadata {
  id: string;
  spaceId: string;
  intendedUserId: string | null;
  expiresAt: string;
  maxUses: number;
  uses: number;
  revokedAt: string | null;
  createdAt: string;
}

export interface JoinRequestView {
  id: string;
  spaceId: string;
  userId: string;
  displayName: string;
  avatarResourceId: string | null;
  status: 'pending' | 'approved' | 'declined' | 'cancelled';
  reviewedBy: string | null;
  reviewedAt: string | null;
  createdAt: string;
}

interface SpaceRow {
  id: string;
  owner_id: string;
  title: string;
  slug: string;
  description: string;
  rules: string;
  visibility: string;
  join_policy: string;
  status: string;
  version: number;
  created_at: Date | string;
  updated_at: Date | string;
  member_count?: number | string;
  actor_role?: string;
}

interface SpaceMemberRow {
  space_id: string;
  user_id: string;
  role: MemberRole;
  status: MemberStatus;
  joined_at: Date | string;
  left_at: Date | string | null;
  updated_at: Date | string;
  display_name?: string;
  avatar_resource_id?: string | null;
}

interface ChannelRow {
  id: string;
  space_id: string | null;
  connection_id: string | null;
  type: 'discussion' | 'resources' | 'dm';
  title: string;
  next_sequence: string | number;
  status: 'active' | 'closed';
  created_at: Date | string;
  updated_at: Date | string;
}

interface InviteRow {
  id: string;
  space_id: string;
  token_hash: string;
  created_by: string;
  intended_user_id: string | null;
  expires_at: Date | string;
  max_uses: number;
  uses: number;
  revoked_at: Date | string | null;
  created_at: Date | string;
}

interface JoinRequestRow {
  id: string;
  space_id: string;
  user_id: string;
  status: 'pending' | 'approved' | 'declined' | 'cancelled';
  reviewed_by: string | null;
  reviewed_at: Date | string | null;
  created_at: Date | string;
  display_name?: string;
  avatar_resource_id?: string | null;
}

const SpaceCursorSchema = z
  .object({
    createdAt: z.string().datetime({ offset: true }),
    id: UuidSchema,
  })
  .strict();

function encodeCursor(createdAt: string, id: string): string {
  return Buffer.from(JSON.stringify({ createdAt, id }), 'utf8').toString('base64url');
}

function decodeCursor(cursor: string): { createdAt: string; id: string } {
  try {
    const raw = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    const parsed = SpaceCursorSchema.safeParse(raw);
    if (!parsed.success) {
      throw new AppError(400, 'BAD_REQUEST', 'Invalid pagination cursor');
    }
    return parsed.data;
  } catch (error) {
    if (error instanceof AppError) {
      throw error;
    }
    throw new AppError(400, 'BAD_REQUEST', 'Invalid pagination cursor');
  }
}

export function hashInviteToken(rawToken: string): string {
  return createHash('sha256').update(rawToken, 'utf8').digest('hex');
}

function generateSlug(title: string): string {
  const base = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 68)
    .replace(/-+$/g, '');
  const prefix = base.length >= 2 ? base : 'space';
  const suffix = randomBytes(3).toString('hex');
  return `${prefix}-${suffix}`;
}

function mapSpaceRow(row: SpaceRow): Space {
  return SpaceSchema.parse({
    id: row.id,
    ownerId: row.owner_id,
    title: row.title,
    slug: row.slug,
    description: row.description,
    rules: row.rules,
    visibility: SpaceVisibilitySchema.parse(row.visibility),
    joinPolicy: SpaceJoinPolicySchema.parse(row.join_policy),
    status: SpaceStatusSchema.parse(row.status),
    version: row.version,
    createdAt: toIsoString(row.created_at),
    updatedAt: toIsoString(row.updated_at),
  });
}

function mapSpaceSummary(row: SpaceRow): SpaceSummary {
  return {
    id: row.id,
    title: row.title,
    slug: row.slug,
    description: row.description,
    visibility: SpaceVisibilitySchema.parse(row.visibility),
    joinPolicy: SpaceJoinPolicySchema.parse(row.join_policy),
    status: SpaceStatusSchema.parse(row.status),
    memberCount: Number(row.member_count ?? 0),
    createdAt: toIsoString(row.created_at),
    updatedAt: toIsoString(row.updated_at),
  };
}

export function mapChannelRow(row: ChannelRow): Channel {
  return ChannelSchema.parse({
    id: row.id,
    spaceId: row.space_id,
    connectionId: row.connection_id,
    type: row.type,
    title: row.title,
    nextSequence: Number(row.next_sequence),
    status: row.status,
    createdAt: toIsoString(row.created_at),
    updatedAt: toIsoString(row.updated_at),
  });
}

function mapInviteMetadata(row: InviteRow): InviteMetadata {
  return {
    id: row.id,
    spaceId: row.space_id,
    intendedUserId: row.intended_user_id,
    expiresAt: toIsoString(row.expires_at),
    maxUses: row.max_uses,
    uses: row.uses,
    revokedAt: row.revoked_at ? toIsoString(row.revoked_at) : null,
    createdAt: toIsoString(row.created_at),
  };
}

@Injectable()
export class SpacesService {
  public constructor(
    @Inject(DATABASE_SERVICE) private readonly database: DatabaseService,
    @Inject(WsGatewayService) private readonly wsGateway: WsGatewayService,
  ) {}

  public async listSpaces(
    actorId: string,
    tab: 'mine' | 'discover',
    limit: number,
    cursor?: string,
  ): Promise<{ data: MySpaceItem[] | SpaceSummary[]; nextCursor: string | null }> {
    const decoded = cursor ? decodeCursor(cursor) : null;
    const fetchLimit = limit + 1;

    if (tab === 'mine') {
      const params: unknown[] = [actorId];
      let cursorClause = '';
      if (decoded) {
        params.push(decoded.createdAt, decoded.id);
        cursorClause = `AND (s.created_at, s.id) < ($2::timestamptz, $3::uuid)`;
      }
      params.push(fetchLimit);

      const res = await this.database.query<SpaceRow>(
        `SELECT s.id, s.owner_id, s.title, s.slug, s.description, s.rules,
                s.visibility, s.join_policy, s.status, s.version,
                s.created_at, s.updated_at,
                my_m.role AS actor_role,
                (
                  SELECT COUNT(*)::int FROM space_members sm
                  WHERE sm.space_id = s.id AND sm.status = 'active'
                ) AS member_count
         FROM spaces s
         JOIN space_members my_m ON my_m.space_id = s.id
         WHERE my_m.user_id = $1 AND my_m.status = 'active'
           ${cursorClause}
         ORDER BY s.created_at DESC, s.id DESC
         LIMIT $${params.length}`,
        params,
      );

      const hasMore = res.rows.length > limit;
      const pageRows = hasMore ? res.rows.slice(0, limit) : res.rows;
      const items: MySpaceItem[] = pageRows.map((row) => ({
        ...mapSpaceRow(row),
        role: row.actor_role as MemberRole,
        memberCount: Number(row.member_count ?? 0),
      }));
      const last = pageRows[pageRows.length - 1];
      return {
        data: items,
        nextCursor: hasMore && last ? encodeCursor(toIsoString(last.created_at), last.id) : null,
      };
    }

    const params: unknown[] = [];
    let cursorClause = '';
    if (decoded) {
      params.push(decoded.createdAt, decoded.id);
      cursorClause = `AND (s.created_at, s.id) < ($1::timestamptz, $2::uuid)`;
    }
    params.push(fetchLimit);

    const res = await this.database.query<SpaceRow>(
      `SELECT s.id, s.owner_id, s.title, s.slug, s.description, s.rules,
              s.visibility, s.join_policy, s.status, s.version,
              s.created_at, s.updated_at,
              (
                SELECT COUNT(*)::int FROM space_members sm
                WHERE sm.space_id = s.id AND sm.status = 'active'
              ) AS member_count
       FROM spaces s
       WHERE s.visibility = 'public' AND s.status = 'active'
         ${cursorClause}
       ORDER BY s.created_at DESC, s.id DESC
       LIMIT $${params.length}`,
      params,
    );

    const hasMore = res.rows.length > limit;
    const pageRows = hasMore ? res.rows.slice(0, limit) : res.rows;
    const last = pageRows[pageRows.length - 1];
    return {
      data: pageRows.map(mapSpaceSummary),
      nextCursor: hasMore && last ? encodeCursor(toIsoString(last.created_at), last.id) : null,
    };
  }

  public async createSpace(
    actorId: string,
    input: SpaceCreate,
  ): Promise<{ space: Space; channels: Channel[]; role: MemberRole; memberCount: number }> {
    const slug = input.slug ?? generateSlug(input.title);

    try {
      return await this.database.withTransaction(async (client) => {
        const spaceRes = await client.query<SpaceRow>(
          `INSERT INTO spaces (
             owner_id, title, slug, description, rules, visibility, join_policy, status, version
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'active', 1)
           RETURNING id, owner_id, title, slug, description, rules, visibility,
                     join_policy, status, version, created_at, updated_at`,
          [
            actorId,
            input.title,
            slug,
            input.description,
            input.rules,
            input.visibility,
            input.joinPolicy,
          ],
        );
        const spaceRow = spaceRes.rows[0];
        if (!spaceRow) {
          throw new AppError(500, 'INTERNAL_ERROR', 'Failed to create space');
        }

        await client.query(
          `INSERT INTO space_members (space_id, user_id, role, status)
           VALUES ($1, $2, 'owner', 'active')`,
          [spaceRow.id, actorId],
        );

        const chRes = await client.query<ChannelRow>(
          `INSERT INTO channels (space_id, connection_id, type, title, next_sequence, status)
           VALUES ($1, NULL, 'discussion', 'General', 1, 'active'),
                  ($1, NULL, 'resources', 'Resources', 1, 'active')
           RETURNING id, space_id, connection_id, type, title, next_sequence, status, created_at, updated_at`,
          [spaceRow.id],
        );

        return {
          space: mapSpaceRow(spaceRow),
          channels: chRes.rows.map(mapChannelRow),
          role: 'owner',
          memberCount: 1,
        };
      });
    } catch (error) {
      if (error instanceof AppError) {
        throw error;
      }
      const code = getPgErrorCode(error);
      if (code === '23505') {
        throw new AppError(409, 'CONFLICT', 'A space with this slug already exists');
      }
      throw error;
    }
  }

  public async getSpaceDetail(
    actorId: string,
    spaceId: string,
  ): Promise<
    | {
        isMember: true;
        space: Space;
        role: MemberRole;
        memberCount: number;
        channels: Channel[];
        members: SpaceMemberPublicView[];
      }
    | {
        isMember: false;
        space: SpaceSummary;
      }
  > {
    const spaceRes = await this.database.query<SpaceRow>(
      `SELECT s.id, s.owner_id, s.title, s.slug, s.description, s.rules,
              s.visibility, s.join_policy, s.status, s.version,
              s.created_at, s.updated_at,
              (
                SELECT COUNT(*)::int FROM space_members sm
                WHERE sm.space_id = s.id AND sm.status = 'active'
              ) AS member_count
       FROM spaces s
       WHERE s.id = $1
       LIMIT 1`,
      [spaceId],
    );
    const spaceRow = spaceRes.rows[0];
    if (!spaceRow) {
      throw new AppError(404, 'NOT_FOUND', 'Space not found');
    }

    const memberRes = await this.database.query<SpaceMemberRow>(
      `SELECT space_id, user_id, role, status, joined_at, left_at, updated_at
       FROM space_members
       WHERE space_id = $1 AND user_id = $2
       LIMIT 1`,
      [spaceId, actorId],
    );
    const actorMember = memberRes.rows[0];

    if (!actorMember || actorMember.status !== 'active') {
      if (spaceRow.visibility === 'public' && spaceRow.status === 'active') {
        return {
          isMember: false,
          space: mapSpaceSummary(spaceRow),
        };
      }
      throw new AppError(404, 'NOT_FOUND', 'Space not found');
    }

    const channelsRes = await this.database.query<ChannelRow>(
      `SELECT id, space_id, connection_id, type, title, next_sequence, status, created_at, updated_at
       FROM channels
       WHERE space_id = $1
       ORDER BY created_at ASC, id ASC`,
      [spaceId],
    );

    const membersRes = await this.database.query<SpaceMemberRow>(
      `SELECT sm.space_id, sm.user_id, sm.role, sm.status, sm.joined_at, sm.left_at, sm.updated_at,
              p.display_name, p.avatar_resource_id
       FROM space_members sm
       JOIN profiles p ON p.user_id = sm.user_id
       WHERE sm.space_id = $1 AND sm.status = 'active'
       ORDER BY sm.joined_at ASC, sm.user_id ASC`,
      [spaceId],
    );

    const members: SpaceMemberPublicView[] = membersRes.rows.map((row) => ({
      userId: row.user_id,
      displayName: row.display_name ?? 'Learner',
      avatarResourceId: row.avatar_resource_id ?? null,
      role: row.role,
      status: row.status,
      joinedAt: toIsoString(row.joined_at),
    }));

    return {
      isMember: true,
      space: mapSpaceRow(spaceRow),
      role: actorMember.role,
      memberCount: Number(spaceRow.member_count ?? members.length),
      channels: channelsRes.rows.map(mapChannelRow),
      members,
    };
  }

  public async createInvite(
    actorId: string,
    spaceId: string,
    input: InviteCreate,
  ): Promise<{ token: string; invite: InviteMetadata }> {
    return this.database.withTransaction(async (client) => {
      const space = await this.requireStaffSpace(client, spaceId, actorId);
      if (space.status !== 'active') {
        throw new AppError(422, 'INVALID_STATE', 'Cannot create invites for a closed space');
      }

      const intendedUserId = input.intendedUserId ?? null;
      if (intendedUserId !== null) {
        const userCheck = await client.query<{ id: string }>(
          `SELECT id FROM users WHERE id = $1 AND status = 'active' LIMIT 1`,
          [intendedUserId],
        );
        if (!userCheck.rows[0]) {
          throw new AppError(404, 'NOT_FOUND', 'Intended user not found');
        }
      }

      const rawToken = randomBytes(32).toString('base64url');
      const tokenHash = hashInviteToken(rawToken);
      const expiresAt = new Date(Date.now() + input.expiresInHours * 3_600_000).toISOString();

      const res = await client.query<InviteRow>(
        `INSERT INTO invites (
           space_id, token_hash, created_by, intended_user_id, expires_at, max_uses, uses
         ) VALUES ($1, $2, $3, $4, $5::timestamptz, $6, 0)
         RETURNING id, space_id, token_hash, created_by, intended_user_id,
                   expires_at, max_uses, uses, revoked_at, created_at`,
        [spaceId, tokenHash, actorId, intendedUserId, expiresAt, input.maxUses],
      );
      const inviteRow = res.rows[0];
      if (!inviteRow) {
        throw new AppError(500, 'INTERNAL_ERROR', 'Failed to create invite');
      }

      return {
        token: rawToken,
        invite: mapInviteMetadata(inviteRow),
      };
    });
  }

  public async joinSpace(
    actorId: string,
    spaceId: string,
    token?: string,
  ): Promise<
    | { joined: true; alreadyMember: boolean; status: 'active'; role: MemberRole }
    | { joined: false; pendingRequest: true; joinRequest: { id: string; spaceId: string; status: string; createdAt: string } }
  > {
    return this.database.withTransaction(async (client) => {
      const spaceRes = await client.query<SpaceRow>(
        `SELECT id, owner_id, title, slug, description, rules, visibility,
                join_policy, status, version, created_at, updated_at
         FROM spaces
         WHERE id = $1
         FOR UPDATE`,
        [spaceId],
      );
      const space = spaceRes.rows[0];
      if (!space) {
        throw new AppError(404, 'NOT_FOUND', 'Space not found');
      }

      const memberRes = await client.query<SpaceMemberRow>(
        `SELECT space_id, user_id, role, status, joined_at, left_at, updated_at
         FROM space_members
         WHERE space_id = $1 AND user_id = $2
         FOR UPDATE`,
        [spaceId, actorId],
      );
      const existingMember = memberRes.rows[0];

      if (existingMember?.status === 'banned') {
        throw new AppError(403, 'FORBIDDEN', 'You are banned from this space');
      }

      if (space.status !== 'active') {
        if (!existingMember && space.visibility === 'private') {
          throw new AppError(404, 'NOT_FOUND', 'Space not found');
        }
        throw new AppError(422, 'INVALID_STATE', 'This space is closed');
      }

      if (token !== undefined) {
        const tokenHash = hashInviteToken(token);
        const inviteRes = await client.query<InviteRow>(
          `SELECT id, space_id, token_hash, created_by, intended_user_id,
                  expires_at, max_uses, uses, revoked_at, created_at
           FROM invites
           WHERE token_hash = $1
           FOR UPDATE`,
          [tokenHash],
        );
        const invite = inviteRes.rows[0];
        if (
          !invite ||
          invite.space_id !== spaceId ||
          invite.revoked_at !== null ||
          new Date(invite.expires_at).getTime() <= Date.now() ||
          (invite.intended_user_id !== null && invite.intended_user_id !== actorId)
        ) {
          throw new AppError(403, 'FORBIDDEN', 'Invalid or expired invite');
        }

        if (existingMember?.status === 'active') {
          return {
            joined: true,
            alreadyMember: true,
            status: 'active',
            role: existingMember.role,
          };
        }

        if (invite.uses >= invite.max_uses) {
          throw new AppError(409, 'CONFLICT', 'Invite has reached its maximum uses');
        }

        await client.query(
          `INSERT INTO space_members (space_id, user_id, role, status, joined_at, left_at)
           VALUES ($1, $2, 'member', 'active', now(), NULL)
           ON CONFLICT (space_id, user_id)
           DO UPDATE SET role = 'member', status = 'active', joined_at = now(), left_at = NULL, updated_at = now()`,
          [spaceId, actorId],
        );

        await client.query(
          `UPDATE invites SET uses = uses + 1, updated_at = now() WHERE id = $1`,
          [invite.id],
        );

        return {
          joined: true,
          alreadyMember: false,
          status: 'active',
          role: 'member',
        };
      }

      if (existingMember?.status === 'active') {
        return {
          joined: true,
          alreadyMember: true,
          status: 'active',
          role: existingMember.role,
        };
      }

      if (space.visibility === 'public' && space.join_policy === 'open') {
        await client.query(
          `INSERT INTO space_members (space_id, user_id, role, status, joined_at, left_at)
           VALUES ($1, $2, 'member', 'active', now(), NULL)
           ON CONFLICT (space_id, user_id)
           DO UPDATE SET role = 'member', status = 'active', joined_at = now(), left_at = NULL, updated_at = now()`,
          [spaceId, actorId],
        );
        return {
          joined: true,
          alreadyMember: false,
          status: 'active',
          role: 'member',
        };
      }

      if (space.visibility === 'public' && space.join_policy === 'approval') {
        const existingReq = await client.query<{
          id: string;
          space_id: string;
          status: string;
          created_at: Date | string;
        }>(
          `SELECT id, space_id, status, created_at
           FROM join_requests
           WHERE space_id = $1 AND user_id = $2 AND status = 'pending'
           LIMIT 1`,
          [spaceId, actorId],
        );
        const found = existingReq.rows[0];
        if (found) {
          return {
            joined: false,
            pendingRequest: true,
            joinRequest: {
              id: found.id,
              spaceId: found.space_id,
              status: found.status,
              createdAt: toIsoString(found.created_at),
            },
          };
        }

        const inserted = await client.query<{
          id: string;
          space_id: string;
          status: string;
          created_at: Date | string;
        }>(
          `INSERT INTO join_requests (space_id, user_id, status)
           VALUES ($1, $2, 'pending')
           RETURNING id, space_id, status, created_at`,
          [spaceId, actorId],
        );
        const reqRow = inserted.rows[0];
        if (!reqRow) {
          throw new AppError(500, 'INTERNAL_ERROR', 'Failed to create join request');
        }
        return {
          joined: false,
          pendingRequest: true,
          joinRequest: {
            id: reqRow.id,
            spaceId: reqRow.space_id,
            status: reqRow.status,
            createdAt: toIsoString(reqRow.created_at),
          },
        };
      }

      if (space.visibility === 'public') {
        throw new AppError(403, 'FORBIDDEN', 'An invite token is required to join this space');
      }

      throw new AppError(404, 'NOT_FOUND', 'Space not found');
    });
  }

  public async listJoinRequests(
    actorId: string,
    spaceId: string,
    statusFilter?: 'pending' | 'approved' | 'declined' | 'cancelled',
  ): Promise<{ data: JoinRequestView[] }> {
    return this.database.withTransaction(async (client) => {
      await this.requireStaffSpace(client, spaceId, actorId);

      const status = statusFilter ?? 'pending';
      const res = await client.query<JoinRequestRow>(
        `SELECT jr.id, jr.space_id, jr.user_id, jr.status, jr.reviewed_by, jr.reviewed_at,
                jr.created_at, p.display_name, p.avatar_resource_id
         FROM join_requests jr
         JOIN profiles p ON p.user_id = jr.user_id
         WHERE jr.space_id = $1 AND jr.status = $2
         ORDER BY jr.created_at ASC, jr.id ASC`,
        [spaceId, status],
      );

      return {
        data: res.rows.map((row) => ({
          id: row.id,
          spaceId: row.space_id,
          userId: row.user_id,
          displayName: row.display_name ?? 'Learner',
          avatarResourceId: row.avatar_resource_id ?? null,
          status: row.status,
          reviewedBy: row.reviewed_by,
          reviewedAt: row.reviewed_at ? toIsoString(row.reviewed_at) : null,
          createdAt: toIsoString(row.created_at),
        })),
      };
    });
  }

  public async reviewJoinRequest(
    actorId: string,
    spaceId: string,
    requestId: string,
    input: JoinRequestAction,
  ): Promise<{ id: string; spaceId: string; userId: string; status: string; reviewedAt: string }> {
    return this.database.withTransaction(async (client) => {
      const space = await this.requireStaffSpace(client, spaceId, actorId);

      const reqRes = await client.query<JoinRequestRow>(
        `SELECT id, space_id, user_id, status, reviewed_by, reviewed_at, created_at
         FROM join_requests
         WHERE id = $1 AND space_id = $2
         FOR UPDATE`,
        [requestId, spaceId],
      );
      const reqRow = reqRes.rows[0];
      if (!reqRow) {
        throw new AppError(404, 'NOT_FOUND', 'Join request not found');
      }
      if (reqRow.status !== 'pending') {
        throw new AppError(422, 'INVALID_STATE', 'Join request has already been reviewed');
      }

      if (input.action === 'approve') {
        if (space.status !== 'active') {
          throw new AppError(422, 'INVALID_STATE', 'Cannot approve requests for a closed space');
        }
        const targetMember = await client.query<SpaceMemberRow>(
          `SELECT space_id, user_id, role, status, joined_at, left_at, updated_at
           FROM space_members
           WHERE space_id = $1 AND user_id = $2
           FOR UPDATE`,
          [spaceId, reqRow.user_id],
        );
        const existing = targetMember.rows[0];
        if (existing?.status === 'banned') {
          throw new AppError(403, 'FORBIDDEN', 'Cannot approve a banned user');
        }
        if (!existing || existing.status !== 'active') {
          await client.query(
            `INSERT INTO space_members (space_id, user_id, role, status, joined_at, left_at)
             VALUES ($1, $2, 'member', 'active', now(), NULL)
             ON CONFLICT (space_id, user_id)
             DO UPDATE SET role = 'member', status = 'active', joined_at = now(), left_at = NULL, updated_at = now()`,
            [spaceId, reqRow.user_id],
          );
        }
      }

      const nextStatus = input.action === 'approve' ? 'approved' : 'declined';
      const updated = await client.query<JoinRequestRow>(
        `UPDATE join_requests
         SET status = $2, reviewed_by = $3, reviewed_at = now(), updated_at = now()
         WHERE id = $1
         RETURNING id, space_id, user_id, status, reviewed_by, reviewed_at, created_at`,
        [requestId, nextStatus, actorId],
      );
      const updatedRow = updated.rows[0];
      if (!updatedRow) {
        throw new AppError(500, 'INTERNAL_ERROR', 'Failed to update join request');
      }

      await client.query(
        `INSERT INTO notifications (user_id, type, object_type, object_id, payload_minimal)
         VALUES ($1, $2, 'space', $3, $4::jsonb)`,
        [
          reqRow.user_id,
          `join_request.${nextStatus}`,
          spaceId,
          JSON.stringify({ spaceId, requestId, status: nextStatus }),
        ],
      );

      return {
        id: updatedRow.id,
        spaceId: updatedRow.space_id,
        userId: updatedRow.user_id,
        status: updatedRow.status,
        reviewedAt: updatedRow.reviewed_at ? toIsoString(updatedRow.reviewed_at) : new Date().toISOString(),
      };
    });
  }

  public async updateMember(
    actorId: string,
    spaceId: string,
    targetUserId: string,
    patch: { role?: MemberRole; status?: 'active' | 'removed' | 'banned' },
  ): Promise<{ userId: string; role: MemberRole; status: MemberStatus; updatedAt: string }> {
    if (patch.role === undefined && patch.status === undefined) {
      throw new AppError(400, 'BAD_REQUEST', 'At least one of role or status must be provided');
    }

    const result = await this.database.withTransaction(async (client) => {
      const { actorRole } = await this.requireStaffSpaceWithRole(client, spaceId, actorId);

      const targetRes = await client.query<SpaceMemberRow>(
        `SELECT space_id, user_id, role, status, joined_at, left_at, updated_at
         FROM space_members
         WHERE space_id = $1 AND user_id = $2
         FOR UPDATE`,
        [spaceId, targetUserId],
      );
      const target = targetRes.rows[0];
      if (!target) {
        throw new AppError(404, 'NOT_FOUND', 'Space member not found');
      }

      if (target.role === 'owner') {
        throw new AppError(
          403,
          'FORBIDDEN',
          'Cannot modify the space owner; use ownership transfer instead',
        );
      }
      if (patch.role === 'owner') {
        throw new AppError(403, 'FORBIDDEN', 'Use ownership transfer to assign the owner role');
      }

      if (actorRole !== 'owner' && ROLE_RANK[target.role] >= ROLE_RANK[actorRole]) {
        throw new AppError(403, 'FORBIDDEN', 'Cannot modify a member with equal or higher role');
      }
      if (
        patch.role !== undefined &&
        actorRole !== 'owner' &&
        ROLE_RANK[patch.role] >= ROLE_RANK[actorRole]
      ) {
        throw new AppError(403, 'FORBIDDEN', 'Cannot promote a member to or above your own role');
      }

      if (patch.status === 'active' && target.status === 'banned' && ROLE_RANK[actorRole] < ROLE_RANK.admin) {
        throw new AppError(403, 'FORBIDDEN', 'Only owners and admins can reinstate banned members');
      }

      const nextRole = patch.role ?? target.role;
      const nextStatus = patch.status ?? target.status;
      const isRevoking =
        (nextStatus === 'removed' || nextStatus === 'banned') && target.status === 'active';

      const updated = await client.query<SpaceMemberRow>(
        `UPDATE space_members
         SET role = $3,
             status = $4,
             left_at = CASE WHEN $4 IN ('removed', 'banned') THEN now() WHEN $4 = 'active' THEN NULL ELSE left_at END,
             updated_at = now()
         WHERE space_id = $1 AND user_id = $2
         RETURNING space_id, user_id, role, status, joined_at, left_at, updated_at`,
        [spaceId, targetUserId, nextRole, nextStatus],
      );
      const updatedRow = updated.rows[0];
      if (!updatedRow) {
        throw new AppError(500, 'INTERNAL_ERROR', 'Failed to update member');
      }

      let channelIds: string[] = [];
      let sessionIds: string[] = [];
      if (isRevoking || nextStatus === 'removed' || nextStatus === 'banned') {
        const chRes = await client.query<{ id: string }>(
          `SELECT id FROM channels WHERE space_id = $1`,
          [spaceId],
        );
        channelIds = chRes.rows.map((r) => r.id);

        const sessRes = await client.query<{ id: string }>(
          `SELECT id FROM focus_sessions
           WHERE space_id = $1
              OR mission_id IN (SELECT id FROM missions WHERE space_id = $1)`,
          [spaceId],
        );
        sessionIds = sessRes.rows.map((r) => r.id);

        await client.query(
          `INSERT INTO outbox (type, aggregate_type, aggregate_id, scope, version, payload_minimal)
           VALUES ('membership.revoked', 'space', $1, $2, NULL, $3::jsonb)`,
          [
            spaceId,
            `space:${spaceId}`,
            JSON.stringify({ spaceId, userId: targetUserId, status: nextStatus }),
          ],
        );

        await client.query(
          `INSERT INTO notifications (user_id, type, object_type, object_id, payload_minimal)
           VALUES ($1, 'membership.revoked', 'space', $2, $3::jsonb)`,
          [targetUserId, spaceId, JSON.stringify({ spaceId, status: nextStatus })],
        );
      }

      return {
        member: {
          userId: updatedRow.user_id,
          role: updatedRow.role,
          status: updatedRow.status,
          updatedAt: toIsoString(updatedRow.updated_at),
        },
        revoked: nextStatus === 'removed' || nextStatus === 'banned',
        channelIds,
        sessionIds,
      };
    });

    if (result.revoked) {
      this.wsGateway.revokeUserScope(targetUserId, { kind: 'space', id: spaceId });
      for (const channelId of result.channelIds) {
        this.wsGateway.revokeUserScope(targetUserId, { kind: 'channel', id: channelId });
      }
      for (const sessionId of result.sessionIds) {
        this.wsGateway.revokeUserScope(targetUserId, { kind: 'session', id: sessionId });
      }
      this.wsGateway.broadcastEvent({
        type: 'membership.revoked',
        eventId: randomUUID(),
        scope: { kind: 'space', id: spaceId },
        version: 0,
        occurredAt: result.member.updatedAt,
        payload: { spaceId, userId: targetUserId, status: result.member.status },
      });
      this.wsGateway.broadcastEvent({
        type: 'membership.revoked',
        eventId: randomUUID(),
        scope: { kind: 'user', id: targetUserId },
        version: 0,
        occurredAt: result.member.updatedAt,
        payload: { spaceId, userId: targetUserId, status: result.member.status },
      });
    }

    return result.member;
  }

  public async transferOwnership(
    actorId: string,
    spaceId: string,
    newOwnerUserId: string,
  ): Promise<{ space: Space; previousOwnerId: string; newOwnerId: string }> {
    return this.database.withTransaction(async (client) => {
      const spaceRes = await client.query<SpaceRow>(
        `SELECT id, owner_id, title, slug, description, rules, visibility,
                join_policy, status, version, created_at, updated_at
         FROM spaces
         WHERE id = $1
         FOR UPDATE`,
        [spaceId],
      );
      const space = spaceRes.rows[0];
      if (!space) {
        throw new AppError(404, 'NOT_FOUND', 'Space not found');
      }

      const actorRes = await client.query<SpaceMemberRow>(
        `SELECT space_id, user_id, role, status, joined_at, left_at, updated_at
         FROM space_members
         WHERE space_id = $1 AND user_id = $2
         FOR UPDATE`,
        [spaceId, actorId],
      );
      const actorMember = actorRes.rows[0];
      if (!actorMember || actorMember.status !== 'active') {
        throw new AppError(404, 'NOT_FOUND', 'Space not found');
      }
      if (actorMember.role !== 'owner') {
        throw new AppError(403, 'FORBIDDEN', 'Only the space owner can transfer ownership');
      }
      if (newOwnerUserId === actorId) {
        throw new AppError(400, 'BAD_REQUEST', 'You are already the owner of this space');
      }

      const targetRes = await client.query<SpaceMemberRow>(
        `SELECT space_id, user_id, role, status, joined_at, left_at, updated_at
         FROM space_members
         WHERE space_id = $1 AND user_id = $2
         FOR UPDATE`,
        [spaceId, newOwnerUserId],
      );
      const targetMember = targetRes.rows[0];
      if (!targetMember || targetMember.status !== 'active') {
        throw new AppError(422, 'INVALID_STATE', 'New owner must be an active member of the space');
      }

      // Demote old owner FIRST so the partial unique active-owner index never collides.
      await client.query(
        `UPDATE space_members SET role = 'admin', updated_at = now()
         WHERE space_id = $1 AND user_id = $2`,
        [spaceId, actorId],
      );

      await client.query(
        `UPDATE space_members SET role = 'owner', updated_at = now()
         WHERE space_id = $1 AND user_id = $2`,
        [spaceId, newOwnerUserId],
      );

      const updatedSpaceRes = await client.query<SpaceRow>(
        `UPDATE spaces
         SET owner_id = $2, version = version + 1, updated_at = now()
         WHERE id = $1
         RETURNING id, owner_id, title, slug, description, rules, visibility,
                   join_policy, status, version, created_at, updated_at`,
        [spaceId, newOwnerUserId],
      );
      const updatedSpace = updatedSpaceRes.rows[0];
      if (!updatedSpace) {
        throw new AppError(500, 'INTERNAL_ERROR', 'Failed to transfer ownership');
      }

      return {
        space: mapSpaceRow(updatedSpace),
        previousOwnerId: actorId,
        newOwnerId: newOwnerUserId,
      };
    });
  }

  public async leaveSpace(actorId: string, spaceId: string): Promise<{ left: true; spaceId: string }> {
    const { channelIds, sessionIds } = await this.database.withTransaction(async (client) => {
      const spaceRes = await client.query<SpaceRow>(
        `SELECT id, owner_id, status FROM spaces WHERE id = $1 FOR UPDATE`,
        [spaceId],
      );
      if (!spaceRes.rows[0]) {
        throw new AppError(404, 'NOT_FOUND', 'Space not found');
      }

      const memberRes = await client.query<SpaceMemberRow>(
        `SELECT space_id, user_id, role, status, joined_at, left_at, updated_at
         FROM space_members
         WHERE space_id = $1 AND user_id = $2
         FOR UPDATE`,
        [spaceId, actorId],
      );
      const member = memberRes.rows[0];
      if (!member || member.status !== 'active') {
        throw new AppError(404, 'NOT_FOUND', 'Space membership not found');
      }

      if (member.role === 'owner') {
        const ownerCountRes = await client.query<{ cnt: number }>(
          `SELECT COUNT(*)::int AS cnt FROM space_members
           WHERE space_id = $1 AND role = 'owner' AND status = 'active'`,
          [spaceId],
        );
        if ((ownerCountRes.rows[0]?.cnt ?? 1) <= 1) {
          throw new AppError(
            422,
            'INVALID_STATE',
            'Transfer ownership or close the space before leaving',
          );
        }
      }

      await client.query(
        `UPDATE space_members SET status = 'left', left_at = now(), updated_at = now()
         WHERE space_id = $1 AND user_id = $2`,
        [spaceId, actorId],
      );

      const chRes = await client.query<{ id: string }>(
        `SELECT id FROM channels WHERE space_id = $1`,
        [spaceId],
      );
      const sessRes = await client.query<{ id: string }>(
        `SELECT id FROM focus_sessions
         WHERE space_id = $1
            OR mission_id IN (SELECT id FROM missions WHERE space_id = $1)`,
        [spaceId],
      );

      await client.query(
        `INSERT INTO outbox (type, aggregate_type, aggregate_id, scope, version, payload_minimal)
         VALUES ('membership.revoked', 'space', $1, $2, NULL, $3::jsonb)`,
        [spaceId, `space:${spaceId}`, JSON.stringify({ spaceId, userId: actorId, status: 'left' })],
      );

      return {
        channelIds: chRes.rows.map((r) => r.id),
        sessionIds: sessRes.rows.map((r) => r.id),
      };
    });

    this.wsGateway.revokeUserScope(actorId, { kind: 'space', id: spaceId });
    for (const channelId of channelIds) {
      this.wsGateway.revokeUserScope(actorId, { kind: 'channel', id: channelId });
    }
    for (const sessionId of sessionIds) {
      this.wsGateway.revokeUserScope(actorId, { kind: 'session', id: sessionId });
    }

    return { left: true, spaceId };
  }

  public async closeSpace(actorId: string, spaceId: string): Promise<Space> {
    const outcome = await this.database.withTransaction(async (client) => {
      const spaceRes = await client.query<SpaceRow>(
        `SELECT id, owner_id, title, slug, description, rules, visibility,
                join_policy, status, version, created_at, updated_at
         FROM spaces
         WHERE id = $1
         FOR UPDATE`,
        [spaceId],
      );
      const space = spaceRes.rows[0];
      if (!space) {
        throw new AppError(404, 'NOT_FOUND', 'Space not found');
      }

      const memberRes = await client.query<SpaceMemberRow>(
        `SELECT role, status FROM space_members
         WHERE space_id = $1 AND user_id = $2
         FOR UPDATE`,
        [spaceId, actorId],
      );
      const member = memberRes.rows[0];
      if (!member || member.status !== 'active') {
        throw new AppError(404, 'NOT_FOUND', 'Space not found');
      }
      if (member.role !== 'owner') {
        throw new AppError(403, 'FORBIDDEN', 'Only the space owner can close the space');
      }

      if (space.status === 'closed') {
        return { space: mapSpaceRow(space), channelIds: [] as string[], memberUserIds: [] as string[], newlyClosed: false };
      }

      const updated = await client.query<SpaceRow>(
        `UPDATE spaces
         SET status = 'closed', version = version + 1, updated_at = now()
         WHERE id = $1
         RETURNING id, owner_id, title, slug, description, rules, visibility,
                   join_policy, status, version, created_at, updated_at`,
        [spaceId],
      );
      const chRes = await client.query<{ id: string }>(
        `UPDATE channels SET status = 'closed', updated_at = now() WHERE space_id = $1 RETURNING id`,
        [spaceId],
      );
      const membersRes = await client.query<{ user_id: string }>(
        `SELECT user_id FROM space_members WHERE space_id = $1 AND status = 'active'`,
        [spaceId],
      );
      const updatedRow = updated.rows[0];
      if (!updatedRow) {
        throw new AppError(500, 'INTERNAL_ERROR', 'Failed to close space');
      }
      return {
        space: mapSpaceRow(updatedRow),
        channelIds: chRes.rows.map((r) => r.id),
        memberUserIds: membersRes.rows.map((r) => r.user_id),
        newlyClosed: true,
      };
    });

    if (outcome.newlyClosed) {
      for (const userId of outcome.memberUserIds) {
        this.wsGateway.revokeUserScope(userId, { kind: 'space', id: spaceId });
        for (const channelId of outcome.channelIds) {
          this.wsGateway.revokeUserScope(userId, { kind: 'channel', id: channelId });
        }
      }
    }

    return outcome.space;
  }

  public async listChannels(actorId: string, spaceId: string): Promise<{ data: Channel[] }> {
    const memberRes = await this.database.query<{ exists: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM space_members
         WHERE space_id = $1 AND user_id = $2 AND status = 'active'
       ) AS exists`,
      [spaceId, actorId],
    );
    if (!memberRes.rows[0]?.exists) {
      throw new AppError(404, 'NOT_FOUND', 'Space not found');
    }

    const res = await this.database.query<ChannelRow>(
      `SELECT id, space_id, connection_id, type, title, next_sequence, status, created_at, updated_at
       FROM channels
       WHERE space_id = $1
       ORDER BY created_at ASC, id ASC`,
      [spaceId],
    );
    return { data: res.rows.map(mapChannelRow) };
  }

  public async createChannel(
    actorId: string,
    spaceId: string,
    input: { type: 'discussion' | 'resources'; title: string },
  ): Promise<Channel> {
    return this.database.withTransaction(async (client) => {
      const space = await this.requireStaffSpace(client, spaceId, actorId);
      if (space.status !== 'active') {
        throw new AppError(422, 'INVALID_STATE', 'Cannot create channels in a closed space');
      }

      const res = await client.query<ChannelRow>(
        `INSERT INTO channels (space_id, connection_id, type, title, next_sequence, status)
         VALUES ($1, NULL, $2, $3, 1, 'active')
         RETURNING id, space_id, connection_id, type, title, next_sequence, status, created_at, updated_at`,
        [spaceId, input.type, input.title],
      );
      const row = res.rows[0];
      if (!row) {
        throw new AppError(500, 'INTERNAL_ERROR', 'Failed to create channel');
      }
      return mapChannelRow(row);
    });
  }

  private async requireStaffSpace(
    client: PoolClient,
    spaceId: string,
    actorId: string,
  ): Promise<SpaceRow> {
    const { space } = await this.requireStaffSpaceWithRole(client, spaceId, actorId);
    return space;
  }

  private async requireStaffSpaceWithRole(
    client: PoolClient,
    spaceId: string,
    actorId: string,
  ): Promise<{ space: SpaceRow; actorRole: MemberRole }> {
    const spaceRes = await client.query<SpaceRow>(
      `SELECT id, owner_id, title, slug, description, rules, visibility,
              join_policy, status, version, created_at, updated_at
       FROM spaces
       WHERE id = $1
       FOR UPDATE`,
      [spaceId],
    );
    const space = spaceRes.rows[0];
    if (!space) {
      throw new AppError(404, 'NOT_FOUND', 'Space not found');
    }

    const memberRes = await client.query<SpaceMemberRow>(
      `SELECT space_id, user_id, role, status, joined_at, left_at, updated_at
       FROM space_members
       WHERE space_id = $1 AND user_id = $2
       FOR UPDATE`,
      [spaceId, actorId],
    );
    const member = memberRes.rows[0];
    if (!member || member.status !== 'active') {
      throw new AppError(404, 'NOT_FOUND', 'Space not found');
    }
    if (!STAFF_ROLES.has(member.role)) {
      throw new AppError(403, 'FORBIDDEN', 'Staff permissions required');
    }
    return { space, actorRole: member.role };
  }
}
