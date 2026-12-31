const crypto = require('crypto');

function hashFingerprint(text) {
  const normalized = text.toLowerCase().replace(/[^a-z0-9]/g, ' ').replace(/\s+/g, ' ').trim();
  return crypto.createHash('sha256').update(normalized).digest('hex').slice(0, 16);
}

// An observation is dated by its provenance, never by the maintenance run.
// Accept calendar dates and ISO timestamps (preserve the source calendar day).
function evidenceDay(value) {
  if (typeof value !== 'string') return null;
  const match = /^(\d{4}-\d{2}-\d{2})(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2}))?$/.exec(value);
  if (!match) return null;
  const day = match[1];
  const date = new Date(day + 'T00:00:00Z');
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== day) return null;
  if (!Number.isFinite(Date.parse(value))) return null;
  return day;
}

function correctionDay(entry) {
  return evidenceDay(entry.timestamp ?? entry.ts);
}

const DIRECT_SOURCES = new Set(['harness-corrections', 'corrections', 'error-log', 'wes-error-log', 'documented-error']);
const EVIDENCE_KEYS = ['distillCorrections', 'documentedErrors', 'harvestDirect'];

function needsSourceEvidence(item) {
  // Old distill rows did not record a source; their IDs are hashed text.
  // Treat these ambiguous rows as unverified rather than guessing their origin.
  return !!(item && (DIRECT_SOURCES.has(item.source) || item.kind === 'correction' ||
    item.kind === 'human-prediction' || (!item.source && /^[a-f0-9]{16}$/.test(item.id || '')) ||
    item.verifiedEvidenceDays));
}

function eligibleSightingDays(item) {
  if (!item) return [];
  const sourceBound = needsSourceEvidence(item);
  // Dashboard text edits preserve the ID. Evidence for the prior claim must
  // not authorize a different claim even if the old source is still present.
  if (sourceBound && /^[a-f0-9]{16}$/.test(item.id || '') &&
      (typeof item.text !== 'string' || hashFingerprint(item.text) !== item.id)) return [];
  const days = sourceBound ?
    EVIDENCE_KEYS.flatMap(key => Array.isArray(item.verifiedEvidenceDays?.[key]) ? item.verifiedEvidenceDays[key] : []) :
    (Array.isArray(item.sightingDays) ? item.sightingDays : []);
  return [...new Set(days.map(evidenceDay).filter(Boolean))].sort();
}

// Replace only the provenance reconstructed by this scan. Keep the original
// sightingDays for historical inspection; never treat its dates as verification.
function setEvidenceDays(item, key, days) {
  item.verifiedEvidenceDays = {
    ...item.verifiedEvidenceDays,
    [key]: [...new Set(days.map(evidenceDay).filter(Boolean))].sort()
  };
}

module.exports = { hashFingerprint, evidenceDay, correctionDay, eligibleSightingDays, needsSourceEvidence, setEvidenceDays, DIRECT_SOURCES };
