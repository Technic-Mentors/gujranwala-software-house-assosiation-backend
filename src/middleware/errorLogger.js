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
 * Maps internal technical/driver errors (DNS, MongoDB, SMTP, timeouts)
 * to clear, user-friendly messages while keeping full details in ErrorLog.
 */
export function formatPublicError(rawMessage) {
  const msg = String(rawMessage || '').trim();
  if (!msg) return 'Server error: something went wrong. Please try again.';

  if (/mongodb|mongo|shard-|buffering timed out|Database connection failed|MongooseError/i.test(msg)) {
    return 'Database error: unable to connect to the database. Please try again shortly.';
  }
  if (/E11000 duplicate key/i.test(msg)) {
    return 'Database error: a record with these details already exists.';
  }
  if (/Cast to ObjectId failed/i.test(msg)) {
    return 'Database error: invalid record ID provided.';
  }
  if (/smtp|535\s*5\.7\.8|Invalid login|EAUTH|nodemailer|mail\./i.test(msg)) {
    return 'Email service error: unable to send email right now. Please try again shortly.';
  }
  if (/ETIMEDOUT|timed out|timeout/i.test(msg)) {
    return 'Server timeout: the operation took too long. Please try again.';
  }
  if (/ENOTFOUND|ECONNREFUSED|ECONNRESET|EAI_AGAIN|EHOSTUNREACH|getaddrinfo/i.test(msg)) {
    return 'Server network error: could not reach a required service. Please try again shortly.';
  }
  if (/LIMIT_FILE_SIZE|MulterError/i.test(msg)) {
    return 'Upload error: file is too large or in an unsupported format.';
  }
  if (/JsonWebTokenError|TokenExpiredError|jwt expired|invalid signature/i.test(msg)) {
    return 'Authentication error: your session has expired. Please sign in again.';
  }

  return msg;
}

/**
 * Global middleware: records every 5xx response the API produces, no matter
 * which route or handler sent it (routes that catch errors themselves are
 * covered too, since they respond with a 5xx status).
 */
export function errorLogger(req, res, next) {
  const originalJson = res.json.bind(res);
  res.json = (body) => {
    if (res.statusCode >= 500) {
      const rawError = body?.error;
      const rawString = typeof rawError === 'string'
        ? rawError
        : rawError
          ? JSON.stringify(sanitize(rawError))
          : 'Internal server error';

      if (!res.locals.errorLogged) {
        res.locals.errorLogged = true;
        console.error(`[API 5xx] ${req.method} ${req.originalUrl}:`, rawString);
        captureApiError({
          req,
          message: rawString,
          statusCode: res.statusCode,
          source: 'response'
        });
      }

      if (body && typeof body === 'object' && typeof body.error === 'string') {
        return originalJson({ ...body, error: formatPublicError(body.error) });
      }
    }
    return originalJson(body);
  };
  next();
}
