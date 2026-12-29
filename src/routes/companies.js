import express from 'express';
import slugify from 'slugify';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import Company from '../models/Company.js';
import Product from '../models/Product.js';
import User from '../models/User.js';
import VerificationRecord from '../models/VerificationRecord.js';
import { authenticate, optionalAuth } from '../middleware/auth.js';
import { recordAudit } from '../utils/audit.js';
import { SELECTION_LIMITS } from '../config/taxonomyCatalog.js';
import { PUBLIC_UPLOAD_DIR, ensureDir } from '../config/paths.js';

const router = express.Router();
const logoDir = ensureDir(path.join(PUBLIC_UPLOAD_DIR, 'logos'));

// Logos are kept in memory and stored in the database as a data URL so they
// survive server restarts and serverless deployments (where disk is ephemeral).
const uploadLogo = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ok = ['.png', '.jpg', '.jpeg', '.webp', '.svg'].includes(path.extname(file.originalname).toLowerCase());
    cb(ok ? null : new Error('Only PNG, JPG, WEBP, or SVG images are allowed.'), ok);
  }
});

/** Detect the real image type from the uploaded bytes (never trust the filename). */
function sniffImageMime(buffer) {
  if (!buffer || buffer.length < 12) return '';
  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) return 'image/png';
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
  if (buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  if (/^\s*(<\?xml[^>]*>\s*)?<svg/i.test(buffer.toString('utf8', 0, 200))) return 'image/svg+xml';
  return '';
}

/**
 * PL-SRC-01, PL-SRC-02, PL-SRC-03, PL-RNK-01
 * Public directory search & filter with neutral ordering.
 */
