import express from 'express';
import crypto from 'crypto';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import VerificationRecord from '../models/VerificationRecord.js';
import Verification from '../models/Verification.js';
import VerificationEvidence from '../models/VerificationEvidence.js';
import Company from '../models/Company.js';
import { authenticate, requireRoles, isSelfCompanyConflict } from '../middleware/auth.js';
import { recordAudit } from '../utils/audit.js';
import { sendEmail } from '../utils/email.js';
import { BRAND } from '../utils/constants.js';
import { otpEmailHtml, listingDecisionEmailHtml, welcomeEmailHtml } from '../utils/emailTemplates.js';
import { PRIVATE_UPLOAD_DIR as UPLOAD_DIR, ensureDir } from '../config/paths.js';
import {
  normalizePakistanPhone,
  hashOtp,
  isTwilioConfigured,
  dispatchPhoneOtp,
  checkTwilioOtp
} from '../services/verification/phoneService.js';
import { getOrCreateVerification, runVerificationChecks } from '../services/verification/verificationRunner.js';

const PRIVATE_UPLOAD_DIR = ensureDir(UPLOAD_DIR);

const storage = multer.memoryStorage();

const upload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const allowed = ['.pdf', '.png', '.jpg', '.jpeg'];
    const ext = path.extname(file.originalname).toLowerCase();
    if (!allowed.includes(ext)) return cb(new Error('Only PDF, PNG, or JPG files are allowed.'));
    cb(null, true);
  }
});

const ADMIN_REVIEW_ROLES = ['super_admin', 'moderator', 'governance_committee'];
const ADMIN_READ_ROLES = [...ADMIN_REVIEW_ROLES, 'auditor'];

const otpLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many OTP requests. Please wait 15 minutes and try again.' }
});

const phoneSchema = z.object({
  phone: z.string().min(7, 'Please enter a valid Pakistani phone number.').max(25)
});

const verifyOtpSchema = z.object({
  code: z.string().regex(/^\d{6}$/, 'OTP must be a 6-digit code.')
});

const locationSchema = z.object({
  address: z.string().min(3, 'Please enter your office street address or area.').max(300),
  city: z.string().min(2).max(80).default('Gujranwala'),
  placeId: z.string().max(200).optional(),
  lat: z.number().finite().min(-90).max(90).nullable().optional(),
  lng: z.number().finite().min(-180).max(180).nullable().optional()
});

const decisionSchema = z.object({
  reason: z.string().max(1500).optional().default('')
});

function sanitizeVerificationForCompany(verificationDoc) {
  if (!verificationDoc) return null;
  const obj = typeof verificationDoc.toObject === 'function' ? verificationDoc.toObject() : { ...verificationDoc };
  if (obj.phoneVerification) {
    obj.phoneVerification = {
      phone: obj.phoneVerification.phone || '',
      verified: Boolean(obj.phoneVerification.verified),
      verifiedAt: obj.phoneVerification.verifiedAt || null,
      channel: obj.phoneVerification.channel || '',
      expiresAt: obj.phoneVerification.expiresAt || null
    };
  }
  return obj;
}

function checkDomainMatch(company) {
  try {
    if (company.website && company.email && company.email.includes('@')) {
      const emailDomain = company.email.split('@')[1].toLowerCase();
      const urlHost = new URL(company.website.startsWith('http') ? company.website : `https://${company.website}`)
        .hostname.replace(/^www\./, '').toLowerCase();
      return emailDomain === urlHost;
    }
  } catch {
    return false;
  }
  return false;
}

