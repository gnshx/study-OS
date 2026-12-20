export interface NotificationPrefsInput {
  notificationJson?: Record<string, boolean> | null;
  quietHoursJson?: {
    enabled?: boolean;
    startLocal?: string;
    endLocal?: string;
  } | null;
  timezone?: string | null;
}

const SAFETY_BYPASS_TYPES = new Set(['moderation.warning', 'membership.revoked']);

const TYPE_TO_CATEGORY_KEYS: Record<string, readonly string[]> = {
  'dm.message': ['dmMessages', 'dm', 'messages'],
  'space.message': ['spaceMessages', 'space', 'messages'],
  'connection.requested': ['connectionRequests', 'connections'],
  'connection.accepted': ['connectionAccepted', 'connections'],
  'join_request.approved': ['spaceRequests', 'spaces'],
  'join_request.declined': ['spaceRequests', 'spaces'],
};

function parseHhMmToMinutes(value: string | undefined): number | null {
  if (typeof value !== 'string') {
    return null;
  }
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value.trim());
  if (!match) {
    return null;
  }
  return Number(match[1]) * 60 + Number(match[2]);
}

function getLocalMinutesOfDay(now: Date, timezone: string): number {
  let formatter: Intl.DateTimeFormat;
  try {
    formatter = new Intl.DateTimeFormat('en-GB', {
      timeZone: timezone,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
  } catch {
    formatter = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'UTC',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
  }
  const parts = formatter.formatToParts(now);
  const hourPart = parts.find((p) => p.type === 'hour')?.value ?? '00';
  const minutePart = parts.find((p) => p.type === 'minute')?.value ?? '00';
  const hour = Number(hourPart) % 24;
  const minute = Number(minutePart);
  return hour * 60 + minute;
}

export function isWithinQuietHours(
  quietHours: NotificationPrefsInput['quietHoursJson'],
  timezone: string | null | undefined,
  now: Date,
): boolean {
  if (!quietHours || quietHours.enabled !== true) {
    return false;
  }
  const startMin = parseHhMmToMinutes(quietHours.startLocal);
  const endMin = parseHhMmToMinutes(quietHours.endLocal);
  if (startMin === null || endMin === null || startMin === endMin) {
    return false;
  }
  const currentMin = getLocalMinutesOfDay(now, timezone || 'UTC');
  if (startMin < endMin) {
    return currentMin >= startMin && currentMin < endMin;
  }
  // Overnight quiet window (e.g. 22:00 - 07:00)
  return currentMin >= startMin || currentMin < endMin;
}

export function shouldDeliverNotification(
  prefs: NotificationPrefsInput | null | undefined,
  type: string,
  now: Date = new Date(),
): boolean {
  if (SAFETY_BYPASS_TYPES.has(type)) {
    return true;
  }
  if (!prefs) {
    return true;
  }

  const toggles = prefs.notificationJson;
  if (toggles && typeof toggles === 'object') {
    if (Object.hasOwn(toggles, type) && toggles[type] === false) {
      return false;
    }
    const categoryKeys = TYPE_TO_CATEGORY_KEYS[type] ?? [];
    for (const key of categoryKeys) {
      if (Object.hasOwn(toggles, key) && typeof toggles[key] === 'boolean') {
        if (toggles[key] === false) {
          return false;
        }
        break;
      }
    }
  }

  if (isWithinQuietHours(prefs.quietHoursJson, prefs.timezone, now)) {
    return false;
  }

  return true;
}
