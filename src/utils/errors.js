export function toSafeUserError(error, fallbackMessage = 'Something went wrong. Please try again.') {
  const message = String(error?.message || error || '').toLowerCase();
  const status = Number(error?.status || error?.statusCode);

  if (
    status === 429 ||
    /too many requests|rate limit|request rate limit/.test(message)
  ) {
    return 'Too many attempts. Please wait a moment and try again.';
  }
  if (/invalid login credentials|invalid credentials|email or password/.test(message)) {
    return 'Email or password is incorrect.';
  }
  if (/already registered|already exists/.test(message)) {
    return 'An account with these details already exists.';
  }
  if (/network|fetch failed|failed to fetch|timed? out|offline|connection/.test(message)) {
    return 'Connection problem. Check your internet and try again.';
  }
  return fallbackMessage;
}

export function logDevError(context, error) {
  if (import.meta.env.DEV) console.error(context, error);
}

export function logDevWarning(context, error) {
  if (import.meta.env.DEV) console.warn(context, error);
}
