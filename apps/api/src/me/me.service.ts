import { Inject, Injectable } from '@nestjs/common';
import {
  type DataRequest,
  type DataRequestCreate,
  DataRequestSchema,
  DataRequestStateSchema,
  DataRequestTypeSchema,
  type Goal,
  GoalSchema,
  GoalVisibilitySchema,
  type PreferencesUpdate,
  type Profile,
  ProfileSchema,
  type ProfileUpdate,
  type SessionUser,
  SessionUserSchema,
  type Theme,
  UserRoleSchema,
  UserStatusSchema,
} from '@studyos/contracts';
import type { QueryResult, QueryResultRow } from 'pg';
import { AppError } from '../common/app-error.js';
import { DATABASE_SERVICE } from '../config/tokens.js';
import type { DatabaseService } from '../database/database.service.js';
import { WsGatewayService } from '../realtime/ws-gateway.js';
import {
  assertValidIanaTimezone,
  computeOnboardingComplete,
  DEFAULT_PROFILE_TIMEZONE,
  formatLocalTime,
  fromDbDeclaredLevel,
  fromDbGoalType,
  fromDbStudyStyle,
  fromDbTheme,
  getPgErrorCode,
  type GoalCreateInput,
  LANGUAGE_TAG_REGEX,
  MEMORY_CONSENT_VERSION,
  parseNotificationJson,
  parseQuietHoursJson,
  type QuietHours,
  toDbDeclaredLevel,
  toDbGoalType,
  toDbStudyStyle,
  toIsoString,
} from './profile-mappers.js';

export interface PreferencesResponse {
  notificationJson: Record<string, boolean>;
  quietHoursJson: QuietHours | null;
  theme: Theme;
  memoryConsent: boolean;
  timezone: string;
}

export interface PreferencesUpdateResponse extends PreferencesResponse {
  discoverable: boolean;
}

export interface MeResponse {
  user: SessionUser;
  profile: Profile;
  preferences: PreferencesResponse;
}

interface UserRow {
  id: string;
  normalized_email: string | null;
  email_verified: boolean;
  status: string;
  platform_role: string;
  adult_attested_at: Date | string | null;
  terms_version: string | null;
  terms_accepted_at: Date | string | null;
  created_at: Date | string;
}

interface ProfileRow {
  user_id: string;
  display_name: string;
  avatar_resource_id: string | null;
  university_label: string | null;
  field_of_study: string | null;
  declared_level: string | null;
  bio: string | null;
  timezone: string;
  style: string | null;
  discoverable: boolean;
  created_at: Date | string;
  updated_at: Date | string;
}

interface GoalRow {
  id: string;
  user_id: string;
  goal_type: string;
  title: string;
  intent: string | null;
  active: boolean;
  visibility: string;
  created_at: Date | string;
  updated_at: Date | string;
}

interface AvailabilityRow {
  id: string;
  weekday: number;
  local_start: string;
  local_end: string;
  timezone: string;
}

interface PreferencesRow {
  notification_json: unknown;
  quiet_hours_json: unknown;
  theme: string;
  memory_consent: boolean;
  timezone: string;
}

interface DataRequestRow {
  id: string;
  user_id: string;
  type: string;
  state: string;
  requested_at: Date | string;
  completion_at: Date | string | null;
  expires_at: Date | string | null;
}

interface QueryExecutor {
  query<R extends QueryResultRow = QueryResultRow>(
    text: string,
    values?: unknown[],
  ): Promise<QueryResult<R>>;
}

const SELECT_USER_SQL = `
  SELECT
    id,
    normalized_email,
    email_verified,
    status,
    platform_role,
    adult_attested_at,
    terms_version,
    terms_accepted_at,
    created_at
  FROM users
  WHERE id = $1
  LIMIT 1
`;

const SELECT_PROFILE_SQL = `
  SELECT
    user_id,
    display_name,
    avatar_resource_id,
    university_label,
    field_of_study,
    declared_level,
    bio,
    timezone,
    style,
    discoverable,
    created_at,
    updated_at
  FROM profiles
  WHERE user_id = $1
  LIMIT 1
`;

const SELECT_TOPIC_IDS_SQL = `
  SELECT topic_id
  FROM profile_topics
  WHERE user_id = $1
  ORDER BY created_at ASC, topic_id ASC
`;

