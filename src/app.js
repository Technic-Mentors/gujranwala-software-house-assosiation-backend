import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import path from 'path';
import { fileURLToPath } from 'url';
import mongoose from 'mongoose';
import { connectDB } from './config/db.js';
import Company from './models/Company.js';
import CommitteeItem from './models/CommitteeItem.js';
import TeamMember from './models/TeamMember.js';
import { Category } from './models/Taxonomy.js';
import { PUBLIC_UPLOAD_DIR } from './config/paths.js';
import { errorLogger, captureApiError, formatPublicError } from './middleware/errorLogger.js';

import authRoutes from './routes/auth.js';
import companyRoutes from './routes/companies.js';
import taxonomyRoutes from './routes/taxonomy.js';
import inquiryRoutes from './routes/inquiries.js';
import verificationRoutes from './routes/verification.js';
import reportRoutes from './routes/reports.js';
import adminRoutes from './routes/admin.js';
import contentRoutes from './routes/content.js';
import jobRoutes from './routes/jobs.js';
import committeeRoutes from './routes/committee.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();

// Behind Vercel / any reverse proxy, so req.protocol, req.ip and rate limits work.
app.set('trust proxy', 1);

app.use(async (_req, res, next) => {
  if (mongoose.connection.readyState === 1) return next();
  try {
    await connectDB();
    return next();
  } catch (err) {
    console.error('[DB] Connection failed:', err.message);
    return res.status(503).json({ error: formatPublicError(`Database connection failed: ${err.message}`) });
  }
});

function allowedOrigins() {
  const origins = (process.env.CLIENT_URL || '')
    .split(',')
    .map((value) => value.trim().replace(/\/+$/, ''))
    .filter(Boolean);

  // Vercel provides the deployment hostname automatically.
  if (process.env.VERCEL_URL) origins.push(`https://${process.env.VERCEL_URL}`);
  return origins;
}

app.use(
  cors({
    origin: (origin, callback) => {
      // No Origin header: same-origin request, server-to-server call or curl.
      if (!origin) return callback(null, true);
      const origins = allowedOrigins();
      if (origins.length === 0 || origins.includes(origin)) return callback(null, true);
      // Allow Vercel preview deployments for this project.
      try {
        const { hostname } = new URL(origin);
        if (hostname.endsWith('.vercel.app')) return callback(null, true);
      } catch {
        // fall through
      }
      return callback(null, false);
    },
    credentials: true
  })
);
app.use(express.json({ limit: '2mb' }));
app.use(cookieParser());
// Global error capture: every 5xx API response is stored in the database.
app.use(errorLogger);

// Health check
app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', platform: 'GSHA Company Directory' });
});

// Friendly root/health aliases so the API host is easy to verify in a browser.
app.get('/', (_req, res) => {
  res.json({ status: 'ok', service: 'GSHA Directory API', health: '/api/health' });
});
app.get('/health', (_req, res) => {
  res.json({ status: 'ok', platform: 'GSHA Company Directory' });
});

// Serve public company logo uploads (separate from private_uploads verification docs)
app.use('/api/uploads', express.static(PUBLIC_UPLOAD_DIR));

// API Routes
app.use('/api/auth', authRoutes);
app.use('/api/companies', companyRoutes);
app.use('/api/taxonomy', taxonomyRoutes);
app.use('/api/inquiries', inquiryRoutes);
app.use('/api/verification', verificationRoutes);
app.use('/api/reports', reportRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/content', contentRoutes);
app.use('/api/jobs', jobRoutes);
app.use('/api/committee', committeeRoutes);

// PL-SEO-01: Dynamic Sitemap & Robots.txt
app.get('/sitemap.xml', async (req, res) => {
  try {
    const baseUrl = (process.env.CLIENT_URL || `${req.protocol}://${req.get('host')}`).split(',')[0].trim().replace(/\/+$/, '');
    const [companies, categories, announcements, team] = await Promise.all([
      Company.find({ listingStatus: 'approved' }).select('slug updatedAt').lean(),
      Category.find({ isRetired: false }).select('slug type').lean(),
      CommitteeItem.find({ status: 'published' }).select('slug _id updatedAt').lean(),
      TeamMember.find({}).select('slug name _id updatedAt').lean()
    ]);

    const toSlug = (val) => String(val || '').toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    const entries = [
      { loc: `${baseUrl}/` },
      { loc: `${baseUrl}/directory` },
      { loc: `${baseUrl}/city/gujranwala` },
      { loc: `${baseUrl}/announcements` },
      { loc: `${baseUrl}/jobs` },
      { loc: `${baseUrl}/faq` },
      { loc: `${baseUrl}/contact` },
      { loc: `${baseUrl}/page/about-us` },
      { loc: `${baseUrl}/page/verification-levels` },
      { loc: `${baseUrl}/page/eligibility` },
      { loc: `${baseUrl}/page/code-of-conduct` },
      ...categories.map((c) => ({ loc: `${baseUrl}/${c.type === 'product' ? 'products' : 'services'}/${c.slug}` })),
      ...companies.map((c) => ({ loc: `${baseUrl}/company/${c.slug}`, lastmod: c.updatedAt })),
      ...announcements.map((a) => ({ loc: `${baseUrl}/announcements/${a.slug || a._id}`, lastmod: a.updatedAt })),
      ...team.map((m) => ({ loc: `${baseUrl}/team/${m.slug || toSlug(m.name) || m._id}`, lastmod: m.updatedAt }))
    ];

    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${entries.map((e) => `  <url><loc>${e.loc}</loc>${e.lastmod ? `<lastmod>${new Date(e.lastmod).toISOString().slice(0, 10)}</lastmod>` : ''}</url>`).join('\n')}
</urlset>`;

    res.header('Content-Type', 'application/xml');
    res.send(xml);
  } catch (err) {
    res.status(500).send(err.message);
  }
});

app.get('/robots.txt', (req, res) => {
  const baseUrl = process.env.CLIENT_URL || `${req.protocol}://${req.get('host')}`;
  res.type('text/plain').send(`User-agent: *\nAllow: /\nSitemap: ${baseUrl}/sitemap.xml\n`);
});

// Serve built React client in production if present (single-server local deployment).
const clientDist = path.resolve(__dirname, '../../client/dist');
app.use(express.static(clientDist));
app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api/')) return next();
  res.sendFile(path.join(clientDist, 'index.html'), (err) => {
    if (err) res.status(404).json({ error: 'Not found' });
  });
});

// Generic error handler so API clients always receive JSON (never an HTML error page).
app.use((err, req, res, _next) => {
  console.error('[API] Unhandled error:', err);
  const status = err.status || err.statusCode || 500;
  res.locals.errorLogged = true;
  captureApiError({ req, err, statusCode: status, source: 'middleware' });
  res.status(status).json({
    error: status >= 500 ? formatPublicError(err.message) : (err.message || 'Request failed')
  });
});

export default app;
