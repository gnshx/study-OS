import { randomUUID } from 'node:crypto';
import type { IncomingMessage, Server as HttpServer } from 'node:http';
import type { Duplex } from 'node:stream';
import { Inject, Injectable, type OnModuleDestroy } from '@nestjs/common';
import type { ApiEnv, Logger } from '@studyos/config';
import { type WsEvent, type WsEventScope, WsEventScopeSchema, z } from '@studyos/contracts';
import { type RawData, WebSocket, WebSocketServer } from 'ws';
import type { AuthVerifier } from '../auth/auth-verifier.interface.js';
import { API_ENV, API_LOGGER, AUTH_VERIFIER, DATABASE_SERVICE } from '../config/tokens.js';
import type { DatabaseService } from '../database/database.service.js';

export const WS_PATH = '/ws/v1';
const AUTH_TIMEOUT_MS = 5_000;
const MAX_PAYLOAD_BYTES = 16 * 1024;
const MAX_CONNECTIONS_PER_USER = 10;
const MAX_SUBSCRIPTIONS_PER_SOCKET = 50;
const WS_CLOSE_UNAUTHORIZED = 4001;
const WS_CLOSE_FORBIDDEN = 4003;

const ClientFrameSchema = z.discriminatedUnion('type', [
  z
    .object({
      type: z.literal('auth'),
      token: z.string().trim().min(1).max(4096),
    })
    .strict(),
  z
    .object({
      type: z.literal('subscribe'),
      scope: WsEventScopeSchema,
    })
    .strict(),
  z
    .object({
      type: z.literal('unsubscribe'),
      scope: WsEventScopeSchema,
    })
    .strict(),
  z
    .object({
      type: z.literal('ping'),
    })
    .strict(),
]);

type ClientFrame = z.infer<typeof ClientFrameSchema>;

interface ClientState {
  socket: WebSocket;
  userId: string | null;
  alive: boolean;
  subscriptions: Set<string>;
  authTimer: NodeJS.Timeout | null;
  authInFlight: boolean;
}

interface AuthUserRow {
  id: string;
  status: string;
}

const FORBIDDEN_QUERY_PARAMS = new Set([
  'token',
  'access_token',
  'id_token',
  'session',
  'bearer',
  'auth',
  'jwt',
]);

function scopeToKey(scope: WsEventScope): string {
  return `${scope.kind}:${scope.id}`;
}

function parseAllowedOrigins(rawCorsOrigin: string): Set<string> {
  const entries = rawCorsOrigin
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0 && entry !== '*');
  return new Set(entries);
}

function parseCookieHeader(cookieHeader: string | undefined, name: string): string | null {
  if (!cookieHeader) {
    return null;
  }
  const pairs = cookieHeader.split(';');
  for (const pair of pairs) {
    const eqIndex = pair.indexOf('=');
    if (eqIndex <= 0) {
      continue;
    }
    const key = pair.slice(0, eqIndex).trim();
    if (key !== name) {
      continue;
    }
    const rawValue = pair.slice(eqIndex + 1).trim();
    if (!rawValue) {
      return null;
    }
    try {
      return decodeURIComponent(rawValue);
    } catch {
      return rawValue;
    }
  }
  return null;
}

function writeHttpRejection(socket: Duplex, statusCode: number, statusText: string): void {
  if (!socket.writable) {
    socket.destroy();
    return;
  }
  socket.write(
    `HTTP/1.1 ${statusCode} ${statusText}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`,
  );
  socket.destroy();
}

function rawDataToString(data: RawData): string {
  if (typeof data === 'string') {
    return data;
  }
  if (Buffer.isBuffer(data)) {
    return data.toString('utf8');
  }
  if (Array.isArray(data)) {
    return Buffer.concat(data).toString('utf8');
  }
  return Buffer.from(data).toString('utf8');
}

function sendJson(socket: WebSocket, payload: Record<string, unknown>): void {
  if (socket.readyState !== WebSocket.OPEN) {
    return;
  }
  try {
    socket.send(JSON.stringify(payload));
  } catch {
    // Best-effort delivery; DB + outbox are source of truth.
  }
}