const SELECT_LANGUAGES_SQL = `
  SELECT language_tag
  FROM profile_languages
  WHERE user_id = $1
  ORDER BY language_tag ASC
`;

const SELECT_GOALS_SQL = `
  SELECT
    id,
    user_id,
    goal_type,
    title,
    intent,
    active,
    visibility,
    created_at,
    updated_at
  FROM profile_goals
  WHERE user_id = $1
  ORDER BY created_at ASC, id ASC
`;

const SELECT_AVAILABILITY_SQL = `
  SELECT id, weekday, local_start, local_end, timezone
  FROM availability_windows
  WHERE user_id = $1
  ORDER BY weekday ASC, local_start ASC, id ASC
`;

const SELECT_PREFERENCES_SQL = `
  SELECT notification_json, quiet_hours_json, theme, memory_consent, timezone
  FROM preferences
  WHERE user_id = $1
  LIMIT 1
`;

const ENSURE_PREFERENCES_SQL = `
  INSERT INTO preferences (user_id, notification_json, quiet_hours_json, theme, memory_consent, timezone)
  VALUES ($1, '{}'::jsonb, '{}'::jsonb, 'system', false, $2)
  ON CONFLICT (user_id) DO NOTHING
`;

function mapGoalRow(row: GoalRow): Goal {
  return GoalSchema.parse({
    id: row.id,
    userId: row.user_id,
    goalType: fromDbGoalType(row.goal_type),
    title: row.title,
    intent: row.intent ?? '',
    active: row.active,
    visibility: GoalVisibilitySchema.parse(row.visibility),
    createdAt: toIsoString(row.created_at),
    updatedAt: toIsoString(row.updated_at),
  });
}

@Injectable()
export class MeService {
  public constructor(
    @Inject(DATABASE_SERVICE) private readonly database: DatabaseService,
    @Inject(WsGatewayService) private readonly wsGateway: WsGatewayService,
  ) {}

  private async loadMe(executor: QueryExecutor, userId: string): Promise<MeResponse> {
    const userRes = await executor.query<UserRow>(SELECT_USER_SQL, [userId]);
    const profileRes = await executor.query<ProfileRow>(SELECT_PROFILE_SQL, [userId]);
    const topicsRes = await executor.query<{ topic_id: string }>(SELECT_TOPIC_IDS_SQL, [userId]);
    const languagesRes = await executor.query<{ language_tag: string }>(SELECT_LANGUAGES_SQL, [
      userId,
    ]);
    const goalsRes = await executor.query<GoalRow>(SELECT_GOALS_SQL, [userId]);
    const windowsRes = await executor.query<AvailabilityRow>(SELECT_AVAILABILITY_SQL, [userId]);
    const prefsRes = await executor.query<PreferencesRow>(SELECT_PREFERENCES_SQL, [userId]);

    const userRow = userRes.rows[0];
    const profileRow = profileRes.rows[0];
    if (!userRow || !profileRow) {
      throw new AppError(404, 'NOT_FOUND', 'Account profile not found');
    }

    const topicIds = topicsRes.rows.map((row) => row.topic_id);
    const languages = languagesRes.rows.map((row) => row.language_tag);
    const goals = goalsRes.rows.map(mapGoalRow);
    const availabilityWindows = windowsRes.rows.map((row) => ({
      id: row.id,
      weekday: Number(row.weekday),
      localStart: formatLocalTime(row.local_start),
      localEnd: formatLocalTime(row.local_end),
      timezone: row.timezone,
    }));

    const declaredLevel = fromDbDeclaredLevel(profileRow.declared_level);
    const profile = ProfileSchema.parse({
      userId: profileRow.user_id,
      displayName: profileRow.display_name,
      avatarResourceId: profileRow.avatar_resource_id,
      universityLabel: profileRow.university_label,
      fieldOfStudy: profileRow.field_of_study,
      declaredLevel,
      bio: profileRow.bio ?? '',
      timezone: profileRow.timezone,
      style: fromDbStudyStyle(profileRow.style),
      discoverable: profileRow.discoverable,
      topicIds,
      languages,
      goals,
      availabilityWindows,
      createdAt: toIsoString(profileRow.created_at),
      updatedAt: toIsoString(profileRow.updated_at),
    });

    const onboardingComplete = computeOnboardingComplete(
      profile.displayName,
      profile.declaredLevel,
      profile.topicIds.length,
    );

    const user = SessionUserSchema.parse({
      id: userRow.id,
      email: userRow.normalized_email,
      emailVerified: userRow.email_verified,
      status: UserStatusSchema.parse(userRow.status),
      role: UserRoleSchema.parse(userRow.platform_role),
      onboardingComplete,
      adultAttestedAt: toIsoString(userRow.adult_attested_at ?? userRow.created_at),
      termsVersion: userRow.terms_version ?? 'unknown',
      termsAcceptedAt: toIsoString(userRow.terms_accepted_at ?? userRow.created_at),
      createdAt: toIsoString(userRow.created_at),
    });

    const prefsRow = prefsRes.rows[0];
    const preferences: PreferencesResponse = prefsRow
      ? {
          notificationJson: parseNotificationJson(prefsRow.notification_json),
          quietHoursJson: parseQuietHoursJson(prefsRow.quiet_hours_json),
          theme: fromDbTheme(prefsRow.theme),
          memoryConsent: prefsRow.memory_consent,
          timezone: prefsRow.timezone,
        }
      : {
          notificationJson: {},
          quietHoursJson: null,
          theme: 'system',
          memoryConsent: false,
          timezone: DEFAULT_PROFILE_TIMEZONE,
        };

    return { user, profile, preferences };
  }

