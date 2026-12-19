import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const { Client } = pg;

const ADVISORY_LOCK_KEY = "studyos_schema_migrations";
const DEFAULT_MIGRATIONS_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../migrations",
);

export interface RunMigrationsOptions {
  databaseUrl?: string;
  migrationsDir?: string;
  checkOnly?: boolean;
}

export interface MigrationResult {
  applied: string[];
  pending: string[];
  alreadyApplied: string[];
}

interface MigrationFile {
  version: string;
  checksum: string;
  sql: string;
}

function sha256Hex(content: string): string {
  return createHash("sha256").update(content, "utf8").digest("hex");
}

async function loadMigrationFiles(migrationsDir: string): Promise<MigrationFile[]> {
  const entries = await readdir(migrationsDir, { withFileTypes: true });
  const sqlFiles = entries
    .filter((entry) => entry.isFile() && entry.name.endsWith(".sql"))
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b));

  const migrations: MigrationFile[] = [];
  for (const filename of sqlFiles) {
    const fullPath = path.join(migrationsDir, filename);
    const sql = await readFile(fullPath, "utf8");
    migrations.push({
      version: filename,
      checksum: sha256Hex(sql),
      sql,
    });
  }
  return migrations;
}

export async function runMigrations(
  options: RunMigrationsOptions = {},
): Promise<MigrationResult> {
  const databaseUrl = options.databaseUrl ?? process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error("DATABASE_URL is required to run database migrations.");
  }

  const migrationsDir = options.migrationsDir ?? DEFAULT_MIGRATIONS_DIR;
  const checkOnly = options.checkOnly ?? false;
  const files = await loadMigrationFiles(migrationsDir);

  const client = new Client({ connectionString: databaseUrl });
  await client.connect();

  let lockAcquired = false;
  try {
    await client.query("SELECT pg_advisory_lock(hashtext($1))", [ADVISORY_LOCK_KEY]);
    lockAcquired = true;

    if (!checkOnly) {
      await client.query(`
        CREATE TABLE IF NOT EXISTS schema_migrations (
          version text PRIMARY KEY,
          checksum text NOT NULL,
          applied_at timestamptz NOT NULL DEFAULT now()
        )
      `);
    }

    const appliedCheck = await client.query<{ exists: boolean }>(
      `SELECT to_regclass('public.schema_migrations') IS NOT NULL AS exists`,
    );
    const tableExists = appliedCheck.rows[0]?.exists === true;

    const appliedRows = tableExists
      ? await client.query<{ version: string; checksum: string }>(
          "SELECT version, checksum FROM schema_migrations ORDER BY version ASC",
        )
      : { rows: [] };

    const appliedMap = new Map<string, string>();
    for (const row of appliedRows.rows) {
      appliedMap.set(row.version, row.checksum);
    }

    const fileMap = new Map<string, MigrationFile>();
    for (const file of files) {
      fileMap.set(file.version, file);
    }

    // Fail fast on checksum drift for any already-applied migration.
    for (const file of files) {
      const recordedChecksum = appliedMap.get(file.version);
      if (recordedChecksum !== undefined && recordedChecksum !== file.checksum) {
        throw new Error(
          `Migration checksum drift detected for "${file.version}". ` +
            `Expected ${recordedChecksum}, got ${file.checksum}. ` +
            `Never edit applied migrations; add a new migration file instead.`,
        );
      }
    }

    for (const appliedVersion of appliedMap.keys()) {
      if (!fileMap.has(appliedVersion)) {
        throw new Error(
          `Applied migration "${appliedVersion}" is missing from ${migrationsDir}.`,
        );
      }
    }

    const alreadyApplied: string[] = [];
    const pending: string[] = [];
    for (const file of files) {
      if (appliedMap.has(file.version)) {
        alreadyApplied.push(file.version);
      } else {
        pending.push(file.version);
      }
    }

    if (checkOnly) {
      return { applied: [], pending, alreadyApplied };
    }

    const applied: string[] = [];
    for (const file of files) {
      if (appliedMap.has(file.version)) {
        continue;
      }

      await client.query("BEGIN");
      try {
        await client.query(file.sql);
        await client.query(
          "INSERT INTO schema_migrations (version, checksum) VALUES ($1, $2)",
          [file.version, file.checksum],
        );
        await client.query("COMMIT");
        applied.push(file.version);
      } catch (error) {
        await client.query("ROLLBACK");
        const message = error instanceof Error ? error.message : String(error);
        throw new Error(`Migration "${file.version}" failed: ${message}`, {
          cause: error,
        });
      }
    }

    return { applied, pending: [], alreadyApplied };
  } finally {
    if (lockAcquired) {
      try {
        await client.query("SELECT pg_advisory_unlock(hashtext($1))", [
          ADVISORY_LOCK_KEY,
        ]);
      } catch {
        // Connection teardown releases session-level advisory locks automatically.
      }
    }
    await client.end();
  }
}

async function main(): Promise<void> {
  const args = process.argv.slice(2).filter((arg) => arg !== "--");
  const checkOnly = args.includes("--check");

  const result = await runMigrations({ checkOnly });

  if (checkOnly) {
    if (result.pending.length > 0) {
      console.error(
        `Pending migrations (${result.pending.length}): ${result.pending.join(", ")}`,
      );
      process.exit(1);
    }
    console.log(
      `Migrations up to date (${result.alreadyApplied.length} applied, 0 pending).`,
    );
    return;
  }

  if (result.applied.length > 0) {
    console.log(`Applied migrations: ${result.applied.join(", ")}`);
  } else {
    console.log(
      `No pending migrations (${result.alreadyApplied.length} already applied).`,
    );
  }
}

const isMain =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
