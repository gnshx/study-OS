'use strict';

const durationInput = document.getElementById('default-duration');
const domainsInput = document.getElementById('blocked-domains');
const apiOriginInput = document.getElementById('api-origin');
const saveBtn = document.getElementById('save-btn');
const emergencyExitBtn = document.getElementById('emergency-exit-btn');
const statusMsg = document.getElementById('status-msg');

function sendMessage(payload) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(payload, (response) => {
      resolve(response || { ok: false, error: 'NO_RESPONSE' });
    });
  });
}

async function loadOptions() {
  const response = await sendMessage({ type: 'GET_STATE' });
  if (!response.ok || !response.state) {
    statusMsg.textContent = 'Could not load saved settings.';
    return;
  }
  durationInput.value = String(response.state.durationMinutes || 25);
  domainsInput.value = (response.state.blockedDomains || []).join('\n');
  apiOriginInput.value = response.state.apiOrigin || '';
}

saveBtn.addEventListener('click', async () => {
  const durationMinutes = Number.parseInt(durationInput.value, 10);
  const blockedDomains = domainsInput.value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const apiOrigin = apiOriginInput.value.trim();

  const response = await sendMessage({
    type: 'SAVE_OPTIONS',
    durationMinutes,
    blockedDomains,
    apiOrigin,
  });

  if (response.ok && response.state) {
    domainsInput.value = response.state.blockedDomains.join('\n');
    apiOriginInput.value = response.state.apiOrigin;
    durationInput.value = String(response.state.durationMinutes);
    statusMsg.textContent = `Saved ${response.state.blockedDomains.length} domain(s).`;
  } else {
    statusMsg.textContent = 'Failed to save settings.';
  }
});

emergencyExitBtn.addEventListener('click', async () => {
  const response = await sendMessage({ type: 'EMERGENCY_EXIT' });
  if (response.ok) {
    statusMsg.textContent = 'Focus Mode stopped and blocking rules cleared.';
  } else {
    statusMsg.textContent = 'Could not clear blocking rules.';
  }
});

void loadOptions();
