'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const shared = require('./feedback.cjs');

// Missing shared store preserves isolated and older Codex installations.
function store() {
  try { fs.lstatSync(path.join(os.homedir(), '.agnostic', 'feedback.md')); return '.agnostic'; }
  catch (err) { return err.code === 'ENOENT' ? '.codex' : '.agnostic'; }
}
module.exports = {
  record: key => shared.record(key, store()),
  readFeedback: () => shared.readFeedback(store()),
};
