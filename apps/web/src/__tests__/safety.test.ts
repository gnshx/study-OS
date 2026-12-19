import {
  AppealCreateSchema,
  ModerationActionSchema,
  ReportCreateSchema,
} from '@studyos/contracts';
import { describe, expect, it } from 'vitest';

describe('EPIC-09 safety contract validation', () => {
  it('validates reports, reasoned moderation actions, and appeals', () => {
    expect(
      ReportCreateSchema.safeParse({
        targetType: 'user',
        targetId: '11111111-1111-4111-8111-111111111111',
        reason: 'harassment',
        contextNote: 'Repeated unwanted messages',
      }).success,
    ).toBe(true);

    expect(
      ModerationActionSchema.safeParse({
        actionType: 'warn',
        targetType: 'user',
        targetId: '11111111-1111-4111-8111-111111111111',
        reason: 'no',
      }).success,
    ).toBe(false);

    expect(
      AppealCreateSchema.safeParse({
        actionId: '11111111-1111-4111-8111-111111111111',
        explanation: 'I acknowledge the rule and request review.',
      }).success,
    ).toBe(true);
  });
});
