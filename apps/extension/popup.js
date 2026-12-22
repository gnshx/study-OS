'use strict';

const statusBadge = document.getElementById('status-badge');
const timerDisplay = document.getElementById('timer-display');
const durationInput = document.getElementById('duration-input');
const toggleBtn = document.getElementById('toggle-btn');
const emergencyExitBtn = document.getElementById('emergency-exit-btn');
const domainSummary = document.getElementById('domain-summary');
const feedback = document.getElementById('feedback');

let currentState = null;
let countdownTimer = null;

function formatRemaining(ms) {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

function sendMessage(payload) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(payload, (response) => {
      resolve(response || { ok: false, error: 'NO_RESPONSE' });
    });
  });
}

function renderState(state) {
  currentState = state;
  if (countdownTimer !== null) {
    clearInterval(countdownTimer);
    countdownTimer = null;
  }

  durationInput.value = String(state.durationMinutes || 25);
  domainSummary.textContent = `${state.blockedDomains.length} domain(s) configured (opt-in only).`;

  if (state.active) {
    statusBadge.textContent = 'Focus Active';
    statusBadge.classList.add('active');
    toggleBtn.textContent = 'Restart Focus Timer';
    const updateClock = () => {
      if (!currentState || !currentState.active || !currentState.endsAt) {
        timerDisplay.textContent = '--:--';
        return;
      }
      const remaining = currentState.endsAt - Date.now();
      if (remaining <= 0) {
        timerDisplay.textContent = '00:00';
        void refreshState();
        return;
      }
      timerDisplay.textContent = formatRemaining(remaining);
    };
    updateClock();
    countdownTimer = setInterval(updateClock, 1000);
  } else {
    statusBadge.textContent = 'Paused';
    statusBadge.classList.remove('active');
    timerDisplay.textContent = '--:--';
    toggleBtn.textContent = 'Start Focus Mode';
  }
}

async function refreshState() {
  const response = await sendMessage({ type: 'GET_STATE' });
  if (response.ok && response.state) {
    renderState(response.state);
  } else {
    feedback.textContent = 'Could not read extension state.';
  }
}

toggleBtn.addEventListener('click', async () => {
  const durationMinutes = Number.parseInt(durationInput.value, 10);
  const safeMinutes =
    Number.isInteger(durationMinutes) && durationMinutes >= 1 && durationMinutes <= 240
      ? durationMinutes
      : 25;
  const response = await sendMessage({
    type: 'START_FOCUS',
    durationMinutes: safeMinutes,
  });
  if (response.ok && response.state) {
    renderState(response.state);
    feedback.textContent = `Focus mode started for ${safeMinutes} minute(s).`;
  } else {
    feedback.textContent = 'Could not start Focus Mode.';
  }
});

emergencyExitBtn.addEventListener('click', async () => {
  const response = await sendMessage({ type: 'EMERGENCY_EXIT' });
  if (response.ok && response.state) {
    renderState(response.state);
    feedback.textContent = 'All blocking rules cleared.';
  } else {
    feedback.textContent = 'Could not clear blocking rules.';
  }
});

void refreshState();
