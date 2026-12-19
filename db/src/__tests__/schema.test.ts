import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runMigrations } from "../migrate.js";

const { Client } = pg;

const databaseUrl = process.env.DATABASE_URL;
const requireDb = process.env.REQUIRE_DB === "1";

if (requireDb && !databaseUrl) {
  throw new Error(
    "DATABASE_URL is required when REQUIRE_DB=1 (run via `pnpm db:test`).",
  );
}

if (!databaseUrl) {
  console.warn(
    "[studyos/db] Skipping real PostgreSQL schema tests because DATABASE_URL is not set. Run `pnpm db:test` with Postgres running to enforce them.",
  );
}

const describeDb = databaseUrl ? describe : describe.skip;

const MIGRATIONS_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../migrations",
);

async function expectPgErrorCode(
  client: pg.Client,
  fn: () => Promise<unknown>,
  expectedCode: string,
): Promise<void> {
  await client.query("SAVEPOINT sp_expect_err");
  try {
    await fn();
    throw new Error(`Expected PostgreSQL error code ${expectedCode}, but query succeeded.`);
  } catch (error) {
    await client.query("ROLLBACK TO SAVEPOINT sp_expect_err");
    const pgError = error as { code?: string; message?: string };
    if (pgError.code !== expectedCode) {
      throw new Error(
        `Expected PostgreSQL error code ${expectedCode}, got ${String(pgError.code)}: ${String(pgError.message)}`,
      );
    }
  } finally {
    await client.query("RELEASE SAVEPOINT sp_expect_err");
  }
}

