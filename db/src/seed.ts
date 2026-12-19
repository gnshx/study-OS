import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const { Client } = pg;

const SEED_ISSUER = "studyos-dev-fixture";
const TERMS_VERSION = "2026-12-01";
const SEED_ATTESTED_AT = "2026-12-01T00:00:00Z";

// Deterministic UUIDv4-formatted IDs for idempotent synthetic development data.
const IDS = {
  users: {
    alex: "10000000-0000-4000-8000-000000000001",
    maya: "10000000-0000-4000-8000-000000000002",
    devon: "10000000-0000-4000-8000-000000000003",
  },
  topics: {
    cs: "20000000-0000-4000-8000-000000000001",
    algorithms: "20000000-0000-4000-8000-000000000002",
    distributedSystems: "20000000-0000-4000-8000-000000000003",
    machineLearning: "20000000-0000-4000-8000-000000000004",
    operatingSystems: "20000000-0000-4000-8000-000000000005",
    databases: "20000000-0000-4000-8000-000000000006",
    researchMethods: "20000000-0000-4000-8000-000000000007",
  },
  goals: {
    alex: "30000000-0000-4000-8000-000000000001",
    maya: "30000000-0000-4000-8000-000000000002",
    devon: "30000000-0000-4000-8000-000000000003",
  },
  availability: {
    alex: "31000000-0000-4000-8000-000000000001",
    maya: "31000000-0000-4000-8000-000000000002",
    devon: "31000000-0000-4000-8000-000000000003",
  },
  space: "40000000-0000-4000-8000-000000000001",
  channels: {
    discussion: "41000000-0000-4000-8000-000000000001",
    resources: "41000000-0000-4000-8000-000000000002",
  },
  mission: "50000000-0000-4000-8000-000000000001",
  milestones: {
    foundations: "51000000-0000-4000-8000-000000000001",
    consensus: "51000000-0000-4000-8000-000000000002",
  },
  tasks: {
    flpProof: "52000000-0000-4000-8000-000000000001",
    lamportClocks: "52000000-0000-4000-8000-000000000002",
    raftLeader: "52000000-0000-4000-8000-000000000003",
    raftSafety: "52000000-0000-4000-8000-000000000004",
  },
} as const;

interface SyntheticUser {
  id: string;
  subject: string;
  email: string;
  displayName: string;
  universityLabel: string;
  fieldOfStudy: string;
  declaredLevel: "beginner" | "intermediate" | "advanced" | "researcher";
  style: "deep_solo" | "silent_cowork" | "active_discussion" | "mixed";
  timezone: string;
  bio: string;
  goalId: string;
  goalTitle: string;
  goalType: "coursework" | "research" | "self_study";
  availabilityId: string;
  weekday: number;
  localStart: string;
  localEnd: string;
  topicSlugs: string[];
}

const SYNTHETIC_USERS: SyntheticUser[] = [
  {
    id: IDS.users.alex,
    subject: "seed-alex",
    email: "alex@studyos.local",
    displayName: "Alex Rivera (Seed)",
    universityLabel: "Demo Institute of Technology",
    fieldOfStudy: "Computer Science",
    declaredLevel: "advanced",
    style: "active_discussion",
    timezone: "UTC",
    bio: "Synthetic adult seed learner focusing on distributed consensus and databases.",
    goalId: IDS.goals.alex,
    goalTitle: "Master Raft and Paxos invariants",
    goalType: "research",
    availabilityId: IDS.availability.alex,
    weekday: 2,
    localStart: "18:00:00",
    localEnd: "20:00:00",
    topicSlugs: ["cs", "distributed-systems", "databases"],
  },
  {
    id: IDS.users.maya,
    subject: "seed-maya",
    email: "maya@studyos.local",
    displayName: "Maya Patel (Seed)",
    universityLabel: "Demo Institute of Technology",
    fieldOfStudy: "Computer Science",
    declaredLevel: "intermediate",
    style: "silent_cowork",
    timezone: "UTC",
    bio: "Synthetic adult seed learner reviewing algorithms and operating systems.",
    goalId: IDS.goals.maya,
    goalTitle: "Complete distributed algorithms problem sets",
    goalType: "coursework",
    availabilityId: IDS.availability.maya,
    weekday: 2,
    localStart: "18:30:00",
    localEnd: "20:30:00",
    topicSlugs: ["cs", "algorithms", "distributed-systems", "operating-systems"],
  },
  {
    id: IDS.users.devon,
    subject: "seed-devon",
    email: "devon@studyos.local",
    displayName: "Devon Kim (Seed)",
    universityLabel: "Synthetic Open University",
    fieldOfStudy: "Machine Learning",
    declaredLevel: "researcher",
    style: "mixed",
    timezone: "UTC",
    bio: "Synthetic adult seed learner studying ML evaluation and research methods.",
    goalId: IDS.goals.devon,
    goalTitle: "Build reproducible benchmark evaluation workflow",
    goalType: "self_study",
    availabilityId: IDS.availability.devon,
    weekday: 4,
    localStart: "17:00:00",
    localEnd: "19:00:00",
    topicSlugs: ["cs", "machine-learning", "research-methods"],
  },
];

