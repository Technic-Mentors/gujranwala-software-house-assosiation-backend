import express from 'express';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import Job from '../models/Job.js';
import JobApplication from '../models/JobApplication.js';
import Company from '../models/Company.js';
import User from '../models/User.js';
import Report from '../models/Report.js';
import { authenticate, optionalAuth } from '../middleware/auth.js';
import { recordAudit } from '../utils/audit.js';
import { sendEmail } from '../utils/email.js';
import { BRAND } from '../utils/constants.js';
import { jobApplicationEmailHtml } from '../utils/emailTemplates.js';
import { PRIVATE_UPLOAD_DIR, ensureDir } from '../config/paths.js';

const ADMIN_ROLES = ['super_admin', 'moderator', 'governance_committee', 'membership_officer', 'content_editor', 'auditor'];
const DAILY_APPLICATION_CAP = 20;

const cvDir = ensureDir(path.join(PRIVATE_UPLOAD_DIR, 'cvs'));

const cvStorage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, cvDir),
  filename: (_req, file, cb) => {
    const safeName = file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_');
    cb(null, `cv-${Date.now()}-${safeName}`);
  }
});

const uploadCv = multer({
  storage: cvStorage,
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (ext !== '.pdf' || file.mimetype !== 'application/pdf') {
      return cb(new Error('Only PDF CVs are allowed.'));
    }
    cb(null, true);
  }
});

const router = express.Router();

const isCompanyOwner = (user, companyId) => user?.companyId && String(user.companyId) === String(companyId);
const isAdmin = (user) => user && ADMIN_ROLES.includes(user.role);

/** Move live jobs past their 30-day window or deadline to Expired. */
export async function expireStaleJobs() {
  const now = new Date();
  await Job.updateMany(
    { status: 'live', $or: [{ expiresAt: { $lt: now } }, { deadline: { $lt: now } }] },
    { $set: { status: 'expired' } }
  );
}

function validateJobInput(body, { partial = false } = {}) {
  const out = {};
  const errors = [];

  if (body.title !== undefined || !partial) {
    const title = String(body.title || '').trim();
    if (!title) errors.push('Job title is required.');
    else if (title.length > 140) errors.push('Job title must be 140 characters or fewer.');
    out.title = title;
  }
  if (body.description !== undefined || !partial) {
    const description = String(body.description || '').trim();
    if (!description) errors.push('Job description is required.');
    else if (description.length > 8000) errors.push('Job description must be 8000 characters or fewer.');
    out.description = description;
  }
  if (body.deadline !== undefined || !partial) {
    const deadline = body.deadline ? new Date(body.deadline) : null;
    if (!deadline || Number.isNaN(deadline.getTime())) errors.push('A valid application deadline is required.');
    else if (deadline < new Date()) errors.push('The deadline must be in the future.');
    out.deadline = deadline;
  }
  for (const field of ['category', 'jobType', 'workMode', 'experienceLevel']) {
    if (body[field] !== undefined) out[field] = body[field];
  }
  if (body.location !== undefined) out.location = String(body.location || '').trim() || 'Gujranwala';

  const toNumber = (value) => {
    if (value === '' || value === null || value === undefined) return null;
    const n = Number(value);
    return Number.isFinite(n) && n >= 0 ? n : NaN;
  };
  if (body.salaryMin !== undefined) out.salaryMin = toNumber(body.salaryMin);
  if (body.salaryMax !== undefined) out.salaryMax = toNumber(body.salaryMax);
  if (Number.isNaN(out.salaryMin) || Number.isNaN(out.salaryMax)) errors.push('Salary must be a positive number.');

  if (body.skills !== undefined) {
    const list = Array.isArray(body.skills) ? body.skills : String(body.skills).split(',');
    out.skills = list.map((s) => String(s).trim()).filter(Boolean).slice(0, 20);
    if (out.skills.some((s) => s.length > 40)) errors.push('Each skill must be 40 characters or fewer.');
  }
  return { errors, out };
}

