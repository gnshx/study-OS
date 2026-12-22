'use strict';

const exitBtn = document.getElementById('emergency-exit-btn');
const exitStatus = document.getElementById('exit-status');

exitBtn.addEventListener('click', () => {
  chrome.runtime.sendMessage({ type: 'EMERGENCY_EXIT' }, (response) => {
    if (response && response.ok) {
      exitStatus.textContent = 'Focus Mode ended and all blocking rules cleared.';
      setTimeout(() => {
        if (window.history.length > 1) {
          window.history.back();
        }
      }, 300);
    } else {
      exitStatus.textContent = 'Could not clear rules automatically. Open the extension popup to stop Focus Mode.';
    }
  });
});