async function upsertTopic(
  client: pg.Client,
  id: string,
  slug: string,
  label: string,
  discipline: string,
  parentId: string | null,
): Promise<string> {
  const result = await client.query<{ id: string }>(
    `INSERT INTO topics (id, slug, label, discipline, parent_id)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (slug) DO UPDATE
       SET label = EXCLUDED.label,
           discipline = EXCLUDED.discipline,
           parent_id = EXCLUDED.parent_id
     RETURNING id`,
    [id, slug, label, discipline, parentId],
  );
  const row = result.rows[0];
  if (!row) {
    throw new Error(`Failed to upsert topic "${slug}".`);
  }
  return row.id;
}

export async function runSeed(databaseUrl?: string): Promise<void> {
  if (process.env.NODE_ENV === "production") {
    throw new Error("Refusing to run synthetic seed data when NODE_ENV=production.");
  }

  const connectionString = databaseUrl ?? process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error("DATABASE_URL is required to seed the database.");
  }

  const client = new Client({ connectionString });
  await client.connect();

  try {
    await client.query("BEGIN");

    // 1. Topic taxonomy (root + children)
    const topicIds = new Map<string, string>();
    const csId = await upsertTopic(
      client,
      IDS.topics.cs,
      "cs",
      "Computer Science",
      "Computer Science",
      null,
    );
    topicIds.set("cs", csId);

    const childTopics: Array<{ id: string; slug: string; label: string }> = [
      { id: IDS.topics.algorithms, slug: "algorithms", label: "Algorithms" },
      {
        id: IDS.topics.distributedSystems,
        slug: "distributed-systems",
        label: "Distributed Systems",
      },
      {
        id: IDS.topics.machineLearning,
        slug: "machine-learning",
        label: "Machine Learning",
      },
      {
        id: IDS.topics.operatingSystems,
        slug: "operating-systems",
        label: "Operating Systems",
      },
      { id: IDS.topics.databases, slug: "databases", label: "Databases" },
      {
        id: IDS.topics.researchMethods,
        slug: "research-methods",
        label: "Research Methods",
      },
    ];

    for (const topic of childTopics) {
      const id = await upsertTopic(
        client,
        topic.id,
        topic.slug,
        topic.label,
        "Computer Science",
        csId,
      );
      topicIds.set(topic.slug, id);
    }

    // 2. Synthetic adult users, profiles, goals, topics, languages, availability, preferences
    const userIds = new Map<string, string>();
    for (const user of SYNTHETIC_USERS) {
      const userResult = await client.query<{ id: string }>(
        `INSERT INTO users (
           id,
           external_issuer,
           external_subject,
           normalized_email,
           email_verified,
           status,
           adult_attested_at,
           terms_version,
           terms_accepted_at
         )
         VALUES ($1, $2, $3, $4, true, 'active', $5, $6, $5)
         ON CONFLICT (external_issuer, external_subject) DO UPDATE
           SET normalized_email = EXCLUDED.normalized_email,
               email_verified = true,
               status = 'active'
         RETURNING id`,
        [user.id, SEED_ISSUER, user.subject, user.email, SEED_ATTESTED_AT, TERMS_VERSION],
      );
      const userId = userResult.rows[0]?.id;
      if (!userId) {
        throw new Error(`Failed to upsert seed user "${user.email}".`);
      }
      userIds.set(user.subject, userId);

      await client.query(
        `INSERT INTO profiles (
           user_id,
           display_name,
           university_label,
           field_of_study,
           declared_level,
           bio,
           timezone,
           style,
           discoverable
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, true)
         ON CONFLICT (user_id) DO UPDATE
           SET display_name = EXCLUDED.display_name,
               university_label = EXCLUDED.university_label,
               field_of_study = EXCLUDED.field_of_study,
               declared_level = EXCLUDED.declared_level,
               bio = EXCLUDED.bio,
               timezone = EXCLUDED.timezone,
               style = EXCLUDED.style,
               discoverable = true`,
        [
          userId,
          user.displayName,
          user.universityLabel,
          user.fieldOfStudy,
          user.declaredLevel,
          user.bio,
          user.timezone,
          user.style,
        ],
      );

      await client.query(
        `INSERT INTO preferences (user_id, theme, memory_consent, timezone)
         VALUES ($1, 'system', false, $2)
         ON CONFLICT (user_id) DO NOTHING`,
        [userId, user.timezone],
      );

      await client.query(
        `INSERT INTO profile_goals (id, user_id, goal_type, title, active, visibility)
         VALUES ($1, $2, $3, $4, true, 'discoverable')
         ON CONFLICT (id) DO NOTHING`,
        [user.goalId, userId, user.goalType, user.goalTitle],
      );

      await client.query(
        `INSERT INTO profile_languages (user_id, language_tag)
         VALUES ($1, 'en')
         ON CONFLICT (user_id, language_tag) DO NOTHING`,
        [userId],
      );

      await client.query(
        `INSERT INTO availability_windows (id, user_id, weekday, local_start, local_end, timezone)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (id) DO NOTHING`,
        [
          user.availabilityId,
          userId,
          user.weekday,
          user.localStart,
          user.localEnd,
          user.timezone,
        ],
      );

      for (const slug of user.topicSlugs) {
        const topicId = topicIds.get(slug);
        if (!topicId) {
          throw new Error(`Missing seeded topic id for slug "${slug}".`);
        }
        await client.query(
          `INSERT INTO profile_topics (user_id, topic_id, declared_level)
           VALUES ($1, $2, $3)
           ON CONFLICT (user_id, topic_id) DO NOTHING`,
          [userId, topicId, user.declaredLevel],
        );
      }
    }

    const alexId = userIds.get("seed-alex")!;
    const mayaId = userIds.get("seed-maya")!;
    const devonId = userIds.get("seed-devon")!;

    // 3. Sample space + owner/members + default channels
    const spaceResult = await client.query<{ id: string }>(
      `INSERT INTO spaces (
         id,
         owner_id,
         title,
         slug,
         description,
         rules,
         visibility,
         join_policy,
         status
       )
       VALUES ($1, $2, $3, $4, $5, $6, 'public', 'open', 'active')
       ON CONFLICT (slug) DO UPDATE
         SET title = EXCLUDED.title,
             description = EXCLUDED.description
       RETURNING id`,
      [
        IDS.space,
        alexId,
        "Distributed Algorithms Lab",
        "distributed-algorithms-lab",
        "Synthetic study space for exploring logical clocks, fault tolerance, and consensus protocols.",
        "Keep discussions respectful, cite papers accurately, and never share unauthorized materials.",
      ],
    );
    const spaceId = spaceResult.rows[0]?.id;
    if (!spaceId) {
      throw new Error("Failed to upsert sample space.");
    }

    await client.query(
      `INSERT INTO space_members (space_id, user_id, role, status)
       VALUES
         ($1, $2, 'owner', 'active'),
         ($1, $3, 'member', 'active'),
         ($1, $4, 'member', 'active')
       ON CONFLICT (space_id, user_id) DO NOTHING`,
      [spaceId, alexId, mayaId, devonId],
    );

    await client.query(
      `INSERT INTO channels (id, space_id, type, title, status)
       VALUES
         ($1, $3, 'discussion', 'General Discussion', 'active'),
         ($2, $3, 'resources', 'Shared Papers & Notes', 'active')
       ON CONFLICT (id) DO NOTHING`,
      [IDS.channels.discussion, IDS.channels.resources, spaceId],
    );

    // 4. Sample space mission with milestones and tasks
    await client.query(
      `INSERT INTO missions (
         id,
         scope,
         owner_id,
         space_id,
         title,
         description,
         outcome,
         status,
         start_at
       )
       VALUES ($1, 'space', $2, $3, $4, $5, $6, 'active', $7)
       ON CONFLICT (id) DO NOTHING`,
      [
        IDS.mission,
        alexId,
        spaceId,
        "Consensus Protocols Foundations",
        "A two-milestone study track covering logical time, impossibility results, and Raft safety proofs.",
        "Explain leader election and log-matching safety properties with worked examples.",
        SEED_ATTESTED_AT,
      ],
    );

    await client.query(
      `INSERT INTO mission_members (mission_id, user_id, status)
       VALUES
         ($1, $2, 'active'),
         ($1, $3, 'active')
       ON CONFLICT (mission_id, user_id) DO NOTHING`,
      [IDS.mission, alexId, mayaId],
    );

    const milestone1Result = await client.query<{ id: string }>(
      `INSERT INTO milestones (id, mission_id, title, order_index, required)
       VALUES ($1, $2, $3, 0, true)
       ON CONFLICT (mission_id, order_index) DO UPDATE
         SET title = EXCLUDED.title
       RETURNING id`,
      [IDS.milestones.foundations, IDS.mission, "Time and Impossibility"],
    );
    const milestone1Id = milestone1Result.rows[0]!.id;

    const milestone2Result = await client.query<{ id: string }>(
      `INSERT INTO milestones (id, mission_id, title, order_index, required)
       VALUES ($1, $2, $3, 1, true)
       ON CONFLICT (mission_id, order_index) DO UPDATE
         SET title = EXCLUDED.title
       RETURNING id`,
      [IDS.milestones.consensus, IDS.mission, "Replicated State Machines (Raft)"],
    );
    const milestone2Id = milestone2Result.rows[0]!.id;

    const tasks: Array<{
      id: string;
      milestoneId: string;
      title: string;
      description: string;
      orderIndex: number;
    }> = [
      {
        id: IDS.tasks.lamportClocks,
        milestoneId: milestone1Id,
        title: "Work through Lamport happens-before examples",
        description: "Trace partial ordering across 3 concurrent processes.",
        orderIndex: 0,
      },
      {
        id: IDS.tasks.flpProof,
        milestoneId: milestone1Id,
        title: "Summarize assumptions behind FLP impossibility",
        description: "Distinguish asynchronous timing assumptions from crash faults.",
        orderIndex: 1,
      },
      {
        id: IDS.tasks.raftLeader,
        milestoneId: milestone2Id,
        title: "Trace Raft term numbers and leader election",
        description: "Verify why split votes are resolved with randomized timeouts.",
        orderIndex: 0,
      },
      {
        id: IDS.tasks.raftSafety,
        milestoneId: milestone2Id,
        title: "Check the Raft log-matching safety invariant",
        description: "Review leader completeness and commit-entry rules.",
        orderIndex: 1,
      },
    ];

    for (const task of tasks) {
      await client.query(
        `INSERT INTO tasks (id, milestone_id, title, description, order_index, required)
         VALUES ($1, $2, $3, $4, $5, true)
         ON CONFLICT (milestone_id, order_index) DO UPDATE
           SET title = EXCLUDED.title,
               description = EXCLUDED.description`,
        [task.id, task.milestoneId, task.title, task.description, task.orderIndex],
      );
    }

    await client.query("COMMIT");
    console.log(
      "Seed complete: 7 topics, 3 synthetic users, 1 space (distributed-algorithms-lab), 1 mission with 2 milestones and 4 tasks.",
    );
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    await client.end();
  }
}

const isMain =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  runSeed().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
