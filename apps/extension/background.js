'use strict';

const STORAGE_KEY = 'studyos_focusos_state';
const END_ALARM_NAME = 'studyos_focusos_end';
const DEFAULT_BLOCKED_DOMAINS = [
  'instagram.com',
  'tiktok.com',
  'x.com',
  'reddit.com',
];
const DEFAULT_DURATION_MINUTES = 25;
const MAX_RULE_COUNT = 200;

const DEFAULT_STATE = {
  active: false,
  endsAt: null,
  durationMinutes: DEFAULT_DURATION_MINUTES,
  blockedDomains: DEFAULT_BLOCKED_DOMAINS,
  apiOrigin: '',
};

function normalizeDomain(raw) {
  if (typeof raw !== 'string') {
    return null;
  }
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) {
    return null;
  }
  let candidate = trimmed;
  if (candidate.startsWith('http://') || candidate.startsWith('https://')) {
    try {
      candidate = new URL(candidate).hostname;
    } catch {
      return null;
    }
  } else {
    candidate = candidate.split('/')[0].split('?')[0].split('#')[0].split(':')[0];
  }
  candidate = candidate.replace(/^\.+/, '').replace(/^www\./, '').replace(/\.+$/, '');
  if (
    !candidate ||
    candidate.length > 253 ||
    !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(
      candidate,
    )
  ) {
    return null;
  }
  return candidate;
}

function normalizeDomains(list) {
  if (!Array.isArray(list)) {
    return [...DEFAULT_BLOCKED_DOMAINS];
  }
  const seen = new Set();
  const normalized = [];
  for (const item of list) {
    const domain = normalizeDomain(item);
    if (domain && !seen.has(domain)) {
      seen.add(domain);
      normalized.push(domain);
      if (normalized.length >= MAX_RULE_COUNT) {
        break;
      }
    }
  }
  return normalized;
}

function normalizeApiOrigin(raw) {
  if (typeof raw !== 'string') {
    return '';
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return '';
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return '';
    }
    if (parsed.username !== '' || parsed.password !== '') {
      return '';
    }
    return parsed.origin;
  } catch {
    return '';
  }
}

async function getState() {
  const stored = await chrome.storage.local.get(STORAGE_KEY);
  const raw = stored[STORAGE_KEY];
  if (!raw || typeof raw !== 'object') {
    return {
      ...DEFAULT_STATE,
      blockedDomains: [...DEFAULT_BLOCKED_DOMAINS],
    };
  }
  const durationMinutes =
    Number.isInteger(raw.durationMinutes) &&
    raw.durationMinutes >= 1 &&
    raw.durationMinutes <= 240
      ? raw.durationMinutes
      : DEFAULT_DURATION_MINUTES;
  const endsAt =
    typeof raw.endsAt === 'number' && Number.isFinite(raw.endsAt)
      ? raw.endsAt
      : null;
  return {
    active: Boolean(raw.active),
    endsAt,
    durationMinutes,
    blockedDomains: normalizeDomains(raw.blockedDomains),
    apiOrigin: normalizeApiOrigin(raw.apiOrigin),
  };
}

async function clearBlockingRules() {
  const existing = await chrome.declarativeNetRequest.getDynamicRules();
  const removeRuleIds = existing.map((rule) => rule.id);
  if (removeRuleIds.length > 0) {
    await chrome.declarativeNetRequest.updateDynamicRules({
      removeRuleIds,
      addRules: [],
    });
  }
}

async function applyBlockingRules(domains) {
  const existing = await chrome.declarativeNetRequest.getDynamicRules();
  const removeRuleIds = existing.map((rule) => rule.id);
  const redirectUrl = chrome.runtime.getURL('blocked.html');
  const addRules = domains.map((domain, index) => ({
    id: index + 1,
    priority: 1,
    action: {
      type: 'redirect',
      redirect: {
        url: redirectUrl,
      },
    },
    condition: {
      urlFilter: `||${domain}^`,
      resourceTypes: ['main_frame'],
    },
  }));
  await chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds,
    addRules,
  });
}

async function syncRulesWithState(state) {
  if (state.active && state.endsAt !== null && state.endsAt <= Date.now()) {
    const expired = {
      ...state,
      active: false,
      endsAt: null,
    };
    await chrome.storage.local.set({ [STORAGE_KEY]: expired });
    await chrome.alarms.clear(END_ALARM_NAME);
    await clearBlockingRules();
    return expired;
  }

  if (state.active) {
    await applyBlockingRules(state.blockedDomains);
    if (state.endsAt !== null) {
      await chrome.alarms.create(END_ALARM_NAME, { when: state.endsAt });
    } else {
      await chrome.alarms.clear(END_ALARM_NAME);
    }
  } else {
    await chrome.alarms.clear(END_ALARM_NAME);
    await clearBlockingRules();
  }
  return state;
}

async function emergencyExit() {
  const current = await getState();
  const next = {
    ...current,
    active: false,
    endsAt: null,
  };
  await chrome.storage.local.set({ [STORAGE_KEY]: next });
  await chrome.alarms.clear(END_ALARM_NAME);
  await clearBlockingRules();
  return next;
}

chrome.runtime.onInstalled.addListener(async () => {
  const state = await getState();
  await chrome.storage.local.set({ [STORAGE_KEY]: state });
  await syncRulesWithState(state);
});

chrome.runtime.onStartup.addListener(async () => {
  const state = await getState();
  await syncRulesWithState(state);
});

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name === END_ALARM_NAME) {
    await emergencyExit();
  }
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || typeof message !== 'object') {
    return false;
  }

  (async () => {
    switch (message.type) {
      case 'GET_STATE': {
        const state = await syncRulesWithState(await getState());
        return { ok: true, state };
      }
      case 'START_FOCUS': {
        const current = await getState();
        const requestedMinutes = Number(message.durationMinutes);
        const durationMinutes =
          Number.isInteger(requestedMinutes) &&
          requestedMinutes >= 1 &&
          requestedMinutes <= 240
            ? requestedMinutes
            : current.durationMinutes;
        const next = {
          ...current,
          active: true,
          durationMinutes,
          endsAt: Date.now() + durationMinutes * 60 * 1000,
        };
        await chrome.storage.local.set({ [STORAGE_KEY]: next });
        const synced = await syncRulesWithState(next);
        return { ok: true, state: synced };
      }
      case 'EMERGENCY_EXIT': {
        const next = await emergencyExit();
        return { ok: true, state: next };
      }
      case 'SAVE_OPTIONS': {
        const current = await getState();
        const domains = normalizeDomains(message.blockedDomains);
        const apiOrigin = normalizeApiOrigin(message.apiOrigin);
        const requestedMinutes = Number(message.durationMinutes);
        const durationMinutes =
          Number.isInteger(requestedMinutes) &&
          requestedMinutes >= 1 &&
          requestedMinutes <= 240
            ? requestedMinutes
            : current.durationMinutes;
        const next = {
          ...current,
          blockedDomains: domains,
          durationMinutes,
          apiOrigin,
        };
        await chrome.storage.local.set({ [STORAGE_KEY]: next });
        const synced = await syncRulesWithState(next);
        return { ok: true, state: synced };
      }
      default:
        return { ok: false, error: 'UNKNOWN_MESSAGE' };
    }
  })()
    .then((result) => sendResponse(result))
    .catch(() => sendResponse({ ok: false, error: 'EXTENSION_ERROR' }));

  return true;
});