// ── Public listing ────────────────────────────────────────────────────────────
// Newest first, neutral order (no featured placement).
router.get('/', async (req, res) => {
  try {
    await expireStaleJobs();
    const { q = '', category = '', jobType = '', workMode = '', experienceLevel = '', company = '', page = 1, limit = 12 } = req.query;

    const filter = { status: 'live' };
    if (category) filter.category = category;
    if (jobType) filter.jobType = jobType;
    if (workMode) filter.workMode = workMode;
    if (experienceLevel) filter.experienceLevel = experienceLevel;
    if (company) {
      const companyDoc = await Company.findOne({ slug: String(company) }).select('_id').lean();
      if (!companyDoc) return res.json({ jobs: [], total: 0, page: 1, pages: 0 });
      filter.companyId = companyDoc._id;
    }
    if (String(q).trim()) {
      const regex = new RegExp(String(q).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      filter.$or = [{ title: regex }, { description: regex }, { skills: regex }, { location: regex }];
    }

    const pageNum = Math.max(1, Number(page) || 1);
    const limitNum = Math.min(50, Math.max(1, Number(limit) || 12));

    const [jobs, total] = await Promise.all([
      Job.find(filter)
        .populate('companyId', 'name slug logoUrl city verificationLevel membershipStatus')
        .sort({ createdAt: -1 })
        .skip((pageNum - 1) * limitNum)
        .limit(limitNum)
        .lean(),
      Job.countDocuments(filter)
    ]);

    // A lapsed membership pauses the company's jobs.
    const visible = jobs.filter((job) => job.companyId && job.companyId.membershipStatus === 'member');

    res.json({ jobs: visible, total, page: pageNum, pages: Math.ceil(total / limitNum) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── Company management ───────────────────────────────────────────────────────
router.get('/me', authenticate, async (req, res) => {
  try {
    if (!req.user.companyId) return res.status(403).json({ error: 'Company account required.' });
    await expireStaleJobs();
    const jobs = await Job.find({ companyId: req.user.companyId }).sort({ createdAt: -1 }).lean();
    res.json({ jobs });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/', authenticate, async (req, res) => {
  try {
    if (!req.user.companyId) return res.status(403).json({ error: 'Company account required.' });
    const company = await Company.findById(req.user.companyId);
    if (!company) return res.status(404).json({ error: 'Company not found.' });
    if (company.membershipStatus !== 'member' || company.listingStatus !== 'approved') {
      return res.status(403).json({ error: 'Only active GSHA member companies can post jobs.' });
    }

    const { errors, out } = validateJobInput(req.body);
    if (errors.length) return res.status(400).json({ error: errors[0] });
    if (out.salaryMin !== null && out.salaryMax !== null && out.salaryMin !== undefined && out.salaryMax !== undefined && out.salaryMin > out.salaryMax) {
      return res.status(400).json({ error: 'Minimum salary cannot be greater than maximum salary.' });
    }

    const job = await Job.create({
      ...out,
      companyId: company._id,
      postedByUserId: req.user._id,
      status: 'pending_review'
    });

    await recordAudit({
      actor: req.user,
      action: 'JOB_POSTED',
      targetType: 'Job',
      targetId: job._id,
      reason: `${company.name} posted job "${job.title}" for review.`
    });

    res.status(201).json({ job, message: 'Job submitted for review.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.put('/:id', authenticate, async (req, res) => {
  try {
    const job = await Job.findById(req.params.id);
    if (!job) return res.status(404).json({ error: 'Job not found.' });
    if (!isCompanyOwner(req.user, job.companyId)) return res.status(403).json({ error: 'Not your job listing.' });

    const { errors, out } = validateJobInput(req.body, { partial: true });
    if (errors.length) return res.status(400).json({ error: errors[0] });

    const materialFields = ['title', 'salaryMin', 'salaryMax', 'description'];
    const materialChanged = materialFields.some(
      (field) => out[field] !== undefined && String(out[field] ?? '') !== String(job[field] ?? '')
    );

    Object.assign(job, out);
    // Title/salary/description changes on a live job go back for review; deadline edits are instant.
    if (job.status === 'live' && materialChanged) {
      job.status = 'pending_review';
      job.reviewReason = '';
    }
    await job.save();

    await recordAudit({
      actor: req.user,
      action: 'JOB_UPDATED',
      targetType: 'Job',
      targetId: job._id,
      reason: `Updated job "${job.title}"${materialChanged ? ' (material change, re-review)' : ''}.`
    });
    res.json({ job, message: materialChanged && job.status === 'pending_review' ? 'Job updated and sent back for review.' : 'Job updated.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/:id/close', authenticate, async (req, res) => {
  try {
    const job = await Job.findById(req.params.id);
    if (!job) return res.status(404).json({ error: 'Job not found.' });
    if (!isCompanyOwner(req.user, job.companyId)) return res.status(403).json({ error: 'Not your job listing.' });
    job.status = 'closed';
    job.closedAt = new Date();
    await job.save();
    await recordAudit({ actor: req.user, action: 'JOB_CLOSED', targetType: 'Job', targetId: job._id, reason: `Closed job "${job.title}".` });
    res.json({ job, message: 'Job closed.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/:id/renew', authenticate, async (req, res) => {
  try {
    const job = await Job.findById(req.params.id);
    if (!job) return res.status(404).json({ error: 'Job not found.' });
    if (!isCompanyOwner(req.user, job.companyId)) return res.status(403).json({ error: 'Not your job listing.' });

    const company = await Company.findById(job.companyId);
    if (!company || company.membershipStatus !== 'member') {
      return res.status(403).json({ error: 'Only active GSHA member companies can renew jobs.' });
    }

    const now = new Date();
    job.status = 'live';
    job.expiresAt = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
    if (!job.deadline || job.deadline < now) job.deadline = job.expiresAt;
    job.closedAt = null;
    await job.save();
    await recordAudit({ actor: req.user, action: 'JOB_RENEWED', targetType: 'Job', targetId: job._id, reason: `Renewed job "${job.title}" for 30 days.` });
    res.json({ job, message: 'Job renewed for 30 days.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Applicants for one of the company's jobs.
router.get('/:id/applicants', authenticate, async (req, res) => {
  try {
    const job = await Job.findById(req.params.id).lean();
    if (!job) return res.status(404).json({ error: 'Job not found.' });
    if (!isCompanyOwner(req.user, job.companyId)) return res.status(403).json({ error: 'Not your job listing.' });

    const applications = await JobApplication.find({ jobId: job._id }).sort({ createdAt: -1 }).lean();
    const seekers = await User.find({ _id: { $in: applications.map((a) => a.applicantUserId) } })
      .select('name email phone city currentRole yearsExperience skills linkedinUrl')
      .lean();
    const seekerMap = new Map(seekers.map((s) => [String(s._id), s]));

    res.json({
      job,
      applications: applications.map((a) => ({ ...a, seeker: seekerMap.get(String(a.applicantUserId)) || null }))
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Company moves a candidate through the pipeline / adds a private note.
router.patch('/applications/:id', authenticate, async (req, res) => {
  try {
    const application = await JobApplication.findById(req.params.id);
    if (!application) return res.status(404).json({ error: 'Application not found.' });
    if (!isCompanyOwner(req.user, application.companyId)) return res.status(403).json({ error: 'Not your applicant.' });

    const { status, privateNote } = req.body;
    if (status !== undefined) {
      if (!['applied', 'in_review', 'shortlisted', 'not_selected', 'hired'].includes(status)) {
        return res.status(400).json({ error: 'Invalid application status.' });
      }
      application.status = status;
    }
    if (privateNote !== undefined) application.privateNote = String(privateNote).slice(0, 1000);
    await application.save();

    await recordAudit({
      actor: req.user,
      action: 'JOB_APPLICATION_UPDATED',
      targetType: 'JobApplication',
      targetId: application._id,
      reason: `Applicant status set to ${application.status}.`
    });
    res.json({ application });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// CV download: only the company applied to, the applicant, or admins.
router.get('/applications/:id/cv', authenticate, async (req, res) => {
  try {
    const application = await JobApplication.findById(req.params.id);
    if (!application) return res.status(404).json({ error: 'Application not found.' });

    const allowed = isCompanyOwner(req.user, application.companyId)
      || String(req.user._id) === String(application.applicantUserId)
      || isAdmin(req.user);
    if (!allowed) return res.status(403).json({ error: 'Restricted access: unauthorized to view this CV.' });

    const fullPath = path.join(cvDir, path.basename(application.cvPath));
    if (!application.cvPath || !fs.existsSync(fullPath)) return res.status(404).json({ error: 'CV no longer available.' });
    res.download(fullPath, application.cvOriginalName || 'cv.pdf');
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── Job seeker ───────────────────────────────────────────────────────────────
router.get('/seeker/profile', authenticate, async (req, res) => {
  try {
    const profile = await User.findById(req.user._id)
      .select('name email phone city currentRole yearsExperience skills cvOriginalName linkedinUrl role jobSeekerSuspended')
      .lean();
    res.json({ profile });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.put('/seeker/profile', authenticate, async (req, res) => {
  try {
    const updates = {};
    for (const field of ['phone', 'city', 'currentRole', 'linkedinUrl']) {
      if (req.body[field] !== undefined) {
        const value = String(req.body[field] || '').trim();
        if (value.length > 200) return res.status(400).json({ error: `${field} is too long.` });
        updates[field] = value;
      }
    }
    if (req.body.name !== undefined) {
      const name = String(req.body.name || '').trim();
      if (!name) return res.status(400).json({ error: 'Name is required.' });
      updates.name = name.slice(0, 120);
    }
    if (req.body.yearsExperience !== undefined) {
      if (req.body.yearsExperience === '' || req.body.yearsExperience === null) updates.yearsExperience = null;
      else {
        const years = Number(req.body.yearsExperience);
        if (!Number.isFinite(years) || years < 0 || years > 60) return res.status(400).json({ error: 'Years of experience must be between 0 and 60.' });
        updates.yearsExperience = years;
      }
    }
    if (req.body.skills !== undefined) {
      const list = Array.isArray(req.body.skills) ? req.body.skills : String(req.body.skills).split(',');
      updates.skills = list.map((s) => String(s).trim()).filter(Boolean).slice(0, 12);
      if (updates.skills.some((s) => s.length > 40)) return res.status(400).json({ error: 'Each skill must be 40 characters or fewer.' });
    }

    const profile = await User.findByIdAndUpdate(req.user._id, updates, { new: true })
      .select('name email phone city currentRole yearsExperience skills cvOriginalName linkedinUrl');
    res.json({ profile, message: 'Profile saved.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/seeker/cv', authenticate, uploadCv.single('cv'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'A PDF CV file is required.' });
    const user = await User.findById(req.user._id);
    // Replace the previous CV file.
    if (user.cvPath) {
      const oldPath = path.join(cvDir, path.basename(user.cvPath));
      if (fs.existsSync(oldPath)) fs.unlinkSync(oldPath);
    }
    user.cvPath = req.file.filename;
    user.cvOriginalName = req.file.originalname;
    await user.save();
    res.json({ message: 'CV uploaded.', cvOriginalName: user.cvOriginalName });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/:id/apply', authenticate, async (req, res) => {
  try {
    const job = await Job.findById(req.params.id);
    if (!job || job.status !== 'live') return res.status(404).json({ error: 'Job not found or no longer accepting applications.' });

    const user = await User.findById(req.user._id);
    if (user.jobSeekerSuspended) return res.status(403).json({ error: 'Your account is suspended. Contact GSHA support.' });
    if (!user.phone || !user.cvPath) {
      return res.status(400).json({ error: 'Add your phone number and upload a CV before applying.' });
    }

    const existing = await JobApplication.findOne({ jobId: job._id, applicantUserId: user._id });
    if (existing) return res.status(409).json({ error: 'You have already applied to this job.' });

    const startOfDay = new Date();
    startOfDay.setHours(0, 0, 0, 0);
    const todayCount = await JobApplication.countDocuments({ applicantUserId: user._id, createdAt: { $gte: startOfDay } });
    if (todayCount >= DAILY_APPLICATION_CAP) {
      return res.status(429).json({ error: 'Daily application limit reached. Please try again tomorrow.' });
    }

    // Keep a private copy of the CV so the application survives later profile edits.
    const cvCopyName = `app-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.pdf`;
    fs.copyFileSync(path.join(cvDir, path.basename(user.cvPath)), path.join(cvDir, cvCopyName));

    const application = await JobApplication.create({
      jobId: job._id,
      companyId: job.companyId,
      applicantUserId: user._id,
      applicantName: user.name,
      applicantEmail: user.email,
      applicantPhone: user.phone,
      cvPath: cvCopyName,
      cvOriginalName: user.cvOriginalName || 'cv.pdf',
      note: String(req.body.note || '').trim().slice(0, 300)
    });
    await Job.updateOne({ _id: job._id }, { $inc: { applicantsCount: 1 } });

    // Notify the company by email (best effort).
    try {
      const company = await Company.findById(job.companyId);
      if (company?.email) {
        await sendEmail({
          to: company.email,
          subject: `[${BRAND.shortName} Jobs] New applicant for ${job.title}`,
          text: `Hello ${company.name},\n\n${user.name} (${user.email}) applied for "${job.title}".\n\nReview applicants in your company dashboard.`,
          html: jobApplicationEmailHtml({ companyName: company.name, jobTitle: job.title, applicantName: user.name, applicantEmail: user.email })
        });
      }
    } catch (mailErr) {
      console.error('[EMAIL] Job application alert failed:', mailErr.message);
    }

    res.status(201).json({ application, message: 'Application submitted.' });
  } catch (err) {
    if (err.code === 11000) return res.status(409).json({ error: 'You have already applied to this job.' });
    res.status(500).json({ error: err.message });
  }
});

router.get('/seeker/applications', authenticate, async (req, res) => {
  try {
    const applications = await JobApplication.find({ applicantUserId: req.user._id })
      .populate({ path: 'jobId', select: 'title location jobType workMode status deadline', populate: { path: 'companyId', select: 'name slug logoUrl' } })
      .sort({ createdAt: -1 })
      .lean();
    res.json({ applications });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/seeker/saved', authenticate, async (req, res) => {
  try {
    const user = await User.findById(req.user._id)
      .populate({ path: 'savedJobs', populate: { path: 'companyId', select: 'name slug logoUrl city' } })
      .select('savedJobs')
      .lean();
    res.json({ jobs: (user?.savedJobs || []).filter(Boolean) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/:id/save', authenticate, async (req, res) => {
  try {
    await User.updateOne({ _id: req.user._id }, { $addToSet: { savedJobs: req.params.id } });
    res.json({ message: 'Job saved.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/:id/save', authenticate, async (req, res) => {
  try {
    await User.updateOne({ _id: req.user._id }, { $pull: { savedJobs: req.params.id } });
    res.json({ message: 'Job removed from saved jobs.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Candidates can delete their profile and CV at any time.
router.delete('/seeker/profile', authenticate, async (req, res) => {
  try {
    const user = await User.findById(req.user._id);
    if (user.cvPath) {
      const cvFile = path.join(cvDir, path.basename(user.cvPath));
      if (fs.existsSync(cvFile)) fs.unlinkSync(cvFile);
    }
    // Also drop the CV copies kept with this candidate's applications.
    const applications = await JobApplication.find({ applicantUserId: user._id }).select('cvPath').lean();
    for (const application of applications) {
      if (!application.cvPath) continue;
      const file = path.join(cvDir, path.basename(application.cvPath));
      if (fs.existsSync(file)) fs.unlinkSync(file);
    }
    await JobApplication.updateMany({ applicantUserId: user._id }, { $set: { cvPath: '', applicantPhone: '' } });

    await User.updateOne(
      { _id: user._id },
      { $set: { phone: '', city: '', currentRole: '', yearsExperience: null, skills: [], cvPath: '', cvOriginalName: '', linkedinUrl: '', savedJobs: [] } }
    );
    res.json({ message: 'Your job seeker profile and CV were deleted.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Report a job - lands in the existing Reports queue.
router.post('/:id/report', authenticate, async (req, res) => {
  try {
    const job = await Job.findById(req.params.id);
    if (!job) return res.status(404).json({ error: 'Job not found.' });
    const details = String(req.body.details || '').trim();
    if (!details) return res.status(400).json({ error: 'Please describe the problem.' });

    const report = await Report.create({
      companyId: job.companyId,
      reporterName: req.user.name || 'Job seeker',
      reporterEmail: req.user.email,
      reason: 'other',
      details: `Reported job "${job.title}" (${job._id}): ${details.slice(0, 500)}`
    });

    await recordAudit({
      actor: req.user,
      action: 'JOB_REPORTED',
      targetType: 'Job',
      targetId: job._id,
      reason: details.slice(0, 300)
    });
    res.status(201).json({ report, message: 'Report submitted for review.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── Public detail (kept last so /me and /seeker/* are matched first) ─────────
router.get('/:id', optionalAuth, async (req, res) => {
  try {
    await expireStaleJobs();
    const job = await Job.findById(req.params.id)
      .populate('companyId', 'name slug logoUrl city tagline verificationLevel membershipStatus teamSizeBand')
      .lean();
    if (!job) return res.status(404).json({ error: 'Job not found.' });

    const privileged = isCompanyOwner(req.user, job.companyId?._id) || isAdmin(req.user);
    if (!['live', 'paused'].includes(job.status) && !privileged) {
      return res.status(404).json({ error: 'Job not found or no longer active.' });
    }

    let hasApplied = false;
    let isSaved = false;
    if (req.user) {
      hasApplied = Boolean(await JobApplication.exists({ jobId: job._id, applicantUserId: req.user._id }));
      const viewer = await User.findById(req.user._id).select('savedJobs').lean();
      isSaved = (viewer?.savedJobs || []).some((id) => String(id) === String(job._id));
    }
    await Job.updateOne({ _id: job._id }, { $inc: { viewsCount: 1 } });

    res.json({ job, hasApplied, isSaved });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
