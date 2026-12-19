import {
  AppealCreateSchema,
  ModerationActionSchema,
  ReportCreateSchema,
} from '@studyos/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  actOnReport,
  downloadDataExport,
  reviewAppeal,
} from '../lib/safety';

describe('EPIC-09 safety contract validation', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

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

  it('validates UUIDs and appeal resolution length client-side before fetch', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      actOnReport('not-a-uuid', {
        actionType: 'dismiss',
        targetType: 'user',
        targetId: '11111111-1111-4111-8111-111111111111',
        reason: 'Valid reason text',
      }),
    ).rejects.toThrow();

    await expect(reviewAppeal('not-a-uuid', 'Valid resolution')).rejects.toThrow();
    await expect(
      reviewAppeal('11111111-1111-4111-8111-111111111111', 'no'),
    ).rejects.toThrow();
    await expect(downloadDataExport('not-a-uuid')).rejects.toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
