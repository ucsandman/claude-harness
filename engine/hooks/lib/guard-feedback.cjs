'use strict';

// Never persist hook input. Only reviewed lesson keys reach the feedback store.
function recordFor(payload, key) {
  try {
    if (!payload || typeof payload !== 'object') return false;
    // Preserve the original Codex behavior, including its isolated legacy store.
    if (payload.turn_id) return require('./codex-feedback.cjs').record(key);
    const session = typeof payload.session_id === 'string' ? payload.session_id.trim() : '';
    if (/^probe(?:[-_]|$)/i.test(session)) return false;
    const client = [payload.client, payload.client_type].find(value =>
      typeof value === 'string' && /^[a-z][a-z0-9_-]*$/i.test(value.trim()) && value.trim().toLowerCase() !== 'generic');
    if (!session && !client) return false;
    const fs = require('fs');
    const path = require('path');
    const os = require('os');
    const file = path.join(os.homedir(), '.agnostic', 'feedback.md');
    if (!fs.existsSync(file)) return false;
    return require('./feedback.cjs').record(key);
  } catch { return false; }
}

module.exports = { recordFor };
