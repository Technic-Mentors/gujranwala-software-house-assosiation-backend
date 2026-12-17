/**
 * Structured log for account registration activity.
 *
 * Emits one JSON line per registration attempt (or email verification) so
 * successes and issues can be tracked from the server logs:
 *   [REG-LOG] {"event":"REGISTRATION_SUCCESS","status":201,...}
 *   [REG-LOG] {"event":"REGISTRATION_ISSUE","status":409,"error":"Email already registered.",...}
 */
const TRACKED_PATHS = ['/register-company', '/register-buyer', '/register-job-seeker', '/verify-otp'];

function accountKind(pathname) {
  if (pathname.endsWith('/register-company')) return 'company';
  if (pathname.endsWith('/register-buyer')) return 'buyer';
  if (pathname.endsWith('/register-job-seeker')) return 'job_seeker';
  if (pathname.endsWith('/verify-otp')) return 'email_verification';
  return 'account';
}

export function registrationLogger(req, res, next) {
  const pathname = req.originalUrl.split('?')[0];
  const isTracked = req.method === 'POST' && TRACKED_PATHS.some((tracked) => pathname.endsWith(tracked));
  if (!isTracked) return next();

  const startedAt = Date.now();
  const originalJson = res.json.bind(res);

  // Capture what the route decides to return so the log shows the outcome.
  res.json = (body) => {
    if (body && typeof body === 'object') {
      if (body.error) res.locals.errorMessage = String(body.error);
      if (body.user?.id) res.locals.userId = String(body.user.id);
    }
    return originalJson(body);
  };

  res.on('finish', () => {
    const success = res.statusCode < 400;
    const entry = {
      at: new Date().toISOString(),
      event: success ? 'REGISTRATION_SUCCESS' : 'REGISTRATION_ISSUE',
      kind: accountKind(pathname),
      status: res.statusCode,
      path: pathname,
      email: typeof req.body?.email === 'string' ? req.body.email.toLowerCase().trim() : undefined,
      userId: res.locals.userId,
      ip: req.ip,
      durationMs: Date.now() - startedAt,
      error: res.locals.errorMessage
    };
    console.log(`[REG-LOG] ${JSON.stringify(entry)}`);
  });

  next();
}
