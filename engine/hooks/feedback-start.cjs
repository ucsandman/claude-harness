#!/usr/bin/env node
'use strict';
// This hook only reads the shared store; setup owns initialization.
try {
  const feedback = require('./lib/feedback.cjs').readFeedback();
  if (feedback) process.stdout.write(JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'SessionStart',
      additionalContext: '# Shared feedback (~/.agnostic/feedback.md) — lessons only\n' + feedback,
    },
  }));
} catch { /* Feedback must never prevent startup. */ }