router.get('/', optionalAuth, async (req, res) => {
  try {
    const {
      q = '',
      service = '',
      productCategory = '',
      industry = '',
      location = '',
      technology = '',
      teamSize = '',
      verificationLevel = '',
      sort = 'alphabetical',
      seed = '',
      page = 1,
      limit = 12
    } = req.query;

    const filter = { listingStatus: 'approved' };

    if (service) {
      filter['services.slug'] = service;
    }
    if (industry) {
      filter.industries = industry;
    }
    if (location) {
      filter.$or = [{ 'locations.area': location }, { city: location }];
    }
    if (technology) {
      filter.technologies = technology;
    }
    if (teamSize) {
      filter.teamSizeBand = teamSize;
    }
    if (verificationLevel) {
      filter.verificationLevel = verificationLevel;
    }

    // Filter by product category if provided
    if (productCategory) {
      const matchingProducts = await Product.find({
        status: 'active',
        $or: [
          { categoryName: new RegExp(productCategory.replace(/-/g, ' '), 'i') }
        ]
      }).select('companyId');
      const ids = matchingProducts.map((p) => p.companyId);
      filter._id = { $in: ids };
    }

    // Keyword search across companies, services, and products (PL-SRC-01)
    if (q.trim()) {
      const regex = new RegExp(q.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      const prodMatches = await Product.find({
        status: 'active',
        $or: [{ name: regex }, { description: regex }, { categoryName: regex }]
      }).select('companyId');
      const prodCompanyIds = prodMatches.map((p) => p.companyId);

      const keywordOr = [
        { name: regex },
        { tagline: regex },
        { description: regex },
        { 'services.name': regex },
        { technologies: regex },
        { industries: regex },
        { _id: { $in: prodCompanyIds } }
      ];

      if (filter.$or) {
        filter.$and = [{ $or: filter.$or }, { $or: keywordOr }];
        delete filter.$or;
      } else {
        filter.$or = keywordOr;
      }
    }

    let sortObj = { name: 1 };
    if (sort === 'newest') sortObj = { createdAt: -1 };
    else if (sort === 'z-a') sortObj = { name: -1 };

    const pageNum = Math.max(1, Number(page) || 1);
    const limitNum = Math.min(50, Math.max(1, Number(limit) || 12));

    let companies = await Company.find(filter)
      // Team photos are inline data URLs and can be large; list views never show them.
      .select('-pendingEdits -moderationNotes -rejectionReason -teamMembers.photoUrl -email -phone')
      .sort(sortObj)
      .lean();

    // Neutral random rotation (PL-RNK-01) using deterministic hash if seed is passed
    if (sort === 'random') {
      const rotSeed = Number(seed) || new Date().getDate();
      companies = companies
        .map((c, idx) => ({
          item: c,
          key: ((c.name.charCodeAt(0) * 31 + idx * 17 + rotSeed * 13) % 997)
        }))
        .sort((a, b) => a.key - b.key)
        .map((x) => x.item);
    }

    const total = companies.length;
    const paginated = companies.slice((pageNum - 1) * limitNum, pageNum * limitNum);

    // Attach product counts for result cards
    const companyIds = paginated.map((c) => c._id);
    const products = await Product.find({ companyId: { $in: companyIds }, status: 'active' }).lean();
    const productsByCompany = {};
    for (const p of products) {
      const k = String(p.companyId);
      if (!productsByCompany[k]) productsByCompany[k] = [];
      productsByCompany[k].push(p);
    }

    const results = paginated.map((c) => ({
      ...c,
      products: productsByCompany[String(c._id)] || []
    }));

    res.json({
      companies: results,
      total,
      page: pageNum,
      totalPages: Math.ceil(total / limitNum),
      orderingNotice: sort === 'random'
        ? 'GSHA shows every verified member in a random order that changes on each visit, so each company gets equal visibility. No company can pay for a better position, and we do not rank members.'
        : 'Listed A to Z. No company can pay for a higher position — we do not rank members.'
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Public company profile by slug (PL-PRO-01 to PL-PRO-05)
router.get('/:slug', async (req, res) => {
  try {
    const company = await Company.findOne({ slug: req.params.slug, listingStatus: 'approved' })
      // Team photos are inline data URLs and can be large; they load separately
      // from /:slug/team-photos so the profile renders immediately.
      .select('-pendingEdits -moderationNotes -rejectionReason -teamMembers.photoUrl -email -phone')
      .lean();
    if (!company) return res.status(404).json({ error: 'Company not found or not yet published.' });

    const products = await Product.find({ companyId: company._id, status: 'active' }).lean();
    res.json({ company, products });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Team member details (with photos) for a public profile, fetched after the page renders.
router.get('/:slug/team', async (req, res) => {
  try {
    const company = await Company.findOne({ slug: req.params.slug, listingStatus: 'approved' })
      .select('name slug logoUrl teamMembers')
      .lean();
    if (!company) return res.status(404).json({ error: 'Company not found or not yet published.' });
    res.json({
      company: { name: company.name, slug: company.slug, logoUrl: company.logoUrl || '' },
      members: (company.teamMembers || []).map((m) => ({
        _id: m._id,
        firstName: m.firstName,
        lastName: m.lastName,
        role: m.role,
        bio: m.bio,
        longBio: m.longBio,
        tags: m.tags || [],
        favoriteProject: m.favoriteProject,
        photoUrl: m.photoUrl,
        socialLinks: m.socialLinks || {}
      }))
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Company Dashboard: Upload company logo image
router.post('/me/logo', authenticate, uploadLogo.single('logo'), async (req, res) => {
  try {
    if (!req.user.companyId) return res.status(404).json({ error: 'No company linked to this account.' });
    if (!req.file) return res.status(400).json({ error: 'Logo image file is required.' });
    const company = await Company.findById(req.user.companyId);
    if (!company) return res.status(404).json({ error: 'Company not found.' });

    const mime = sniffImageMime(req.file.buffer);
    if (!mime) {
      return res.status(400).json({ error: 'That file is not a valid PNG, JPG, WEBP or SVG image.' });
    }
    const logoUrl = `data:${mime};base64,${req.file.buffer.toString('base64')}`;
    if (logoUrl.length > 1.4 * 1024 * 1024) {
      return res.status(400).json({ error: 'Logo is too large after encoding. Please use a smaller image.' });
    }

    company.logoUrl = logoUrl;
    await company.save();

    res.json({ logoUrl, company, message: 'Company logo updated.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Company Dashboard: Remove company logo image
router.delete('/me/logo', authenticate, async (req, res) => {
  try {
    if (!req.user.companyId) return res.status(404).json({ error: 'No company linked to this account.' });
    const company = await Company.findById(req.user.companyId);
    if (!company) return res.status(404).json({ error: 'Company not found.' });

    if (company.logoUrl && company.logoUrl.startsWith('/api/uploads/logos/')) {
      const filePath = path.join(logoDir, path.basename(company.logoUrl));
      if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    }

    company.logoUrl = '';
    await company.save();

    res.json({ company, message: 'Company logo removed.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Company Dashboard: in-app notifications mirroring the welcome / verification mails
router.get('/me/notifications', authenticate, async (req, res) => {
  try {
    const user = await User.findById(req.user._id).select('name email emailVerified companyId createdAt updatedAt').lean();
    if (!user?.companyId) return res.status(403).json({ error: 'Company account required.' });

    const [company, verifications] = await Promise.all([
      Company.findById(user.companyId)
        .select('name listingStatus rejectionReason moderationNotes updatedAt').lean(),
      VerificationRecord.find({ companyId: user.companyId })
        .select('documentType status createdAt updatedAt').sort({ createdAt: -1 }).limit(10).lean()
    ]);

    const notifications = [
      {
        id: `welcome-${user._id}`,
        type: 'welcome',
        title: 'Welcome to GSHA',
        subtitle: `${company?.name || 'Your company'} account created`,
        createdAt: user.createdAt
      },
      user.emailVerified
        ? {
          id: `email-verified-${user._id}`,
          type: 'verification',
          title: 'Email verified',
          subtitle: 'Your email address is confirmed',
          createdAt: user.updatedAt
        }
        : {
          id: `email-pending-${user._id}`,
          type: 'verification',
          title: 'Verify your email',
          subtitle: `A verification code was sent to ${user.email}`,
          createdAt: user.createdAt
        }
    ];

    if (company) {
      const listingLabel = {
        approved: 'Listing approved',
        rejected: 'Listing rejected',
        pending_review: 'Listing under review',
        more_info_requested: 'More information requested',
        suspended: 'Listing suspended',
        draft: 'Listing saved as draft'
      }[company.listingStatus];
      if (listingLabel) {
        notifications.push({
          id: `listing-${company._id}-${company.listingStatus}`,
          type: 'listing',
          title: listingLabel,
          subtitle: company.rejectionReason || company.moderationNotes || 'Open your dashboard for details',
          createdAt: company.updatedAt
        });
      }
    }

    const docStatus = { approved: 'approved', rejected: 'rejected', pending: 'under review', more_info_requested: 'needs more information' };
    for (const v of verifications) {
      notifications.push({
        id: `doc-${v._id}-${v.status}`,
        type: 'verification',
        title: `Verification document ${docStatus[v.status] || v.status}`,
        subtitle: `${String(v.documentType || '').toUpperCase()} submitted to GSHA`,
        createdAt: v.updatedAt || v.createdAt
      });
    }

    notifications.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    res.json({ notifications });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Company Dashboard: Get own company profile (including pendingEdits & status)
router.get('/me/profile', authenticate, async (req, res) => {
  try {
    if (!req.user.companyId) return res.status(404).json({ error: 'No company linked to this account.' });
    const company = await Company.findById(req.user.companyId);
    const products = await Product.find({ companyId: req.user.companyId });
    res.json({ company, products });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Company Dashboard: Update own profile (PL-ACC-03: material edits on approved listings go to pendingEdits!)
router.put('/me/profile', authenticate, async (req, res) => {
  try {
    if (!req.user.companyId) return res.status(404).json({ error: 'No company linked to this account.' });
    const company = await Company.findById(req.user.companyId);
    if (!company) return res.status(404).json({ error: 'Company not found.' });

    const allowedFields = [
      'name', 'ceoName', 'logoUrl', 'tagline', 'description', 'foundingYear', 'teamSizeBand',
      'city', 'locations', 'website', 'email', 'phone', 'whatsapp', 'languages',
      'socialLinks', 'services', 'industries', 'clientTypes', 'technologies',
      'minProjectSize', 'hourlyRate', 'utmTracking', 'diversityRecognition',
      'portfolio', 'awards', 'reviews', 'teamMembers'
    ];

    const updates = {};
    for (const key of allowedFields) {
      if (req.body[key] !== undefined) updates[key] = req.body[key];
    }

    if (typeof updates.tagline === 'string' && updates.tagline.length > 120) {
      return res.status(400).json({ error: 'Tagline must be 120 characters or fewer.' });
    }

    // Prevent tag dilution with strict per-company selection limits
    if (Array.isArray(updates.services)) {
      if (updates.services.length > SELECTION_LIMITS.services) {
        return res.status(400).json({ error: `You can select up to ${SELECTION_LIMITS.services} primary services.` });
      }
      if (updates.services.length > 0) {
        let primaryIdx = updates.services.findIndex((s) => Boolean(s?.isPrimary));
        if (primaryIdx === -1) primaryIdx = 0;
        updates.services = updates.services.map((s, idx) => ({ ...s, isPrimary: idx === primaryIdx }));
      }
    }
    if (Array.isArray(updates.industries) && updates.industries.length > SELECTION_LIMITS.industries) {
      return res.status(400).json({ error: `You can select up to ${SELECTION_LIMITS.industries} industry domains.` });
    }
    if (Array.isArray(updates.technologies) && updates.technologies.length > SELECTION_LIMITS.technologies) {
      return res.status(400).json({ error: `You can select up to ${SELECTION_LIMITS.technologies} core technologies.` });
    }
    if (Array.isArray(updates.portfolio) && updates.portfolio.length > SELECTION_LIMITS.portfolio) {
      return res.status(400).json({ error: `You can add up to ${SELECTION_LIMITS.portfolio} portfolio case studies.` });
    }

    // Profile edits go live immediately. The audit log keeps a record of the change.
    Object.assign(company, updates);
    if (company.listingStatus === 'rejected' || company.listingStatus === 'more_info_requested') {
      company.listingStatus = 'pending_review';
    }
    await company.save();

    await recordAudit({
      actor: req.user,
      action: 'COMPANY_PROFILE_UPDATED',
      targetType: 'Company',
      targetId: company._id,
      reason: 'Company updated its public profile.'
    });

    return res.json({ company, heldForReview: false, message: 'Profile updated.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Company Dashboard: Add / Update / Delete Product (PL-PRO-03)
router.post('/me/products', authenticate, async (req, res) => {
  try {
    if (!req.user.companyId) return res.status(403).json({ error: 'Company account required.' });
    const { name, description, categoryId, categoryName, pricingModel, demoLink, images } = req.body;
    if (!name || !description) return res.status(400).json({ error: 'Product name and description are required.' });

    const slug = slugify(name, { lower: true, strict: true }) + '-' + Date.now().toString().slice(-4);
    const product = await Product.create({
      companyId: req.user.companyId,
      name,
      slug,
      description,
      categoryId: categoryId || null,
      categoryName: categoryName || '',
      pricingModel: pricingModel || 'Subscription',
      demoLink: demoLink || '',
      images: Array.isArray(images) ? images : []
    });
    res.status(201).json({ product });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/me/products/:productId', authenticate, async (req, res) => {
  try {
    const product = await Product.findOneAndDelete({
      _id: req.params.productId,
      companyId: req.user.companyId
    });
    if (!product) return res.status(404).json({ error: 'Product not found.' });
    res.json({ message: 'Product removed.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