@Injectable()
export class WsGatewayService implements OnModuleDestroy {
  private readonly wss: WebSocketServer;
  private readonly clients = new Set<ClientState>();
  private readonly clientsByUser = new Map<string, Set<ClientState>>();
  private readonly clientsByScope = new Map<string, Set<ClientState>>();
  private readonly revocationEpochs = new Map<string, number>();
  private readonly attachedServers = new WeakSet<HttpServer>();
  private readonly allowedOrigins: Set<string>;
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private closed = false;

  private revocationKey(userId: string, scopeKey: string): string {
    return `${userId}\0${scopeKey}`;
  }

  private bumpRevocationEpoch(userId: string, scopeKey: string): void {
    const k = this.revocationKey(userId, scopeKey);
    const next = (this.revocationEpochs.get(k) ?? 0) + 1;
    this.revocationEpochs.set(k, next);
    if (this.revocationEpochs.size > 10_000) {
      const oldestKey = this.revocationEpochs.keys().next().value;
      if (typeof oldestKey === 'string') {
        this.revocationEpochs.delete(oldestKey);
      }
    }
  }

  public constructor(
    @Inject(API_ENV) private readonly env: ApiEnv,
    @Inject(API_LOGGER) private readonly logger: Logger,
    @Inject(AUTH_VERIFIER) private readonly verifier: AuthVerifier,
    @Inject(DATABASE_SERVICE) private readonly database: DatabaseService,
  ) {
    this.allowedOrigins = parseAllowedOrigins(env.CORS_ORIGIN);
    this.wss = new WebSocketServer({
      noServer: true,
      maxPayload: MAX_PAYLOAD_BYTES,
    });
  }

