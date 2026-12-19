import {
  type Profile,
  type PublicProfileProjection,
  PublicProfileProjectionSchema,
} from '@studyos/contracts';

export interface PublicProfileProjectionOptions {
  matchReasons?: string[];
  hasScheduleOverlap?: boolean;
}

/**
 * Pure projection helper for partner discovery.
 * Strictly strips email, exact availability windows, private goals, timezone,
 * and any unexpected fields (e.g. birthDate) via PublicProfileProjectionSchema.
 */
export function toPublicProfileProjection(
  profile: Profile,
  options: PublicProfileProjectionOptions = {},
): PublicProfileProjection {
  const discoverableGoals = profile.goals
    .filter((goal) => goal.active && goal.visibility === 'discoverable')
    .map((goal) => ({
      goalType: goal.goalType,
      title: goal.title,
      intent: goal.intent,
    }));

  const candidate: PublicProfileProjection = {
    userId: profile.userId,
    displayName: profile.displayName,
    avatarResourceId: profile.avatarResourceId,
    universityLabel: profile.universityLabel,
    fieldOfStudy: profile.fieldOfStudy,
    declaredLevel: profile.declaredLevel,
    bio: profile.bio,
    style: profile.style,
    topicIds: [...profile.topicIds],
    languages: [...profile.languages],
    discoverableGoals,
    ...(options.matchReasons !== undefined ? { matchReasons: [...options.matchReasons] } : {}),
    ...(options.hasScheduleOverlap !== undefined
      ? { hasScheduleOverlap: options.hasScheduleOverlap }
      : {}),
  };

  return PublicProfileProjectionSchema.parse(candidate);
}
