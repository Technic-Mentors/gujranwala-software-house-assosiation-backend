import ErrorLog from '../models/ErrorLog.js';

// Never store secrets or raw file payloads with an error.
const SENSITIVE_KEY = /password|passwd|token|otp|secret|cv|authorization|cookie|file|document|logo|photo/i;

function sanitize(value, depth = 0) {
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') return value.length > 300 ? `${value.slice(0, 300)}…` : value;
  if (typeof value !== 'object') return value;
  if (depth > 3) return '[object]';
  if (Buffer.isBuffer(value)) return '[file]';
  if (Array.isArray(value)) return value.slice(0, 20).map((item) => sanitize(item, depth + 1));

  const out = {};
  for (const [key, item] of Object.entries(value)) {
    out[key] = SENSITIVE_KEY.test(key) ? '[redacted]' : sanitize(item, depth + 1);
  }
  return out;
}

/**
 * Persists an API error to MongoDB. Never throws and never blocks the
 * response - logging failures only go to the console.
 */
export function captureApiError({ req, err, message, statusCode, source = 'middleware' }) {
  try {
    const bodyEntry = req?.body && Object.keys(req.body).length
      ? JSON.stringify(sanitize(req.body)).slice(0, 2000)
      : '';
    const queryEntry = req?.query && Object.keys(req.query).length
      ? JSON.stringify(sanitize(req.query)).slice(0, 1000)
      : '';

    const entry = {
      message: String(err?.message || message || 'Unknown error').slice(0, 2000),
      stack: String(err?.stack || '').slice(0, 4000),
      statusCode: Number(statusCode || err?.status || err?.statusCode || 500),
      method: req?.method || '',
      path: String(req?.originalUrl || req?.url || '').slice(0, 500),
      ip: req?.ip || '',
      userAgent: String(req?.headers?.['user-agent'] || '').slice(0, 500),
      userId: req?.user?._id || null,
      userRole: req?.user?.role || '',
      requestBody: bodyEntry,
      query: queryEntry,
      source
    };

    ErrorLog.create(entry).catch((dbErr) => console.error('[ERROR-LOG] Could not persist error:', dbErr.message));
  } catch (logErr) {
    console.error('[ERROR-LOG] Could not persist error:', logErr.message);
  }
}

/**
 * Global middleware: records every 5xx response the API produces, no matter
 * which route or handler sent it (routes that catch errors themselves are
 * covered too, since they respond with a 5xx status).
 */
export function errorLogger(req, res, next) {
  const originalJson = res.json.bind(res);
  res.json = (body) => {
    if (res.statusCode >= 500 && !res.locals.errorLogged) {
      res.locals.errorLogged = true;
      const apiError = body?.error;
      captureApiError({
        req,
        message: typeof apiError === 'string' ? apiError : apiError ? JSON.stringify(sanitize(apiError)) : 'Internal server error',
        statusCode: res.statusCode,
        source: 'response'
      });
    }
    return originalJson(body);
  };
  next();
}