describeDb("StudyOS PostgreSQL schema invariants", () => {
  let client: pg.Client;

  beforeAll(async () => {
    await runMigrations({ databaseUrl });
    client = new Client({ connectionString: databaseUrl });
    await client.connect();
    await client.query("BEGIN");
  });

  afterAll(async () => {
    if (client) {
      await client.query("ROLLBACK");
      await client.end();
    }
  });

  async function createUser(tag: string): Promise<string> {
    const id = randomUUID();
    await client.query(
      `INSERT INTO users (id, external_issuer, external_subject, normalized_email, email_verified, status)
       VALUES ($1, 'test-issuer', $2, $3, true, 'active')`,
      [id, `sub-${tag}-${id}`, `${tag}-${id}@studyos.local`],
    );
    return id;
  }

  async function createSpace(ownerId: string, tag: string): Promise<string> {
    const id = randomUUID();
    const slug = `space-${tag}-${id.slice(0, 8)}`;
    await client.query(
      `INSERT INTO spaces (id, owner_id, title, slug)
       VALUES ($1, $2, 'Test Space', $3)`,
      [id, ownerId, slug],
    );
    return id;
  }

  async function createMission(ownerId: string, spaceId: string): Promise<string> {
    const id = randomUUID();
    await client.query(
      `INSERT INTO missions (id, scope, owner_id, space_id, title)
       VALUES ($1, 'space', $2, $3, 'Test Mission')`,
      [id, ownerId, spaceId],
    );
    return id;
  }

  it("installs pgvector extension and supports vector(384) embeddings", async () => {
    const ext = await client.query<{ extname: string }>(
      "SELECT extname FROM pg_extension WHERE extname = 'vector'",
    );
    expect(ext.rows).toHaveLength(1);

    const col = await client.query<{ data_type: string; formatted: string }>(
      `SELECT udt_name AS data_type,
              format_type(a.atttypid, a.atttypmod) AS formatted
       FROM information_schema.columns c
       JOIN pg_attribute a ON a.attrelid = 'resource_chunks'::regclass AND a.attname = c.column_name
       WHERE c.table_name = 'resource_chunks' AND c.column_name = 'embedding'`,
    );
    expect(col.rows[0]?.formatted).toBe("vector(384)");
  });

  it("enforces ordered user pairs and requester membership on connections", async () => {
    const u1 = await createUser("conn1");
    const u2 = await createUser("conn2");
    const u3 = await createUser("conn3");
    const [low, high] = u1 < u2 ? [u1, u2] : [u2, u1];

    await expectPgErrorCode(
      client,
      () =>
        client.query(
          `INSERT INTO connections (user_low_id, user_high_id, requester_id)
           VALUES ($1, $2, $1)`,
          [high, low],
        ),
      "23514",
    );

    await expectPgErrorCode(
      client,
      () =>
        client.query(
          `INSERT INTO connections (user_low_id, user_high_id, requester_id)
           VALUES ($1, $2, $3)`,
          [low, high, u3],
        ),
      "23514",
    );

    await client.query(
      `INSERT INTO connections (user_low_id, user_high_id, requester_id)
       VALUES ($1, $2, $1)`,
      [low, high],
    );
  });

  it("rejects duplicate active owners per space while allowing historical left owners", async () => {
    const owner1 = await createUser("owner1");
    const owner2 = await createUser("owner2");
    const spaceId = await createSpace(owner1, "owners");

    await client.query(
      `INSERT INTO space_members (space_id, user_id, role, status)
       VALUES ($1, $2, 'owner', 'left')`,
      [spaceId, owner1],
    );
    await client.query(
      `INSERT INTO space_members (space_id, user_id, role, status)
       VALUES ($1, $2, 'owner', 'active')`,
      [spaceId, owner2],
    );

    await expectPgErrorCode(
      client,
      () =>
        client.query(
          `UPDATE space_members SET status = 'active'
           WHERE space_id = $1 AND user_id = $2`,
          [spaceId, owner1],
        ),
      "23505",
    );
  });

  it("allows NULL notebook_id for buddy ai_threads and rejects NULL for qa ai_threads", async () => {
    const owner = await createUser("thread");

    await client.query(
      `INSERT INTO ai_threads (owner_id, notebook_id, purpose)
       VALUES ($1, NULL, 'buddy')`,
      [owner],
    );

    await expectPgErrorCode(
      client,
      () =>
        client.query(
          `INSERT INTO ai_threads (owner_id, notebook_id, purpose)
           VALUES ($1, NULL, 'qa')`,
          [owner],
        ),
      "23514",
    );

    const notebookId = randomUUID();
    await client.query(
      `INSERT INTO notebooks (id, owner_id, scope, space_id, title)
       VALUES ($1, $2, 'personal', NULL, 'My Notebook')`,
      [notebookId, owner],
    );
    await client.query(
      `INSERT INTO ai_threads (owner_id, notebook_id, purpose)
       VALUES ($1, $2, 'qa')`,
      [owner, notebookId],
    );
  });

  it("enforces focus_sessions scope combinations and duration bounds", async () => {
    const owner = await createUser("focus");
    const spaceId = await createSpace(owner, "focus");
    const missionId = await createMission(owner, spaceId);
    const startAt = "2026-12-20T10:00:00Z";

    // Valid scopes: personal, space, mission (space_id NULL per ADR-002 correction).
    await client.query(
      `INSERT INTO focus_sessions (creator_id, scope, space_id, mission_id, title, planned_start_at, duration_seconds)
       VALUES
         ($1, 'personal', NULL, NULL, 'Solo', $4, 1500),
         ($1, 'space', $2, NULL, 'Space Room', $4, 1500),
         ($1, 'mission', NULL, $3, 'Mission Room', $4, 1500)`,
      [owner, spaceId, missionId, startAt],
    );

    // Invalid: mission with space_id populated.
    await expectPgErrorCode(
      client,
      () =>
        client.query(
          `INSERT INTO focus_sessions (creator_id, scope, space_id, mission_id, title, planned_start_at, duration_seconds)
           VALUES ($1, 'mission', $2, $3, 'Invalid Mission', $4, 1500)`,
          [owner, spaceId, missionId, startAt],
        ),
      "23514",
    );

    // Invalid: personal with space_id populated.
    await expectPgErrorCode(
      client,
      () =>
        client.query(
          `INSERT INTO focus_sessions (creator_id, scope, space_id, mission_id, title, planned_start_at, duration_seconds)
           VALUES ($1, 'personal', $2, NULL, 'Invalid Personal', $3, 1500)`,
          [owner, spaceId, startAt],
        ),
      "23514",
    );

    // Invalid: duration out of bounds.
    await expectPgErrorCode(
      client,
      () =>
        client.query(
          `INSERT INTO focus_sessions (creator_id, scope, space_id, mission_id, title, planned_start_at, duration_seconds)
           VALUES ($1, 'personal', NULL, NULL, 'Too Short', $2, 30)`,
          [owner, startAt],
        ),
      "23514",
    );
  });

  it("enforces resources scope consistency check", async () => {
    const owner = await createUser("res");
    const spaceId = await createSpace(owner, "res");

    await expectPgErrorCode(
      client,
      () =>
        client.query(
          `INSERT INTO resources (uploader_id, scope, space_id, title, kind)
           VALUES ($1, 'personal', $2, 'Bad Personal', 'pdf')`,
          [owner, spaceId],
        ),
      "23514",
    );

    await expectPgErrorCode(
      client,
      () =>
        client.query(
          `INSERT INTO resources (uploader_id, scope, space_id, title, kind)
           VALUES ($1, 'space', NULL, 'Bad Space', 'pdf')`,
          [owner],
        ),
      "23514",
    );
  });

  it("has normalized audit_log.target_id column", async () => {
    const cols = await client.query<{ column_name: string }>(
      `SELECT column_name
       FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'audit_log'
         AND column_name IN ('target_type', 'target_id')
       ORDER BY column_name`,
    );
    expect(cols.rows.map((row) => row.column_name)).toEqual([
      "target_id",
      "target_type",
    ]);

    const actor = await createUser("audit");
    const targetId = randomUUID();
    await client.query(
      `INSERT INTO audit_log (actor_id, action, target_type, target_id, request_id)
       VALUES ($1, 'space.closed', 'space', $2, 'req_test')`,
      [actor, targetId],
    );
  });

  it("enforces messages idempotency and sequence uniqueness", async () => {
    const owner = await createUser("msg");
    const spaceId = await createSpace(owner, "msg");
    const channelId = randomUUID();
    const clientMsgId = randomUUID();

    await client.query(
      `INSERT INTO channels (id, space_id, type, title)
       VALUES ($1, $2, 'discussion', 'Main')`,
      [channelId, spaceId],
    );

    await client.query(
      `INSERT INTO messages (channel_id, author_id, sequence, client_message_id, body_text)
       VALUES ($1, $2, 1, $3, 'hello')`,
      [channelId, owner, clientMsgId],
    );

    await expectPgErrorCode(
      client,
      () =>
        client.query(
          `INSERT INTO messages (channel_id, author_id, sequence, client_message_id, body_text)
           VALUES ($1, $2, 2, $3, 'duplicate client msg id')`,
          [channelId, owner, clientMsgId],
        ),
      "23505",
    );

    await expectPgErrorCode(
      client,
      () =>
        client.query(
          `INSERT INTO messages (channel_id, author_id, sequence, client_message_id, body_text)
           VALUES ($1, $2, 1, $3, 'duplicate seq')`,
          [channelId, owner, randomUUID()],
        ),
      "23505",
    );
  });

  it("defines partial index unpublished_outbox_idx on outbox", async () => {
    const idx = await client.query<{ indexdef: string }>(
      `SELECT indexdef
       FROM pg_indexes
       WHERE schemaname = 'public'
         AND tablename = 'outbox'
         AND indexname = 'unpublished_outbox_idx'`,
    );
    expect(idx.rows).toHaveLength(1);
    expect(idx.rows[0]?.indexdef).toContain("WHERE (published_at IS NULL)");
  });

  it("prevents topic hierarchy cycles via trigger", async () => {
    const a = randomUUID();
    const b = randomUUID();
    await client.query(
      `INSERT INTO topics (id, slug, label, discipline, parent_id)
       VALUES ($1, $2, 'Topic A', 'Test', NULL)`,
      [a, `topic-a-${a.slice(0, 8)}`],
    );
    await client.query(
      `INSERT INTO topics (id, slug, label, discipline, parent_id)
       VALUES ($1, $2, 'Topic B', 'Test', $3)`,
      [b, `topic-b-${b.slice(0, 8)}`, a],
    );

    await expectPgErrorCode(
      client,
      () =>
        client.query("UPDATE topics SET parent_id = $1 WHERE id = $2", [b, a]),
      "23514",
    );
  });

  it("rejects non-SHA256 invite token_hash and non-positive max_uses", async () => {
    const owner = await createUser("inv");
    const spaceId = await createSpace(owner, "inv");

    await expectPgErrorCode(
      client,
      () =>
        client.query(
          `INSERT INTO invites (space_id, token_hash, created_by, expires_at, max_uses)
           VALUES ($1, 'not-a-sha256-hex-digest', $2, now() + interval '1 day', 1)`,
          [spaceId, owner],
        ),
      "23514",
    );

    await expectPgErrorCode(
      client,
      () =>
        client.query(
          `INSERT INTO invites (space_id, token_hash, created_by, expires_at, max_uses)
           VALUES ($1, repeat('a', 64), $2, now() + interval '1 day', 0)`,
          [spaceId, owner],
        ),
      "23514",
    );
  });

  it("detects migration checksum drift and passes --check when clean", async () => {
    const cleanCheck = await runMigrations({ databaseUrl, checkOnly: true });
    expect(cleanCheck.pending).toEqual([]);
    expect(cleanCheck.alreadyApplied).toContain("0001_initial_schema.sql");

    const tmpDir = await mkdtemp(path.join(os.tmpdir(), "studyos-mig-drift-"));
    try {
      const originalSql = await readFile(
        path.join(MIGRATIONS_DIR, "0001_initial_schema.sql"),
        "utf8",
      );
      await writeFile(
        path.join(tmpDir, "0001_initial_schema.sql"),
        `${originalSql}\n-- drift test comment\n`,
        "utf8",
      );

      await expect(
        runMigrations({ databaseUrl, migrationsDir: tmpDir, checkOnly: true }),
      ).rejects.toThrow(/checksum drift/i);
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });
});