  public async getMe(userId: string): Promise<MeResponse> {
    return this.loadMe(this.database, userId);
  }

  public async updateProfile(userId: string, input: ProfileUpdate): Promise<MeResponse> {
    if (input.timezone !== undefined) {
      assertValidIanaTimezone(input.timezone);
    }
    if (input.availabilityWindows !== undefined) {
      for (const window of input.availabilityWindows) {
        assertValidIanaTimezone(window.timezone);
      }
    }
    if (input.languages !== undefined) {
      for (const tag of input.languages) {
        if (!LANGUAGE_TAG_REGEX.test(tag)) {
          throw new AppError(400, 'BAD_REQUEST', 'Invalid language tag format');
        }
      }
    }

    try {
      return await this.database.withTransaction(async (client) => {
        const existingRes = await client.query<{ declared_level: string | null }>(
          'SELECT declared_level FROM profiles WHERE user_id = $1 LIMIT 1 FOR UPDATE',
          [userId],
        );
        const existing = existingRes.rows[0];
        if (!existing) {
          throw new AppError(404, 'NOT_FOUND', 'Profile not found');
        }

        if (input.avatarResourceId !== undefined && input.avatarResourceId !== null) {
          const avatarRes = await client.query<{ id: string }>(
            `SELECT id
             FROM resources
             WHERE id = $1
               AND uploader_id = $2
               AND deleted_at IS NULL
               AND lifecycle <> 'deleted'
               AND kind = 'image'
             LIMIT 1`,
            [input.avatarResourceId, userId],
          );
          if (!avatarRes.rows[0]) {
            throw new AppError(400, 'BAD_REQUEST', 'Invalid avatar resource reference');
          }
        }

        const setClauses: string[] = [];
        const params: unknown[] = [userId];
        const pushParam = (column: string, value: unknown): void => {
          params.push(value);
          setClauses.push(`${column} = $${params.length}`);
        };

        if (input.displayName !== undefined) {
          pushParam('display_name', input.displayName);
        }
        if (input.avatarResourceId !== undefined) {
          pushParam('avatar_resource_id', input.avatarResourceId);
        }
        if (input.universityLabel !== undefined) {
          pushParam('university_label', input.universityLabel);
        }
        if (input.fieldOfStudy !== undefined) {
          pushParam('field_of_study', input.fieldOfStudy);
        }
        if (input.declaredLevel !== undefined) {
          pushParam('declared_level', toDbDeclaredLevel(input.declaredLevel));
        }
        if (input.bio !== undefined) {
          pushParam('bio', input.bio);
        }
        if (input.timezone !== undefined) {
          pushParam('timezone', input.timezone);
        }
        if (input.style !== undefined) {
          pushParam('style', toDbStudyStyle(input.style));
        }
        if (input.discoverable !== undefined) {
          pushParam('discoverable', input.discoverable);
        }

        if (setClauses.length > 0) {
          await client.query(
            `UPDATE profiles SET ${setClauses.join(', ')} WHERE user_id = $1`,
            params,
          );
        }

        if (input.topicIds !== undefined) {
          const uniqueTopicIds = Array.from(new Set(input.topicIds));
          if (uniqueTopicIds.length > 0) {
            const validTopicsRes = await client.query<{ id: string }>(
              'SELECT id FROM topics WHERE id = ANY($1::uuid[])',
              [uniqueTopicIds],
            );
            if (validTopicsRes.rows.length !== uniqueTopicIds.length) {
              throw new AppError(400, 'BAD_REQUEST', 'One or more topic IDs do not exist');
            }
          }

          await client.query('DELETE FROM profile_topics WHERE user_id = $1', [userId]);

          const effectiveLevel =
            input.declaredLevel !== undefined
              ? (toDbDeclaredLevel(input.declaredLevel) ?? 'intermediate')
              : (existing.declared_level ?? 'intermediate');

          for (const topicId of uniqueTopicIds) {
            await client.query(
              `INSERT INTO profile_topics (user_id, topic_id, declared_level)
               VALUES ($1, $2, $3)`,
              [userId, topicId, effectiveLevel],
            );
          }
        }

        if (input.languages !== undefined) {
          const uniqueLanguages = Array.from(new Set(input.languages));
          await client.query('DELETE FROM profile_languages WHERE user_id = $1', [userId]);
          for (const languageTag of uniqueLanguages) {
            await client.query(
              `INSERT INTO profile_languages (user_id, language_tag)
               VALUES ($1, $2)`,
              [userId, languageTag],
            );
          }
        }

        if (input.availabilityWindows !== undefined) {
          await client.query('DELETE FROM availability_windows WHERE user_id = $1', [userId]);
          for (const window of input.availabilityWindows) {
            if (window.localStart >= window.localEnd) {
              throw new AppError(400, 'BAD_REQUEST', 'localStart must be earlier than localEnd');
            }
            await client.query(
              `INSERT INTO availability_windows (user_id, weekday, local_start, local_end, timezone)
               VALUES ($1, $2, $3, $4, $5)`,
              [userId, window.weekday, window.localStart, window.localEnd, window.timezone],
            );
          }
        }

        return this.loadMe(client, userId);
      });
    } catch (error) {
      if (error instanceof AppError) {
        throw error;
      }
      const code = getPgErrorCode(error);
      if (code === '23503' || code === '23514' || code === '22P02') {
        throw new AppError(400, 'BAD_REQUEST', 'Invalid profile update reference or value');
      }
      throw error;
    }
  }

