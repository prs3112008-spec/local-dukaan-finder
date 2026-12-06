import { logDevWarning } from './errors';

export const RATE_LIMIT_CONFIG = Object.freeze({
  auth: Object.freeze({
    windowMs: 15 * 60 * 1000,
    maxAttempts: 6,
    baseDelayMs: 1000,
    maxDelayMs: 5 * 60 * 1000
  }),
  passwordReset: Object.freeze({
    windowMs: 60 * 60 * 1000,
    maxAttempts: 5,
    baseDelayMs: 2000,
    maxDelayMs: 15 * 60 * 1000
  }),
  demandSubmission: Object.freeze({ cooldownMs: 30 * 1000 }),
  khataOtp: Object.freeze({ cooldownMs: 60 * 1000 })
});

const STORAGE_PREFIX = 'ldf_rate_limit:';
const memoryRecords = new Map();

function isValidRecord(record) {
  return (
    record &&
    Number.isInteger(record.failures) &&
    record.failures >= 0 &&
    Number.isFinite(record.windowStartedAt) &&
    Number.isFinite(record.blockedUntil)
  );
}

function readRecord(key) {
  const cached = memoryRecords.get(key);
  if (cached) return cached;

  if (typeof window === 'undefined') return { failures: 0, windowStartedAt: 0, blockedUntil: 0 };
  try {
    const saved = window.localStorage.getItem(`${STORAGE_PREFIX}${key}`);
    const record = saved ? JSON.parse(saved) : null;
    if (isValidRecord(record)) {
      memoryRecords.set(key, record);
      return record;
    }
  } catch (error) {
    logDevWarning('Could not read rate-limit state:', error);
  }

  return { failures: 0, windowStartedAt: 0, blockedUntil: 0 };
}

function writeRecord(key, record) {
  memoryRecords.set(key, record);
  if (typeof window === 'undefined') return;

  try {
    window.localStorage.setItem(`${STORAGE_PREFIX}${key}`, JSON.stringify(record));
  } catch (error) {
    logDevWarning('Could not persist rate-limit state:', error);
  }
}

export function getBackoffRemainingMs(key, config, now = Date.now()) {
  const record = readRecord(key);
  if (now - record.windowStartedAt >= config.windowMs) return 0;
  return Math.max(0, record.blockedUntil - now);
}

export function recordFailedAttempt(key, config, now = Date.now()) {
  const previous = readRecord(key);
  const withinWindow = now - previous.windowStartedAt < config.windowMs;
  const failures = Math.min(config.maxAttempts, withinWindow ? previous.failures + 1 : 1);
  const windowStartedAt = withinWindow ? previous.windowStartedAt : now;
  const delayMs = Math.min(
    config.baseDelayMs * 2 ** (failures - 1),
    config.maxDelayMs
  );
  const blockedUntil =
    failures >= config.maxAttempts ? windowStartedAt + config.windowMs : now + delayMs;
  writeRecord(key, { failures, windowStartedAt, blockedUntil });
  return delayMs;
}

export function clearFailedAttempts(key) {
  memoryRecords.delete(key);
  if (typeof window === 'undefined') return;

  try {
    window.localStorage.removeItem(`${STORAGE_PREFIX}${key}`);
  } catch (error) {
    logDevWarning('Could not clear rate-limit state:', error);
  }
}

export function claimCooldown(key, config, now = Date.now()) {
  const record = readRecord(key);
  const remainingMs = Math.max(0, record.blockedUntil - now);
  if (remainingMs > 0) return remainingMs;

  writeRecord(key, { failures: 0, windowStartedAt: now, blockedUntil: now + config.cooldownMs });
  return 0;
}
