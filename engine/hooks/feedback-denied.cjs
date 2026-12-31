#!/usr/bin/env node
'use strict';
// Grok Build sends PermissionDenied after the decision. Never return a verdict.
try {
  const event = JSON.parse(require('fs').readFileSync(0, 'utf8'));
  if ((event.hookEventName || event.hook_event_name) === 'PermissionDenied')
    require('./lib/feedback.cjs').record('generic-denial');
} catch { /* Observing a denial must not change it. */ }