  public async addGoal(userId: string, input: GoalCreateInput): Promise<Goal> {
    const result = await this.database.query<GoalRow>(
      `INSERT INTO profile_goals (user_id, goal_type, title, intent, active, visibility)
       VALUES ($1, $2, $3, $4, true, $5)
       RETURNING id, user_id, goal_type, title, intent, active, visibility, created_at, updated_at`,
      [userId, toDbGoalType(input.goalType), input.title, input.intent, input.visibility],
    );
    const row = result.rows[0];
    if (!row) {
      throw new AppError(500, 'INTERNAL_ERROR', 'Failed to create goal');
    }
    return mapGoalRow(row);
  }

  public async deleteGoal(userId: string, goalId: string): Promise<{ ok: true }> {
    const result = await this.database.query<{ id: string }>(
      `DELETE FROM profile_goals
       WHERE id = $1 AND user_id = $2
       RETURNING id`,
      [goalId, userId],
    );
    if (result.rows.length === 0) {
      throw new AppError(404, 'NOT_FOUND', 'Goal not found');
    }
    return { ok: true };
  }

  public async updatePreferences(
    userId: string,
    input: PreferencesUpdate,
  ): Promise<PreferencesUpdateResponse> {
    if (input.timezone !== undefined) {
      assertValidIanaTimezone(input.timezone);
    }
    return this.database.withTransaction(async (client) => {
      await client.query(ENSURE_PREFERENCES_SQL, [userId, DEFAULT_PROFILE_TIMEZONE]);

      const setClauses: string[] = [];
      const params: unknown[] = [userId];
      const pushParam = (column: string, value: unknown): void => {
        params.push(value);
        setClauses.push(`${column} = $${params.length}`);
      };

      if (input.notificationJson !== undefined) {
        pushParam('notification_json', JSON.stringify(input.notificationJson));
      }
      if (input.quietHoursJson !== undefined) {
        pushParam('quiet_hours_json', JSON.stringify(input.quietHoursJson));
      }
      if (input.theme !== undefined) {
        pushParam('theme', input.theme);
      }
      if (input.memoryConsent !== undefined) {
        pushParam('memory_consent', input.memoryConsent);
        pushParam(
          'memory_consent_version',
          input.memoryConsent ? MEMORY_CONSENT_VERSION : null,
        );
      }
      if (input.timezone !== undefined) {
        pushParam('timezone', input.timezone);
      }

      if (setClauses.length > 0) {
        await client.query(
          `UPDATE preferences SET ${setClauses.join(', ')} WHERE user_id = $1`,
          params,
        );
      }

      if (input.discoverable !== undefined) {
        const profileUpdate = await client.query<{ user_id: string }>(
          'UPDATE profiles SET discoverable = $2 WHERE user_id = $1 RETURNING user_id',
          [userId, input.discoverable],
        );
        if (profileUpdate.rows.length === 0) {
          throw new AppError(404, 'NOT_FOUND', 'Profile not found');
        }
      }

      const prefsRes = await client.query<PreferencesRow>(SELECT_PREFERENCES_SQL, [userId]);
      const profileRes = await client.query<{ discoverable: boolean }>(
        'SELECT discoverable FROM profiles WHERE user_id = $1 LIMIT 1',
        [userId],
      );

      const prefsRow = prefsRes.rows[0];
      const profileRow = profileRes.rows[0];
      if (!prefsRow || !profileRow) {
        throw new AppError(404, 'NOT_FOUND', 'Preferences not found');
      }

      return {
        notificationJson: parseNotificationJson(prefsRow.notification_json),
        quietHoursJson: parseQuietHoursJson(prefsRow.quiet_hours_json),
        theme: fromDbTheme(prefsRow.theme),
        memoryConsent: prefsRow.memory_consent,
        timezone: prefsRow.timezone,
        discoverable: profileRow.discoverable,
      };
    });
  }