async function handleDocumentUpload(req, res) {
  try {
    if (!req.user.companyId) return res.status(403).json({ error: 'Company account required.' });
    if (!req.file) return res.status(400).json({ error: 'Verification document file is required.' });

    const { documentType, documentNumber } = req.body;
    const company = await Company.findById(req.user.companyId);
    if (!company) return res.status(404).json({ error: 'Company not found.' });

    const domainMatchChecked = checkDomainMatch(company);

    const safeName = `${Date.now()}-${req.file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
    const record = await VerificationRecord.create({
      companyId: company._id,
      submittedBy: req.user._id,
      documentType: documentType || 'ntn',
      documentNumber: documentNumber || '',
      filePath: safeName,
      fileData: req.file.buffer,
      mimeType: req.file.mimetype || 'application/octet-stream',
      originalName: req.file.originalname,
      domainMatchChecked
    });

    if (domainMatchChecked) {
      company.domainVerified = true;
      await company.save();
    }

    await recordAudit({
      actor: req.user,
      action: 'VERIFICATION_SUBMITTED',
      targetType: 'VerificationRecord',
      targetId: record._id,
      reason: `Submitted ${record.documentType} document (${record.originalName})`
    });

    // Re-evaluate automated verification score & evidence in background-safe try/catch
    let verification = null;
    try {
      const result = await runVerificationChecks(company._id);
      verification = sanitizeVerificationForCompany(result.verification);
    } catch (err) {
      console.error('[VERIFY] Auto-recheck after document upload failed:', err.message);
    }

    const recordObj = record.toObject();
    delete recordObj.fileData;
    res.status(201).json({ record: recordObj, verification });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

const router = express.Router();

// ─── Legacy / Existing Document Routes (preserved) ──────────────────────────
router.post('/submit', authenticate, upload.single('document'), handleDocumentUpload);
router.post('/documents/upload', authenticate, upload.single('document'), handleDocumentUpload);

router.get('/me', authenticate, async (req, res) => {
  try {
    if (!req.user.companyId) return res.status(403).json({ error: 'Company account required.' });
    const records = await VerificationRecord.find({ companyId: req.user.companyId }).sort({ createdAt: -1 });
    res.json({ records });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// PL-VER-06: Restricted access document download (owner or authorized admin/moderator/auditor only)
router.get('/document/:id', authenticate, async (req, res) => {
  try {
    const record = await VerificationRecord.findById(req.params.id).select('+fileData');
    if (!record) return res.status(404).json({ error: 'Verification record not found.' });

    const isOwner = req.user.companyId && String(req.user.companyId) === String(record.companyId);
    const isPrivileged = ADMIN_READ_ROLES.includes(req.user.role);
    if (!isOwner && !isPrivileged) {
      return res.status(403).json({ error: 'Restricted access: unauthorized to view verification documents.' });
    }

    // Primary: serve persistent file buffer stored in MongoDB
    if (record.fileData && record.fileData.length > 0) {
      const ext = path.extname(record.originalName || '').toLowerCase();
      const mimeMap = { '.pdf': 'application/pdf', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg' };
      const contentType = record.mimeType || mimeMap[ext] || 'application/octet-stream';
      const safeDownloadName = String(record.originalName || 'document').replace(/["\r\n]/g, '_');
      res.setHeader('Content-Type', contentType);
      res.setHeader('Content-Disposition', `inline; filename="${safeDownloadName}"`);
      return res.send(record.fileData);
    }

    // Fallback: legacy local disk upload
    const fullPath = path.join(PRIVATE_UPLOAD_DIR, record.filePath || '');
    if (!record.filePath || !fs.existsSync(fullPath)) {
      return res.status(404).json({
        error: 'This document was uploaded before persistent storage was enabled and is no longer available. Please ask the company to re-upload it.'
      });
    }
    res.download(fullPath, record.originalName);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─── Automated Business Verification — Company Endpoints ────────────────────

router.post('/start', authenticate, async (req, res) => {
  try {
    if (!req.user.companyId) return res.status(403).json({ error: 'Company account required.' });
    const result = await runVerificationChecks(req.user.companyId);

    await recordAudit({
      actor: req.user,
      action: 'VERIFICATION_STARTED',
      targetType: 'Verification',
      targetId: result.verification._id,
      reason: `Automated business verification run (score: ${result.verification.score}/100)`
    });

    res.json({
      message: result.autoApproval?.approved
        ? 'All verification checks passed! Your listing has been automatically approved and is now live.'
        : 'Verification checks completed and sent to the admin queue for review.',
      verification: sanitizeVerificationForCompany(result.verification),
      evidence: result.evidence,
      autoApproval: result.autoApproval
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/status/:companyId', authenticate, async (req, res) => {
  try {
    const { companyId } = req.params;
    const isOwner = req.user.companyId && String(req.user.companyId) === String(companyId);
    const isPrivileged = ADMIN_READ_ROLES.includes(req.user.role);
    if (!isOwner && !isPrivileged) {
      return res.status(403).json({ error: 'Unauthorized to view this company verification status.' });
    }

    const verification = await Verification.findOne({ companyId }).lean();
    if (!verification) {
      return res.json({ verification: null, evidence: [] });
    }
    const evidence = await VerificationEvidence.find({ verificationId: verification._id })
      .sort({ createdAt: 1 })
      .lean();

    res.json({
      verification: sanitizeVerificationForCompany(verification),
      evidence
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/phone/send-otp', authenticate, otpLimiter, async (req, res) => {
  try {
    if (!req.user.companyId) return res.status(403).json({ error: 'Company account required.' });
    const parsed = phoneSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid phone number.' });

    const normalized = normalizePakistanPhone(parsed.data.phone);
    if (!normalized) {
      return res.status(400).json({ error: 'Please enter a valid Pakistani phone number (e.g. +923001234567 or 03001234567).' });
    }

    const company = await Company.findById(req.user.companyId);
    if (!company) return res.status(404).json({ error: 'Company not found.' });

    const verification = await getOrCreateVerification(company._id);
    const otp = String(crypto.randomInt(100000, 1000000));
    const dispatch = await dispatchPhoneOtp(normalized, otp);

    if (dispatch.sentVia === 'email_fallback') {
      const targetEmail = company.email || req.user.email;
      await sendEmail({
        to: targetEmail,
        subject: `Your ${BRAND.shortName} phone verification code`,
        text: `Hello ${company.name},\n\nYour 6-digit verification code to confirm phone number ${normalized} is: ${otp}\n\nThis code expires in 10 minutes.`,
        html: otpEmailHtml({
          name: company.name,
          otp,
          purpose: `${BRAND.shortName} phone verification (${normalized})`,
          title: 'Confirm your business phone'
        })
      });
    }

    company.phone = normalized;
    await company.save();

    verification.phoneVerification = {
      phone: normalized,
      otpHash: dispatch.sentVia === 'email_fallback' ? hashOtp(otp) : '',
      expiresAt: new Date(Date.now() + 10 * 60 * 1000),
      attempts: 0,
      lastSentAt: new Date(),
      verified: false,
      verifiedAt: null,
      channel: dispatch.sentVia
    };
    await verification.save();

    res.json({
      message: dispatch.sentVia === 'twilio_sms'
        ? `6-digit SMS OTP sent to ${normalized}.`
        : `Free mode: SMS provider not configured, so a 6-digit confirmation code was sent to ${company.email || req.user.email}.`,
      channel: dispatch.sentVia,
      phone: normalized
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/phone/verify-otp', authenticate, async (req, res) => {
  try {
    if (!req.user.companyId) return res.status(403).json({ error: 'Company account required.' });
    const parsed = verifyOtpSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid OTP code.' });

    const verification = await Verification.findOne({ companyId: req.user.companyId });
    if (!verification || !verification.phoneVerification?.phone) {
      return res.status(400).json({ error: 'Please request a phone OTP first.' });
    }

    const pv = verification.phoneVerification;
    if (pv.attempts >= 5) {
      return res.status(429).json({ error: 'Maximum OTP attempts exceeded. Please request a new code.' });
    }
    if (pv.expiresAt && new Date(pv.expiresAt).getTime() < Date.now()) {
      return res.status(400).json({ error: 'OTP has expired. Please request a new code.' });
    }

    let ok = false;
    if (pv.channel === 'twilio_sms' && isTwilioConfigured()) {
      ok = await checkTwilioOtp(pv.phone, parsed.data.code);
    } else {
      ok = pv.otpHash && pv.otpHash === hashOtp(parsed.data.code);
    }

    if (!ok) {
      verification.phoneVerification.attempts = (pv.attempts || 0) + 1;
      await verification.save();
      return res.status(400).json({ error: 'Invalid verification code. Please check and try again.' });
    }

    verification.phoneVerification.verified = true;
    verification.phoneVerification.verifiedAt = new Date();
    verification.phoneVerification.otpHash = '';
    await verification.save();

    const result = await runVerificationChecks(req.user.companyId);

    await recordAudit({
      actor: req.user,
      action: 'PHONE_VERIFIED',
      targetType: 'Verification',
      targetId: result.verification._id,
      reason: `Verified phone ${pv.phone} via ${pv.channel}`
    });

    res.json({
      message: `Phone number ${pv.phone} confirmed.`,
      verification: sanitizeVerificationForCompany(result.verification),
      evidence: result.evidence
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/location/confirm', authenticate, async (req, res) => {
  try {
    if (!req.user.companyId) return res.status(403).json({ error: 'Company account required.' });
    const parsed = locationSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid location details.' });

    const company = await Company.findById(req.user.companyId);
    if (!company) return res.status(404).json({ error: 'Company not found.' });

    const verification = await getOrCreateVerification(company._id);
    verification.confirmedLocation = {
      address: parsed.data.address.trim(),
      city: parsed.data.city.trim(),
      placeId: parsed.data.placeId || '',
      lat: parsed.data.lat ?? null,
      lng: parsed.data.lng ?? null,
      confirmedAt: new Date()
    };
    await verification.save();

    // Keep primary location address synced on Company
    const first = company.locations?.[0] || { city: 'Gujranwala', isPrimary: true };
    company.locations = [
      { ...first, address: parsed.data.address.trim(), city: parsed.data.city.trim(), isPrimary: true },
      ...(company.locations?.slice(1) || [])
    ];
    await company.save();

    const result = await runVerificationChecks(company._id);
    res.json({
      message: result.autoApproval?.approved
        ? 'Office location confirmed and all checks passed! Your listing has been automatically approved.'
        : 'Office location confirmed and re-verified.',
      verification: sanitizeVerificationForCompany(result.verification),
      evidence: result.evidence,
      autoApproval: result.autoApproval
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/resubmit', authenticate, async (req, res) => {
  try {
    if (!req.user.companyId) return res.status(403).json({ error: 'Company account required.' });
    const verification = await getOrCreateVerification(req.user.companyId);
    verification.overallStatus = 'pending_review';
    verification.submittedAt = new Date();
    await verification.save();

    const result = await runVerificationChecks(req.user.companyId);

    await recordAudit({
      actor: req.user,
      action: 'VERIFICATION_RESUBMITTED',
      targetType: 'Verification',
      targetId: result.verification._id,
      reason: `Resubmitted for verification review (score: ${result.verification.score}/100)`
    });

    res.json({
      message: result.autoApproval?.approved
        ? 'Verification passed! Your listing has been automatically approved and is now live.'
        : 'Verification resubmitted for admin review.',
      verification: sanitizeVerificationForCompany(result.verification),
      evidence: result.evidence,
      autoApproval: result.autoApproval
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─── Automated Business Verification — Admin Endpoints ──────────────────────

router.get('/admin/pending', authenticate, requireRoles(...ADMIN_READ_ROLES), async (req, res) => {
  try {
    const scope = String(req.query.scope || 'pending').toLowerCase();

    if (scope === 'pending' || scope === 'all') {
      const pendingCompanies = await Company.find({
        listingStatus: { $in: ['pending_review', 'more_info_requested'] }
      }).select('_id').lean();

      if (pendingCompanies.length > 0) {
        const existing = await Verification.find({
          companyId: { $in: pendingCompanies.map((c) => c._id) }
        }).select('companyId').lean();
        const existingSet = new Set(existing.map((e) => String(e.companyId)));
        const missing = pendingCompanies.filter((c) => !existingSet.has(String(c._id)));
        await Promise.all(missing.map((c) => getOrCreateVerification(c._id)));
      }
    }

    if (scope === 'approved' || scope === 'all') {
      const approvedCompanies = await Company.find({ listingStatus: 'approved' }).select('_id').lean();
      if (approvedCompanies.length > 0) {
        const existing = await Verification.find({
          companyId: { $in: approvedCompanies.map((c) => c._id) }
        }).select('companyId').lean();
        const existingSet = new Set(existing.map((e) => String(e.companyId)));
        const missing = approvedCompanies.filter((c) => !existingSet.has(String(c._id)));
        await Promise.all(missing.map((c) => getOrCreateVerification(c._id)));
      }
    }

    let query = {};
    if (scope === 'pending') {
      const pendingIds = await Company.find({
        listingStatus: { $in: ['pending_review', 'more_info_requested'] }
      }).distinct('_id');
      query = { companyId: { $in: pendingIds } };
    } else if (scope === 'approved') {
      const approvedIds = await Company.find({ listingStatus: 'approved' }).distinct('_id');
      query = { companyId: { $in: approvedIds } };
    } else {
      query = {};
    }

    const verifications = await Verification.find(query)
      .populate('companyId', 'name slug city email phone website logoUrl listingStatus verificationLevel verificationStatus')
      .sort({ score: -1, updatedAt: -1 })
      .lean();

    res.json({
      verifications: verifications.map((v) => sanitizeVerificationForCompany(v)),
      scope
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * Runs automated verification checks on all pending/more_info_requested listings.
 * - If a company passes all hard rules, verificationRunner auto-approves it.
 * - If information is insufficient, sets needs_info / more_info_requested and
 *   emails the company an itemized list of the exact required information.
 */
router.post('/admin/run-pending', authenticate, requireRoles(...ADMIN_REVIEW_ROLES), async (req, res) => {
  try {
    const pendingCompanies = await Company.find({
      listingStatus: { $in: ['pending_review', 'more_info_requested'] }
    }).select('_id name email listingStatus').lean();

    const summary = {
      total: pendingCompanies.length,
      autoApproved: 0,
      requestedInfo: 0,
      skipped: 0,
      errors: 0,
      results: []
    };

    for (const c of pendingCompanies) {
      if (isSelfCompanyConflict(req.user, c._id)) {
        summary.skipped += 1;
        summary.results.push({ companyId: c._id, name: c.name, status: 'skipped', reason: 'Conflict of interest.' });
        continue;
      }

      try {
        const result = await runVerificationChecks(c._id);

        if (result.autoApproval?.approved) {
          summary.autoApproved += 1;
          summary.results.push({
            companyId: c._id,
            name: c.name,
            score: result.verification.score,
            status: 'auto_approved'
          });
          continue;
        }

        // Collect unique, human-readable missing items / blockers
        const missingItems = Array.from(new Set([
          ...(result.autoApproval?.blockers || []),
          ...(result.verification.aiAnalysis?.missingDetails || [])
        ].filter(Boolean)));

        const noteText = missingItems.length > 0
          ? `Insufficient information to complete automated verification (Score: ${result.verification.score}/100). Please provide:\n- ${missingItems.join('\n- ')}`
          : `Insufficient information to complete automated verification (Score: ${result.verification.score}/100). Please complete your verification profile in the dashboard.`;

        result.verification.overallStatus = 'needs_info';
        result.verification.adminDecision = {
          decision: 'needs_info',
          reason: noteText,
          decidedBy: req.user._id,
          decidedAt: new Date()
        };
        await result.verification.save();

        result.company.verificationStatus = 'needs_info';
        result.company.moderationNotes = noteText;
        await result.company.save();

        await recordAudit({
          actor: req.user,
          action: 'VERIFICATION_NEEDS_INFO_FLAGGED',
          targetType: 'Company',
          targetId: c._id,
          reason: noteText,
          metadata: { verificationId: String(result.verification._id), score: result.verification.score }
        });

        // Missing-info email is only sent when an admin explicitly clicks "Request Info"
        summary.requestedInfo += 1;
        summary.results.push({
          companyId: c._id,
          name: c.name,
          score: result.verification.score,
          status: 'needs_info',
          emailed: false,
          missingItems
        });
      } catch (err) {
        summary.errors += 1;
        summary.results.push({ companyId: c._id, name: c.name, status: 'error', reason: err.message });
      }
    }

    res.json({
      message: `Checked ${summary.total} pending listing(s): ${summary.autoApproved} auto-approved, ${summary.requestedInfo} flagged as needs info (no email sent — click Request Info to notify)${summary.errors ? `, ${summary.errors} error(s)` : ''}.`,
      summary
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/admin/:verificationId', authenticate, requireRoles(...ADMIN_READ_ROLES), async (req, res) => {
  try {
    const verification = await Verification.findById(req.params.verificationId)
      .populate('companyId')
      .lean();
    if (!verification) return res.status(404).json({ error: 'Verification report not found.' });

    const [evidence, records] = await Promise.all([
      VerificationEvidence.find({ verificationId: verification._id }).sort({ createdAt: 1 }).lean(),
      VerificationRecord.find({ companyId: verification.companyId?._id }).sort({ createdAt: -1 }).lean()
    ]);

    res.json({
      verification: sanitizeVerificationForCompany(verification),
      evidence,
      documents: records
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/admin/:verificationId/recheck', authenticate, requireRoles(...ADMIN_REVIEW_ROLES), async (req, res) => {
  try {
    const existing = await Verification.findById(req.params.verificationId);
    if (!existing) return res.status(404).json({ error: 'Verification report not found.' });
    if (isSelfCompanyConflict(req.user, existing.companyId)) {
      return res.status(403).json({ error: 'Conflict of interest rule: you cannot review your own company.' });
    }

    const result = await runVerificationChecks(existing.companyId);

    await recordAudit({
      actor: req.user,
      action: 'VERIFICATION_RECHECKED',
      targetType: 'Verification',
      targetId: result.verification._id,
      reason: `Admin triggered recheck (score: ${result.verification.score}/100)`
    });

    res.json({
      message: 'Verification checks re-run successfully.',
      verification: sanitizeVerificationForCompany(result.verification),
      evidence: result.evidence
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

async function handleAdminDecision(req, res, targetStatus) {
  try {
    const parsed = decisionSchema.safeParse(req.body || {});
    const reason = (parsed.success ? parsed.data.reason : '').trim();

    if (['rejected', 'needs_info'].includes(targetStatus) && !reason) {
      return res.status(400).json({ error: 'Please provide a reason for this decision.' });
    }

    const verification = await Verification.findById(req.params.verificationId);
    if (!verification) return res.status(404).json({ error: 'Verification report not found.' });

    if (isSelfCompanyConflict(req.user, verification.companyId)) {
      return res.status(403).json({ error: 'Conflict of interest rule: you cannot decide on your own company.' });
    }

    const company = await Company.findById(verification.companyId);
    if (!company) return res.status(404).json({ error: 'Company not found.' });

    verification.overallStatus = targetStatus;
    verification.adminDecision = {
      decision: targetStatus === 'verified' ? 'approved' : targetStatus,
      reason,
      decidedBy: req.user._id,
      decidedAt: new Date()
    };
    await verification.save();

    company.verificationStatus = targetStatus;
    company.verificationScore = verification.score;
    company.verificationId = verification._id;

    if (targetStatus === 'verified') {
      company.verifiedAt = new Date();
      company.verifiedBy = req.user._id;
      company.listingStatus = 'approved';
      company.eligibilityChecked = true;
      company.rejectionReason = '';
      company.verificationLevel = company.membershipStatus === 'member' ? 'association_member' : 'business_verified';
    } else if (targetStatus === 'rejected') {
      company.listingStatus = 'rejected';
      company.rejectionReason = reason;
    } else if (targetStatus === 'needs_info') {
      company.listingStatus = 'more_info_requested';
      company.moderationNotes = reason;
    }
    await company.save();

    await recordAudit({
      actor: req.user,
      action: `VERIFICATION_${targetStatus.toUpperCase()}`,
      targetType: 'Verification',
      targetId: verification._id,
      reason: reason || `Admin marked verification as ${targetStatus}`
    });

    if (company.email) {
      try {
        if (targetStatus === 'verified') {
          await sendEmail({
            to: company.email,
            subject: `Welcome to ${BRAND.shortName} — ${company.name} is now live!`,
            text: `Hello ${company.name},\n\nYour business verification is complete and your listing is now live on ${BRAND.name}.\n`,
            html: welcomeEmailHtml({
              name: company.ceoName || company.name,
              companyName: company.name,
              socialLinks: company.socialLinks || {},
              companyUrl: `${process.env.CLIENT_URL || 'https://gsha-directory.vercel.app'}/companies/${company.slug}`
            })
          });
        } else {
          const emailDecision = targetStatus === 'needs_info' ? 'more_info' : 'reject';
          await sendEmail({
            to: company.email,
            subject: `${BRAND.shortName} verification update: ${company.name}`,
            text: `Hello ${company.name},\n\nYour business verification status is now: ${targetStatus.replace('_', ' ')}.\n${reason ? `Note: ${reason}\n` : ''}`,
            html: listingDecisionEmailHtml({ companyName: company.name, decision: emailDecision, reason })
          });
        }
      } catch (err) {
        console.error('[EMAIL] Could not send verification decision email:', err.message);
      }
    }

    res.json({
      message: `Verification marked as ${targetStatus.replace('_', ' ')}.`,
      verification: sanitizeVerificationForCompany(verification),
      company
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

router.post('/admin/:verificationId/approve', authenticate, requireRoles(...ADMIN_REVIEW_ROLES), (req, res) =>
  handleAdminDecision(req, res, 'verified')
);
router.post('/admin/:verificationId/reject', authenticate, requireRoles(...ADMIN_REVIEW_ROLES), (req, res) =>
  handleAdminDecision(req, res, 'rejected')
);
router.post('/admin/:verificationId/request-info', authenticate, requireRoles(...ADMIN_REVIEW_ROLES), (req, res) =>
  handleAdminDecision(req, res, 'needs_info')
);

export default router;