  public attachToServer(server: HttpServer): void {
    if (this.closed || this.attachedServers.has(server)) {
      return;
    }
    this.attachedServers.add(server);
    this.startHeartbeat();

    server.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
      void this.handleUpgrade(req, socket, head);
    });
  }

  public broadcastEvent(event: WsEvent): void {
    const key = scopeToKey(event.scope);
    const subscribers = this.clientsByScope.get(key);
    if (!subscribers || subscribers.size === 0) {
      return;
    }
    const payload = {
      type: event.type,
      eventId: event.eventId,
      scope: event.scope,
      version: event.version,
      occurredAt: event.occurredAt,
      payload: event.payload,
    };
    for (const client of subscribers) {
      if (client.userId !== null) {
        sendJson(client.socket, payload);
      }
    }
  }

  public revokeUserScope(userId: string, scope: WsEventScope): void {
    const key = scopeToKey(scope);
    this.bumpRevocationEpoch(userId, key);

    const userClients = this.clientsByUser.get(userId);
    if (!userClients || userClients.size === 0) {
      return;
    }
    const scopeClients = this.clientsByScope.get(key);
    for (const client of userClients) {
      if (!client.subscriptions.delete(key)) {
        continue;
      }
      scopeClients?.delete(client);
      sendJson(client.socket, {
        type: 'subscription.revoked',
        eventId: randomUUID(),
        scope,
      });
    }
    if (scopeClients && scopeClients.size === 0) {
      this.clientsByScope.delete(key);
    }
  }

  public async revokeUserDmChannels(userA: string, userB: string): Promise<void> {
    const [lowId, highId] = userA.toLowerCase() < userB.toLowerCase() ? [userA, userB] : [userB, userA];
    try {
      const res = await this.database.query<{ connection_id: string; channel_id: string | null }>(
        `SELECT conn.id AS connection_id, ch.id AS channel_id
         FROM connections conn
         LEFT JOIN channels ch ON ch.connection_id = conn.id AND ch.type = 'dm'
         WHERE conn.user_low_id = $1 AND conn.user_high_id = $2`,
        [lowId, highId],
      );
      for (const row of res.rows) {
        const connectionScope: WsEventScope = { kind: 'connection', id: row.connection_id };
        this.revokeUserScope(userA, connectionScope);
        this.revokeUserScope(userB, connectionScope);
        if (row.channel_id) {
          const channelScope: WsEventScope = { kind: 'channel', id: row.channel_id };
          this.revokeUserScope(userA, channelScope);
          this.revokeUserScope(userB, channelScope);
        }
      }
    } catch (error) {
      this.logger.warn('ws_revoke_dm_failed', {
        errorName: error instanceof Error ? error.name : typeof error,
      });
    }
  }

  public revokeAllForUser(userId: string): void {
    const userClients = this.clientsByUser.get(userId);
    if (!userClients) {
      return;
    }
    for (const client of Array.from(userClients)) {
      this.cleanupClient(client);
      try {
        client.socket.close(WS_CLOSE_FORBIDDEN, 'Access revoked');
      } catch {
        client.socket.terminate();
      }
    }
  }

  public async close(): Promise<void> {
    if (this.closed) {
      return;
    }
    this.closed = true;
    if (this.heartbeatTimer !== null) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    for (const client of Array.from(this.clients)) {
      this.cleanupClient(client);
      try {
        client.socket.close(1001, 'Server shutting down');
      } catch {
        client.socket.terminate();
      }
    }
    await new Promise<void>((resolve) => {
      this.wss.close(() => resolve());
    });
  }

  public async onModuleDestroy(): Promise<void> {
    await this.close();
  }

  private startHeartbeat(): void {
    if (this.heartbeatTimer !== null) {
      return;
    }
    const intervalMs = Math.max(5_000, this.env.WS_HEARTBEAT_SECONDS * 1_000);
    this.heartbeatTimer = setInterval(() => {
      for (const client of Array.from(this.clients)) {
        if (!client.alive) {
          this.cleanupClient(client);
          client.socket.terminate();
          continue;
        }
        client.alive = false;
        if (client.socket.readyState === WebSocket.OPEN) {
          try {
            client.socket.ping();
          } catch {
            this.cleanupClient(client);
            client.socket.terminate();
          }
        }
      }
    }, intervalMs);
    this.heartbeatTimer.unref();
  }

  private async handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): Promise<void> {
    let url: URL;
    try {
      url = new URL(req.url ?? '/', 'http://localhost');
    } catch {
      writeHttpRejection(socket, 400, 'Bad Request');
      return;
    }

    if (url.pathname !== WS_PATH) {
      writeHttpRejection(socket, 404, 'Not Found');
      return;
    }

    for (const param of url.searchParams.keys()) {
      if (FORBIDDEN_QUERY_PARAMS.has(param.toLowerCase())) {
        writeHttpRejection(socket, 400, 'Bad Request');
        return;
      }
    }

    const origin = req.headers.origin;
    if (typeof origin === 'string' && origin.length > 0 && !this.allowedOrigins.has(origin)) {
      writeHttpRejection(socket, 403, 'Forbidden');
      return;
    }

    const cookieToken = parseCookieHeader(req.headers.cookie, this.env.SESSION_COOKIE_NAME);
    let preAuthenticatedUserId: string | null = null;
    if (cookieToken !== null) {
      preAuthenticatedUserId = await this.verifyActiveUser(cookieToken);
      if (preAuthenticatedUserId === null) {
        writeHttpRejection(socket, 401, 'Unauthorized');
        return;
      }
    }

    if (preAuthenticatedUserId !== null) {
      const existingCount = this.clientsByUser.get(preAuthenticatedUserId)?.size ?? 0;
      if (existingCount >= MAX_CONNECTIONS_PER_USER) {
        writeHttpRejection(socket, 429, 'Too Many Requests');
        return;
      }
    }

    if (this.closed) {
      writeHttpRejection(socket, 503, 'Service Unavailable');
      return;
    }

    this.wss.handleUpgrade(req, socket, head, (ws) => {
      this.onConnection(ws, preAuthenticatedUserId);
    });
  }

  private onConnection(socket: WebSocket, preAuthenticatedUserId: string | null): void {
    const client: ClientState = {
      socket,
      userId: null,
      alive: true,
      subscriptions: new Set(),
      authTimer: null,
      authInFlight: false,
    };
    this.clients.add(client);

    socket.on('pong', () => {
      client.alive = true;
    });

    socket.on('close', () => {
      this.cleanupClient(client);
    });

    socket.on('error', () => {
      this.cleanupClient(client);
    });

    socket.on('message', (data) => {
      void this.handleMessage(client, data);
    });

    if (preAuthenticatedUserId !== null) {
      if (!this.registerAuthenticatedUser(client, preAuthenticatedUserId)) {
        sendJson(socket, {
          type: 'error',
          code: 'RATE_LIMITED',
          message: 'Too many active WebSocket connections',
        });
        this.cleanupClient(client);
        socket.close(WS_CLOSE_FORBIDDEN, 'Connection limit exceeded');
        return;
      }
      sendJson(socket, { type: 'auth.ok', userId: preAuthenticatedUserId });
    } else {
      client.authTimer = setTimeout(() => {
        if (client.userId === null) {
          sendJson(socket, {
            type: 'error',
            code: 'UNAUTHORIZED',
            message: 'Authentication timed out',
          });
          this.cleanupClient(client);
          socket.close(WS_CLOSE_UNAUTHORIZED, 'Authentication timeout');
        }
      }, AUTH_TIMEOUT_MS);
      client.authTimer.unref();
    }
  }

  private async handleMessage(client: ClientState, data: RawData): Promise<void> {
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawDataToString(data));
    } catch {
      sendJson(client.socket, {
        type: 'error',
        code: 'BAD_REQUEST',
        message: 'Invalid JSON frame',
      });
      return;
    }

    const parsedFrame = ClientFrameSchema.safeParse(parsedJson);
    if (!parsedFrame.success) {
      sendJson(client.socket, {
        type: 'error',
        code: 'BAD_REQUEST',
        message: 'Invalid WebSocket message',
      });
      return;
    }

    const frame: ClientFrame = parsedFrame.data;

    if (frame.type === 'ping') {
      sendJson(client.socket, { type: 'pong' });
      return;
    }

    if (frame.type === 'auth') {
      if (client.userId !== null) {
        sendJson(client.socket, {
          type: 'error',
          code: 'BAD_REQUEST',
          message: 'Already authenticated',
        });
        return;
      }
      if (client.authInFlight) {
        return;
      }
      client.authInFlight = true;
      const userId = await this.verifyActiveUser(frame.token);
      client.authInFlight = false;
      if (client.socket.readyState !== WebSocket.OPEN) {
        return;
      }
      if (userId === null) {
        sendJson(client.socket, {
          type: 'error',
          code: 'UNAUTHORIZED',
          message: 'Authentication failed',
        });
        this.cleanupClient(client);
        client.socket.close(WS_CLOSE_UNAUTHORIZED, 'Authentication failed');
        return;
      }
      if (!this.registerAuthenticatedUser(client, userId)) {
        sendJson(client.socket, {
          type: 'error',
          code: 'RATE_LIMITED',
          message: 'Too many active WebSocket connections',
        });
        this.cleanupClient(client);
        client.socket.close(WS_CLOSE_FORBIDDEN, 'Connection limit exceeded');
        return;
      }
      sendJson(client.socket, { type: 'auth.ok', userId });
      return;
    }

    if (client.userId === null) {
      sendJson(client.socket, {
        type: 'error',
        code: 'UNAUTHORIZED',
        message: 'Authentication required',
      });
      this.cleanupClient(client);
      client.socket.close(WS_CLOSE_UNAUTHORIZED, 'Authentication required');
      return;
    }

    if (frame.type === 'unsubscribe') {
      const key = scopeToKey(frame.scope);
      if (client.subscriptions.delete(key)) {
        const set = this.clientsByScope.get(key);
        set?.delete(client);
        if (set && set.size === 0) {
          this.clientsByScope.delete(key);
        }
      }
      sendJson(client.socket, { type: 'unsubscribed', scope: frame.scope });
      return;
    }

    const key = scopeToKey(frame.scope);
    if (!client.subscriptions.has(key) && client.subscriptions.size >= MAX_SUBSCRIPTIONS_PER_SOCKET) {
      sendJson(client.socket, {
        type: 'error',
        code: 'RATE_LIMITED',
        message: 'Too many active subscriptions on this connection',
        scope: frame.scope,
      });
      return;
    }

    const userIdAtStart = client.userId;
    const revEpochKey = this.revocationKey(userIdAtStart, key);
    const epochBeforeAuth = this.revocationEpochs.get(revEpochKey) ?? 0;

    const allowed = await this.authorizeScope(userIdAtStart, frame.scope);
    if (client.socket.readyState !== WebSocket.OPEN || client.userId !== userIdAtStart) {
      return;
    }
    const epochAfterAuth = this.revocationEpochs.get(revEpochKey) ?? 0;
    if (!allowed || epochAfterAuth !== epochBeforeAuth) {
      sendJson(client.socket, {
        type: 'error',
        code: 'FORBIDDEN',
        message: 'Subscription denied',
        scope: frame.scope,
      });
      return;
    }

    client.subscriptions.add(key);
    let scopeSet = this.clientsByScope.get(key);
    if (!scopeSet) {
      scopeSet = new Set();
      this.clientsByScope.set(key, scopeSet);
    }
    scopeSet.add(client);
    sendJson(client.socket, { type: 'subscribed', scope: frame.scope });
  }

  private registerAuthenticatedUser(client: ClientState, userId: string): boolean {
    let userSet = this.clientsByUser.get(userId);
    if (userSet && !userSet.has(client) && userSet.size >= MAX_CONNECTIONS_PER_USER) {
      return false;
    }
    if (client.authTimer !== null) {
      clearTimeout(client.authTimer);
      client.authTimer = null;
    }
    client.userId = userId;
    if (!userSet) {
      userSet = new Set();
      this.clientsByUser.set(userId, userSet);
    }
    userSet.add(client);
    return true;
  }

  private cleanupClient(client: ClientState): void {
    if (client.authTimer !== null) {
      clearTimeout(client.authTimer);
      client.authTimer = null;
    }
    if (!this.clients.delete(client)) {
      return;
    }
    if (client.userId !== null) {
      const userSet = this.clientsByUser.get(client.userId);
      userSet?.delete(client);
      if (userSet && userSet.size === 0) {
        this.clientsByUser.delete(client.userId);
      }
    }
    for (const key of client.subscriptions) {
      const scopeSet = this.clientsByScope.get(key);
      scopeSet?.delete(client);
      if (scopeSet && scopeSet.size === 0) {
        this.clientsByScope.delete(key);
      }
    }
    client.subscriptions.clear();
    client.userId = null;
  }

  private async verifyActiveUser(token: string): Promise<string | null> {
    try {
      const identity = await this.verifier.verify(token);
      const res = await this.database.query<AuthUserRow>(
        `SELECT id, status
         FROM users
         WHERE external_issuer = $1 AND external_subject = $2
         LIMIT 1`,
        [identity.issuer, identity.subject],
      );
      const row = res.rows[0];
      if (!row || row.status !== 'active') {
        return null;
      }
      return row.id;
    } catch {
      return null;
    }
  }

  private async authorizeScope(userId: string, scope: WsEventScope): Promise<boolean> {
    try {
      switch (scope.kind) {
        case 'user':
          return scope.id === userId;

        case 'space': {
          const res = await this.database.query<{ allowed: boolean }>(
            `SELECT EXISTS (
               SELECT 1 FROM space_members
               WHERE space_id = $1 AND user_id = $2 AND status = 'active'
             ) AS allowed`,
            [scope.id, userId],
          );
          return res.rows[0]?.allowed === true;
        }

        case 'channel': {
          const res = await this.database.query<{ allowed: boolean }>(
            `SELECT EXISTS (
               SELECT 1
               FROM channels ch
               LEFT JOIN connections conn ON conn.id = ch.connection_id
               WHERE ch.id = $1
                 AND (
                   (
                     ch.space_id IS NOT NULL
                     AND EXISTS (
                       SELECT 1 FROM space_members sm
                       WHERE sm.space_id = ch.space_id AND sm.user_id = $2 AND sm.status = 'active'
                     )
                   )
                   OR (
                     ch.connection_id IS NOT NULL
                     AND conn.status = 'accepted'
                     AND ($2 = conn.user_low_id OR $2 = conn.user_high_id)
                     AND NOT EXISTS (
                       SELECT 1 FROM blocks b
                       WHERE (b.blocker_id = conn.user_low_id AND b.blocked_id = conn.user_high_id)
                          OR (b.blocker_id = conn.user_high_id AND b.blocked_id = conn.user_low_id)
                     )
                   )
                 )
             ) AS allowed`,
            [scope.id, userId],
          );
          return res.rows[0]?.allowed === true;
        }

        case 'connection': {
          const res = await this.database.query<{ allowed: boolean }>(
            `SELECT EXISTS (
               SELECT 1 FROM connections conn
               WHERE conn.id = $1
                 AND ($2 = conn.user_low_id OR $2 = conn.user_high_id)
                 AND NOT EXISTS (
                   SELECT 1 FROM blocks b
                   WHERE (b.blocker_id = conn.user_low_id AND b.blocked_id = conn.user_high_id)
                      OR (b.blocker_id = conn.user_high_id AND b.blocked_id = conn.user_low_id)
                 )
             ) AS allowed`,
            [scope.id, userId],
          );
          return res.rows[0]?.allowed === true;
        }

        case 'mission': {
          const res = await this.database.query<{ allowed: boolean }>(
            `SELECT EXISTS (
               SELECT 1 FROM missions m
               WHERE m.id = $1
                 AND (
                   (m.scope = 'personal' AND (
                     m.owner_id = $2
                     OR EXISTS (
                       SELECT 1 FROM mission_members mm
                       WHERE mm.mission_id = m.id AND mm.user_id = $2 AND mm.status = 'active'
                     )
                   ))
                   OR (
                     m.scope = 'space'
                     AND EXISTS (
                       SELECT 1 FROM space_members sm
                       WHERE sm.space_id = m.space_id AND sm.user_id = $2 AND sm.status = 'active'
                     )
                     AND (
                       m.owner_id = $2
                       OR EXISTS (
                         SELECT 1 FROM mission_members mm
                         WHERE mm.mission_id = m.id AND mm.user_id = $2 AND mm.status = 'active'
                       )
                     )
                   )
                 )
             ) AS allowed`,
            [scope.id, userId],
          );
          return res.rows[0]?.allowed === true;
        }

        case 'session': {
          const res = await this.database.query<{ allowed: boolean }>(
            `SELECT EXISTS (
               SELECT 1 FROM focus_sessions fs
               WHERE fs.id = $1
                 AND (
                   (
                     fs.scope = 'personal'
                     AND (
                       fs.creator_id = $2
                       OR EXISTS (
                         SELECT 1 FROM session_participants sp
                         WHERE sp.session_id = fs.id AND sp.user_id = $2
                       )
                     )
                   )
                   OR (
                     fs.scope = 'space'
                     AND fs.space_id IS NOT NULL
                     AND EXISTS (
                       SELECT 1 FROM space_members sm
                       WHERE sm.space_id = fs.space_id AND sm.user_id = $2 AND sm.status = 'active'
                     )
                   )
                   OR (
                     fs.scope = 'mission'
                     AND fs.mission_id IS NOT NULL
                     AND EXISTS (
                       SELECT 1 FROM missions m
                       WHERE m.id = fs.mission_id
                         AND (
                           (m.scope = 'personal' AND (
                             m.owner_id = $2
                             OR EXISTS (
                               SELECT 1 FROM mission_members mm
                               WHERE mm.mission_id = m.id AND mm.user_id = $2 AND mm.status = 'active'
                             )
                           ))
                           OR (
                             m.scope = 'space'
                             AND EXISTS (
                               SELECT 1 FROM space_members sm
                               WHERE sm.space_id = m.space_id AND sm.user_id = $2 AND sm.status = 'active'
                             )
                             AND (
                               m.owner_id = $2
                               OR EXISTS (
                                 SELECT 1 FROM mission_members mm
                                 WHERE mm.mission_id = m.id AND mm.user_id = $2 AND mm.status = 'active'
                               )
                             )
                           )
                         )
                     )
                   )
                 )
             ) AS allowed`,
            [scope.id, userId],
          );
          return res.rows[0]?.allowed === true;
        }

        case 'resource': {
          const res = await this.database.query<{ allowed: boolean }>(
            `SELECT EXISTS (
               SELECT 1 FROM resources r
               WHERE r.id = $1
                 AND r.deleted_at IS NULL
                 AND (
                   (r.scope = 'personal' AND r.uploader_id = $2)
                   OR (
                     r.scope = 'space'
                     AND r.space_id IS NOT NULL
                     AND EXISTS (
                       SELECT 1 FROM space_members sm
                       WHERE sm.space_id = r.space_id AND sm.user_id = $2 AND sm.status = 'active'
                     )
                   )
                 )
             ) AS allowed`,
            [scope.id, userId],
          );
          return res.rows[0]?.allowed === true;
        }

        case 'job': {
          const res = await this.database.query<{ allowed: boolean }>(
            `SELECT EXISTS (
               SELECT 1 FROM jobs
               WHERE id = $1 AND requested_by = $2
             ) AS allowed`,
            [scope.id, userId],
          );
          return res.rows[0]?.allowed === true;
        }
      }
    } catch (error) {
      this.logger.warn('ws_authorize_scope_failed', {
        scopeKind: scope.kind,
        errorName: error instanceof Error ? error.name : typeof error,
      });
      return false;
    }
  }
}