  public async createDataRequest(
    userId: string,
    input: DataRequestCreate,
    requestId: string | undefined,
  ): Promise<DataRequest> {
    if (input.confirm !== true) {
      throw new AppError(400, 'BAD_REQUEST', 'Explicit confirmation is required');
    }

    const dataRequest = await this.database.withTransaction(async (client) => {
      const insertRes = await client.query<DataRequestRow>(
        `INSERT INTO data_requests (user_id, type, state)
         VALUES ($1, $2, 'pending')
         RETURNING id, user_id, type, state, requested_at, completion_at, expires_at`,
        [userId, input.type],
      );
      const row = insertRes.rows[0];
      if (!row) {
        throw new AppError(500, 'INTERNAL_ERROR', 'Failed to create data request');
      }

      await client.query(
        `INSERT INTO audit_log (actor_id, action, target_type, target_id, scope_metadata, request_id)
         VALUES ($1, $2, 'user', $1, $3::jsonb, $4)`,
        [
          userId,
          `data_request.${input.type}`,
          JSON.stringify({ requestType: input.type, dataRequestId: row.id }),
          requestId ?? null,
        ],
      );

      if (input.type === 'delete') {
        await client.query(`UPDATE users SET status = 'deleting' WHERE id = $1`, [userId]);
        await client.query(`UPDATE profiles SET discoverable = false WHERE user_id = $1`, [userId]);
        await client.query(
          `UPDATE preferences SET memory_consent = false, memory_consent_version = NULL WHERE user_id = $1`,
          [userId],
        );
      }

      return DataRequestSchema.parse({
        id: row.id,
        userId: row.user_id,
        type: DataRequestTypeSchema.parse(row.type),
        state: DataRequestStateSchema.parse(row.state),
        requestedAt: toIsoString(row.requested_at),
        completionAt: row.completion_at ? toIsoString(row.completion_at) : null,
        expiresAt: row.expires_at ? toIsoString(row.expires_at) : null,
      });
    });

    if (input.type === 'delete') {
      this.wsGateway.revokeAllForUser(userId);
    }

    return dataRequest;
  }
}
