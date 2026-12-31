import express from 'express';
import slugify from 'slugify';
import { parse } from 'csv-parse/sync';
import Company from '../models/Company.js';
import User from '../models/User.js';
import VerificationRecord from '../models/VerificationRecord.js';
import Report from '../models/Report.js';
import Inquiry from '../models/Inquiry.js';
import Product from '../models/Product.js';
import TeamMember from '../models/TeamMember.js';
import Job from '../models/Job.js';
import JobApplication from '../models/JobApplication.js';
import AuditLog from '../models/AuditLog.js';
import { authenticate, requireRoles, isSelfCompanyConflict } from '../middleware/auth.js';
import { recordAudit } from '../utils/audit.js';
import { sendEmail } from '../utils/email.js';
import { BRAND } from '../utils/constants.js';
import { listingDecisionEmailHtml, jobDecisionEmailHtml, welcomeEmailHtml } from '../utils/emailTemplates.js';

const router = express.Router();

const ADMIN_ROLES = ['super_admin', 'moderator', 'governance_committee', 'membership_officer', 'content_editor', 'auditor'];

router.use(authenticate, requireRoles(...ADMIN_ROLES));

// PL-ADM-02: Moderation queue (listings, pending edits, verifications, reports)
router.get('/moderation-queue', requireRoles('super_admin', 'moderator', 'governance_committee', 'auditor'), async (_req, res) => {
  try {
    const [pendingListings, pendingEdits, pendingVerifications, reports, pendingJobs, liveJobs, applicationsThisWeek, jobSeekers] = await Promise.all([
      Company.find({ listingStatus: { $in: ['pending_review', 'more_info_requested'] } })
        .select('-pendingEdits -moderationNotes -rejectionReason -teamMembers.photoUrl')
        .populate('ownerUserId', 'name email')
        .sort({ createdAt: -1 })
        .lean(),
      Company.find({ hasPendingEdits: true })
        .select('-teamMembers.photoUrl')
        .populate('ownerUserId', 'name email')
        .sort({ updatedAt: -1 })
        .lean(),
      VerificationRecord.find({ status: { $in: ['pending', 'more_info_requested'] } })
        .populate('companyId', 'name slug city website email logoUrl')
        .sort({ createdAt: -1 })
        .lean(),
      Report.find({ status: { $in: ['open', 'under_review', 'appealed'] } })
        .populate('companyId', 'name slug listingStatus')
        .sort({ createdAt: -1 })
        .lean(),
      Job.countDocuments({ status: 'pending_review' }),
      Job.countDocuments({ status: 'live' }),
      JobApplication.countDocuments({ createdAt: { $gte: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000) } }),
      User.countDocuments({ role: 'job_seeker' })
    ]);

    res.json({
      pendingListings,
      pendingEdits,
      pendingVerifications,
      reports,
      jobStats: { pendingJobs, liveJobs, applicationsThisWeek, jobSeekers }
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// PL-VER-04, PL-ADM-02, PL-ADM-04: Approve/Reject/Request info on listing or pending edits
router.post('/listings/:id/decide', requireRoles('super_admin', 'moderator', 'governance_committee'), async (req, res) => {
  try {
    const company = await Company.findById(req.params.id);
    if (!company) return res.status(404).json({ error: 'Company not found.' });

    // PL-ADM-04 & Section 9.3: Conflict of interest enforcement
    if (isSelfCompanyConflict(req.user, company._id)) {
      return res.status(403).json({
        error: 'Conflict of interest rule (PL-ADM-04): You cannot approve, reject, or edit your own or affiliated company listing.'
      });
    }

    const { decision, reason = '', eligibilityChecked = true } = req.body;
    // decision: 'approve' | 'reject' | 'more_info' | 'approve_edits' | 'reject_edits'
    if (decision === 'approve') {
      company.listingStatus = 'approved';
      company.eligibilityChecked = Boolean(eligibilityChecked);
      company.rejectionReason = '';
      company.moderationNotes = reason;
    } else if (decision === 'reject') {
      if (!reason.trim()) return res.status(400).json({ error: 'A rejection reason is required.' });
      company.listingStatus = 'rejected';
      company.rejectionReason = reason;
    } else if (decision === 'more_info') {
      if (!reason.trim()) return res.status(400).json({ error: 'Please specify what additional information is needed.' });
      company.listingStatus = 'more_info_requested';
      company.moderationNotes = reason;
    } else if (decision === 'approve_edits') {
      if (company.pendingEdits) {
        Object.assign(company, company.pendingEdits);
      }
      company.pendingEdits = null;
      company.hasPendingEdits = false;
    } else if (decision === 'reject_edits') {
      company.pendingEdits = null;
      company.hasPendingEdits = false;
      company.moderationNotes = reason;
    } else {
      return res.status(400).json({ error: 'Invalid moderation decision.' });
    }

    // Keep a permanent, admin-only trail of why a listing was rejected or
    // returned for more information.
    company.moderationHistory.push({
      action: decision,
      reason: String(reason || '').trim(),
      actorEmail: req.user.email || ''
    });
    if (company.moderationHistory.length > 50) {
      company.moderationHistory = company.moderationHistory.slice(-50);
    }

    await company.save();

    await recordAudit({
      actor: req.user,
      action: `LISTING_${decision.toUpperCase()}`,
      targetType: 'Company',
      targetId: company._id,
      reason: reason || `Moderation decision: ${decision}`
    });

    if (company.email) {
      if (decision === 'approve') {
        await sendEmail({
          to: company.email,
          subject: `Welcome to ${BRAND.shortName} — ${company.name} is now live!`,
          text: `Hello ${company.name},\n\nCongratulations! Your listing has been approved and is now live on ${BRAND.name}.\n\nThank you,\n${BRAND.name}`,
          html: welcomeEmailHtml({
            name: company.ceoName || company.name,
            companyName: company.name,
            socialLinks: company.socialLinks || {},
            companyUrl: `${process.env.CLIENT_URL || 'https://gsha-directory.vercel.app'}/companies/${company.slug}`
          })
        });
      } else {
        const subject = `${BRAND.shortName} listing update: ${company.name}`;
        const text = `Hello ${company.name},\n\nYour listing moderation decision is: ${decision}.\n${reason ? `Note: ${reason}\n` : ''}\nThank you,\n${BRAND.name}`;
        await sendEmail({
          to: company.email,
          subject,
          text,
          html: listingDecisionEmailHtml({ companyName: company.name, decision, reason })
        });
      }
    }

    res.json({ company });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// PL-VER-03, PL-VER-04: Review business verification record
router.post('/verifications/:id/decide', requireRoles('super_admin', 'moderator', 'governance_committee'), async (req, res) => {
  try {
    const record = await VerificationRecord.findById(req.params.id);
    if (!record) return res.status(404).json({ error: 'Verification record not found.' });

    if (isSelfCompanyConflict(req.user, record.companyId)) {
      return res.status(403).json({
        error: 'Conflict of interest rule (PL-ADM-04): You cannot verify your own or affiliated company.'
      });
    }

    const { decision, reason = '' } = req.body; // 'approved' | 'rejected' | 'more_info_requested'
    if (!['approved', 'rejected', 'more_info_requested'].includes(decision)) {
      return res.status(400).json({ error: 'Invalid verification decision.' });
    }

    record.status = decision;
    record.reviewedBy = req.user._id;
    record.reviewedAt = new Date();
    record.reason = reason;
    await record.save();

    const company = await Company.findById(record.companyId);
    if (company && decision === 'approved') {
      if (company.membershipStatus === 'member') {
        company.verificationLevel = 'association_member';
      } else {
        company.verificationLevel = 'business_verified';
      }
      await company.save();
    }

    await recordAudit({
      actor: req.user,
      action: `VERIFICATION_${decision.toUpperCase()}`,
      targetType: 'VerificationRecord',
      targetId: record._id,
      reason: reason || `Business verification ${decision}`
    });

    res.json({ record, company });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// PL-ACC-04, PL-ADM-06: Membership Officer - list & sync membership status
router.get('/memberships', requireRoles('super_admin', 'membership_officer', 'auditor'), async (_req, res) => {
  try {
    const companies = await Company.find({})
      .select('name slug city email logoUrl listingStatus verificationLevel membershipStatus membershipFeeStatus membershipValidUntil')
      .sort({ name: 1 })
      .lean();
    res.json({ companies });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.patch('/memberships/:companyId', requireRoles('super_admin', 'membership_officer'), async (req, res) => {
  try {
    const company = await Company.findById(req.params.companyId);
    if (!company) return res.status(404).json({ error: 'Company not found.' });

    if (isSelfCompanyConflict(req.user, company._id)) {
      return res.status(403).json({
        error: 'Conflict of interest rule: Cannot modify your own company membership status.'
      });
    }

    const { membershipStatus, membershipFeeStatus, membershipValidUntil, reason = '' } = req.body;
    if (membershipStatus) company.membershipStatus = membershipStatus;
    if (membershipFeeStatus) company.membershipFeeStatus = membershipFeeStatus;
    if (membershipValidUntil !== undefined) company.membershipValidUntil = membershipValidUntil || null;

    // PL-ADM-06: Sync membership status with verification badge
    if (company.membershipStatus === 'member' && company.membershipFeeStatus === 'paid') {
      company.verificationLevel = 'association_member';
    } else if (company.verificationLevel === 'association_member' && company.membershipStatus !== 'member') {
      company.verificationLevel = company.domainVerified ? 'business_verified' : 'email_verified';
    }

    await company.save();

    // A lapsed membership pauses live jobs; reactivation resumes them.
    if (company.membershipStatus === 'member') {
      await Job.updateMany(
        { companyId: company._id, status: 'paused', deadline: { $gt: new Date() } },
        { $set: { status: 'live' } }
      );
    } else {
      await Job.updateMany({ companyId: company._id, status: 'live' }, { $set: { status: 'paused' } });
    }

    await recordAudit({
      actor: req.user,
      action: 'MEMBERSHIP_SYNCED',
      targetType: 'Company',
      targetId: company._id,
      reason: reason || `Membership updated to ${company.membershipStatus} (${company.membershipFeeStatus})`
    });

    res.json({ company });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// PL-ADM-07: Takedown and appeal workflow
router.patch('/reports/:id', requireRoles('super_admin', 'moderator', 'governance_committee'), async (req, res) => {
  try {
    const report = await Report.findById(req.params.id);
    if (!report) return res.status(404).json({ error: 'Report not found.' });

    if (isSelfCompanyConflict(req.user, report.companyId)) {
      return res.status(403).json({
        error: 'Conflict of interest rule (PL-ADM-04): Cannot decide a report involving your own company.'
      });
    }

    const { action, resolutionNote = '' } = req.body; // 'dismiss' | 'takedown' | 'restore_appeal' | 'uphold_appeal'
    const company = await Company.findById(report.companyId);

    if (action === 'dismiss') {
      report.status = 'dismissed';
      report.resolutionNote = resolutionNote;
    } else if (action === 'takedown') {
      report.status = 'takedown_enforced';
      report.resolutionNote = resolutionNote;
      if (company) {
        company.listingStatus = 'suspended';
        await company.save();
      }
    } else if (action === 'restore_appeal') {
      report.status = 'appeal_resolved';
      report.appealDecision = resolutionNote || 'Appeal upheld; listing restored.';
      if (company) {
        company.listingStatus = 'approved';
        await company.save();
      }
    } else if (action === 'uphold_appeal') {
      report.status = 'appeal_resolved';
      report.appealDecision = resolutionNote || 'Takedown upheld after governance review.';
    } else {
      return res.status(400).json({ error: 'Invalid report action.' });
    }

    await report.save();

    await recordAudit({
      actor: req.user,
      action: `REPORT_${action.toUpperCase()}`,
      targetType: 'Report',
      targetId: report._id,
      reason: resolutionNote || `Report action: ${action}`
    });

    res.json({ report, company });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// PL-ADM-08: Bulk CSV import with validation
router.post('/import-csv', requireRoles('super_admin', 'membership_officer'), async (req, res) => {
  try {
    const { csvText } = req.body;
    if (!csvText || !csvText.trim()) return res.status(400).json({ error: 'CSV content is required.' });

    const records = parse(csvText, { columns: true, skip_empty_lines: true, trim: true });
    const created = [];
    const errors = [];

    for (let i = 0; i < records.length; i++) {
      const row = records[i];
      if (!row.name || !row.email) {
        errors.push(`Row ${i + 2}: name and email are required.`);
        continue;
      }
      const baseSlug = slugify(row.name, { lower: true, strict: true }) || `company-${i}`;
      let slug = baseSlug;
      let counter = 1;
      while (await Company.findOne({ slug })) {
        slug = `${baseSlug}-${counter++}`;
      }

      const comp = await Company.create({
        name: row.name,
        slug,
        tagline: row.tagline || '',
        description: row.description || '',
        city: row.city || 'Gujranwala',
        website: row.website || '',
        email: row.email.toLowerCase(),
        phone: row.phone || '',
        teamSizeBand: ['1-10', '11-50', '51-200', '201-500', '500+'].includes(row.teamSizeBand) ? row.teamSizeBand : '1-10',
        membershipStatus: ['member', 'non_member', 'lapsed'].includes(row.membershipStatus) ? row.membershipStatus : 'non_member',
        listingStatus: 'pending_review',
        verificationLevel: 'unverified'
      });
      created.push(comp);
    }

    await recordAudit({
      actor: req.user,
      action: 'BULK_CSV_IMPORT',
      targetType: 'Company',
      reason: `Imported ${created.length} companies (${errors.length} validation errors).`
    });

    res.json({ importedCount: created.length, errors, created });
  } catch (err) {
    res.status(400).json({ error: `CSV parse error: ${err.message}` });
  }
});

// PL-ADM-09: Reporting & Sector Analytics Dashboard
router.get('/analytics', async (_req, res) => {
  try {
    const [
      totalCompanies,
      approvedCompanies,
      pendingCompanies,
      suspendedCompanies,
      totalInquiries,
      openReports,
      verificationBreakdown,
      membershipBreakdown,
      teamSizeBreakdown,
      inquiryStatusBreakdown
    ] = await Promise.all([
      Company.countDocuments(),
      Company.countDocuments({ listingStatus: 'approved' }),
      Company.countDocuments({ listingStatus: { $in: ['pending_review', 'more_info_requested'] } }),
      Company.countDocuments({ listingStatus: 'suspended' }),
      Inquiry.countDocuments(),
      Report.countDocuments({ status: { $in: ['open', 'under_review', 'appealed'] } }),
      Company.aggregate([{ $group: { _id: '$verificationLevel', count: { $sum: 1 } } }]),
      Company.aggregate([{ $group: { _id: '$membershipStatus', count: { $sum: 1 } } }]),
      Company.aggregate([{ $group: { _id: '$teamSizeBand', count: { $sum: 1 } } }]),
      Inquiry.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }])
    ]);

    res.json({
      summary: {
        totalCompanies,
        approvedCompanies,
        pendingCompanies,
        suspendedCompanies,
        totalInquiries,
        openReports
      },
      verificationBreakdown,
      membershipBreakdown,
      teamSizeBreakdown,
      inquiryStatusBreakdown
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Inquiry monitoring: what companies are receiving (read-only for staff).
router.get('/inquiries', requireRoles('super_admin', 'moderator', 'governance_committee', 'auditor'), async (_req, res) => {
  try {
    const [inquiries, companyRollups, statusBreakdown, total] = await Promise.all([
      Inquiry.find({})
        .populate('companyId', 'name slug email logoUrl')
        .sort({ createdAt: -1 })
        .limit(100)
        .lean(),
      Inquiry.aggregate([
        {
          $group: {
            _id: '$companyId',
            count: { $sum: 1 },
            newCount: { $sum: { $cond: [{ $eq: ['$status', 'new'] }, 1, 0] } },
            wonCount: { $sum: { $cond: [{ $eq: ['$status', 'won'] }, 1, 0] } },
            lastAt: { $max: '$createdAt' }
          }
        },
        { $sort: { count: -1 } }
      ]),
      Inquiry.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]),
      Inquiry.countDocuments()
    ]);

    const companies = await Company.find({ _id: { $in: companyRollups.map((row) => row._id) } })
      .select('name slug email')
      .lean();
    const companyMap = new Map(companies.map((company) => [String(company._id), company]));

    const byCompany = companyRollups.map((row) => {
      const company = companyMap.get(String(row._id));
      return {
        companyId: row._id,
        name: company?.name || 'Removed company',
        slug: company?.slug || '',
        email: company?.email || '',
        count: row.count,
        newCount: row.newCount,
        wonCount: row.wonCount,
        lastAt: row.lastAt
      };
    });

    res.json({ total, statusBreakdown, byCompany, inquiries });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── Job moderation ────────────────────────────────────────────────────────────
function jobReviewChecklist(job) {
  const text = `${job.title || ''}\n${job.description || ''}`;
  const company = job.companyId && typeof job.companyId === 'object' ? job.companyId : {};
  return {
    companyActiveMember: company.membershipStatus === 'member' && company.listingStatus === 'approved',
    noCandidateFees: !/(registration|processing|application|training|security|interview)\s*fee|pay\s+(us|to\s+apply)|security\s+deposit|charge[sd]?\s+candidates?/i.test(text),
    noContactDetails: !/[\w.+-]+@[\w-]+\.[\w.-]+|(\+?\d[\d\s-]{8,}\d)|wa\.me|whatsapp|https?:\/\//i.test(text),
    noDiscriminatoryWording: !/\b(male|female|men|women)\s*only\b|\bonly\s+(males?|females?|men|women)\b|marital\s+status|married\s+only|\bage\s*(limit|below|above|between)?\s*\d{2}\b|\bno\s+(ladies|women|men)\b|\breligion\b|\bcaste\b/i.test(text)
  };
}

// Job review queue with counts for the dashboard tiles.
router.get('/jobs', requireRoles('super_admin', 'moderator', 'governance_committee', 'auditor'), async (_req, res) => {
  try {
    const now = new Date();
    await Job.updateMany(
      { status: 'live', $or: [{ expiresAt: { $lt: now } }, { deadline: { $lt: now } }] },
      { $set: { status: 'expired' } }
    );

    const [pending, changesRequested, liveJobs, applicationsThisWeek, jobSeekers] = await Promise.all([
      Job.find({ status: 'pending_review' })
        .populate('companyId', 'name slug email logoUrl membershipStatus listingStatus')
        .sort({ createdAt: 1 })
        .lean(),
      Job.find({ status: 'changes_requested' })
        .populate('companyId', 'name slug email logoUrl membershipStatus listingStatus')
        .sort({ updatedAt: -1 })
        .lean(),
      Job.countDocuments({ status: 'live' }),
      JobApplication.countDocuments({ createdAt: { $gte: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000) } }),
      User.countDocuments({ role: 'job_seeker' })
    ]);

    res.json({
      pending: pending.map((job) => ({ ...job, checklist: jobReviewChecklist(job) })),
      changesRequested,
      stats: { pendingJobs: pending.length, liveJobs, applicationsThisWeek, jobSeekers }
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Approve / request changes / reject a job. A reason is required for the last two.
router.post('/jobs/:id/decide', requireRoles('super_admin', 'moderator', 'governance_committee'), async (req, res) => {
  try {
    const job = await Job.findById(req.params.id).populate('companyId', 'name email membershipStatus');
    if (!job) return res.status(404).json({ error: 'Job not found.' });
    if (!['pending_review', 'changes_requested'].includes(job.status)) {
      return res.status(400).json({ error: 'This job is not waiting for review.' });
    }

    const { decision, reason = '' } = req.body;
    if (!['approve', 'request_changes', 'reject'].includes(decision)) {
      return res.status(400).json({ error: 'Invalid decision.' });
    }
    if (decision !== 'approve' && !String(reason).trim()) {
      return res.status(400).json({ error: 'A reason is required when requesting changes or rejecting.' });
    }

    if (decision === 'approve') {
      job.status = 'live';
      job.approvedAt = new Date();
      job.expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
      job.reviewReason = '';
    } else {
      job.status = decision === 'reject' ? 'rejected' : 'changes_requested';
      job.reviewReason = String(reason).trim();
    }
    await job.save();

    await recordAudit({
      actor: req.user,
      action: decision === 'approve' ? 'JOB_APPROVED' : decision === 'reject' ? 'JOB_REJECTED' : 'JOB_CHANGES_REQUESTED',
      targetType: 'Job',
      targetId: job._id,
      reason: String(reason).trim() || `Job approved: ${job.title}`
    });

    // Notify the company (best effort - never fail the decision because of email).
    const company = job.companyId;
    if (company?.email) {
      try {
        await sendEmail({
          to: company.email,
          subject: `[${BRAND.shortName} Jobs] ${decision === 'approve' ? 'Approved' : decision === 'reject' ? 'Rejected' : 'Changes requested'}: ${job.title}`,
          text: `Hello ${company.name},\n\nYour job "${job.title}" was ${decision === 'approve' ? 'approved and is now live' : decision === 'reject' ? 'rejected' : 'returned for changes'}.${reason ? `\n\nReason: ${reason}` : ''}\n\nManage your jobs in the company dashboard.`,
          html: jobDecisionEmailHtml({ companyName: company.name, jobTitle: job.title, decision, reason })
        });
      } catch (mailErr) {
        console.error('[EMAIL] Job decision email failed:', mailErr.message);
      }
    }

    res.json({ job });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Job seekers directory: search and suspend.
router.get('/job-seekers', requireRoles('super_admin', 'moderator', 'governance_committee', 'auditor'), async (req, res) => {
  try {
    const q = String(req.query.q || '').trim();
    const filter = { role: 'job_seeker' };
    if (q) {
      const regex = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      filter.$or = [{ name: regex }, { email: regex }, { city: regex }, { skills: regex }];
    }
    const seekers = await User.find(filter)
      .select('name email phone city currentRole yearsExperience skills cvOriginalName jobSeekerSuspended emailVerified createdAt')
      .sort({ createdAt: -1 })
      .limit(200)
      .lean();

    const applicationCounts = await JobApplication.aggregate([
      { $match: { applicantUserId: { $in: seekers.map((s) => s._id) } } },
      { $group: { _id: '$applicantUserId', count: { $sum: 1 } } }
    ]);
    const countMap = new Map(applicationCounts.map((row) => [String(row._id), row.count]));

    res.json({ seekers: seekers.map((s) => ({ ...s, applicationsCount: countMap.get(String(s._id)) || 0 })) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.patch('/job-seekers/:id/suspend', requireRoles('super_admin', 'moderator', 'governance_committee'), async (req, res) => {
  try {
    const seeker = await User.findOne({ _id: req.params.id, role: 'job_seeker' });
    if (!seeker) return res.status(404).json({ error: 'Job seeker not found.' });
    seeker.jobSeekerSuspended = Boolean(req.body.suspended);
    await seeker.save();
    await recordAudit({
      actor: req.user,
      action: seeker.jobSeekerSuspended ? 'JOB_SEEKER_SUSPENDED' : 'JOB_SEEKER_REINSTATED',
      targetType: 'User',
      targetId: seeker._id,
      reason: `${seeker.jobSeekerSuspended ? 'Suspended' : 'Reinstated'} job seeker ${seeker.email}`
    });
    res.json({ user: { _id: seeker._id, name: seeker.name, email: seeker.email, jobSeekerSuspended: seeker.jobSeekerSuspended } });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Header notification feed: items waiting for staff attention.
router.get('/notifications', async (_req, res) => {
  try {
    const [listings, edits, verifications, reports, deletions, pendingJobs, counts] = await Promise.all([
      Company.find({ listingStatus: { $in: ['pending_review', 'more_info_requested'] } })
        .select('name createdAt').sort({ createdAt: -1 }).limit(8).lean(),
      Company.find({ hasPendingEdits: true })
        .select('name updatedAt').sort({ updatedAt: -1 }).limit(8).lean(),
      VerificationRecord.find({ status: { $in: ['pending', 'more_info_requested'] } })
        .populate('companyId', 'name').select('companyId documentType createdAt').sort({ createdAt: -1 }).limit(8).lean(),
      Report.find({ status: { $in: ['open', 'under_review', 'appealed'] } })
        .populate('companyId', 'name').select('companyId reason createdAt').sort({ createdAt: -1 }).limit(8).lean(),
      User.find({ deletionRequestedAt: { $ne: null } })
        .select('name email deletionRequestedAt').sort({ deletionRequestedAt: -1 }).limit(8).lean(),
      Job.find({ status: 'pending_review' })
        .populate('companyId', 'name').select('title companyId createdAt').sort({ createdAt: -1 }).limit(8).lean(),
      Promise.all([
        Company.countDocuments({ listingStatus: { $in: ['pending_review', 'more_info_requested'] } }),
        Company.countDocuments({ hasPendingEdits: true }),
        VerificationRecord.countDocuments({ status: { $in: ['pending', 'more_info_requested'] } }),
        Report.countDocuments({ status: { $in: ['open', 'under_review', 'appealed'] } }),
        User.countDocuments({ deletionRequestedAt: { $ne: null } }),
        Job.countDocuments({ status: 'pending_review' })
      ])
    ]);

    const [listingCount, editCount, verificationCount, reportCount, deletionCount, jobCount] = counts;

    const notifications = [
      ...listings.map((c) => ({ id: `listing-${c._id}`, type: 'listing', title: `New listing: ${c.name}`, subtitle: 'Waiting for review', createdAt: c.createdAt })),
      ...pendingJobs.map((job) => ({ id: `job-${job._id}`, type: 'job', title: `New job: ${job.title}`, subtitle: job.companyId?.name || 'Company', createdAt: job.createdAt })),
      ...edits.map((c) => ({ id: `edit-${c._id}`, type: 'edit', title: `Profile edit: ${c.name}`, subtitle: 'Pending approval', createdAt: c.updatedAt })),
      ...verifications.map((v) => ({ id: `verification-${v._id}`, type: 'verification', title: `Verification: ${v.companyId?.name || 'Company'}`, subtitle: `${String(v.documentType || '').toUpperCase()} document`, createdAt: v.createdAt })),
      ...reports.map((r) => ({ id: `report-${r._id}`, type: 'report', title: `Report: ${r.companyId?.name || 'Company'}`, subtitle: String(r.reason || '').replace(/_/g, ' '), createdAt: r.createdAt })),
      ...deletions.map((u) => ({ id: `deletion-${u._id}`, type: 'deletion', title: `Deletion request: ${u.name || u.email}`, subtitle: 'Account deletion requested', createdAt: u.deletionRequestedAt }))
    ].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

    res.json({
      total: listingCount + editCount + verificationCount + reportCount + deletionCount + jobCount,
      counts: {
        listings: listingCount,
        jobs: jobCount,
        edits: editCount,
        verifications: verificationCount,
        reports: reportCount,
        deletions: deletionCount
      },
      notifications
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// PL-ADM-03: Immutable Audit Logs
router.get('/audit-logs', requireRoles('super_admin', 'auditor', 'governance_committee', 'moderator'), async (req, res) => {
  try {
    const logs = await AuditLog.find({}).sort({ createdAt: -1 }).limit(200).lean();
    res.json({ logs });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// PL-ADM-01: User & Role Management
router.get('/users', requireRoles('super_admin', 'auditor'), async (_req, res) => {
  try {
    const users = await User.find({})
      .select('-passwordHash -mfaSecret')
      .populate('companyId', 'name slug')
      .sort({ createdAt: -1 })
      .lean();
    res.json({ users });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.patch('/users/:id/role', requireRoles('super_admin'), async (req, res) => {
  try {
    const { role } = req.body;
    const validRoles = ['buyer', 'company_user', 'moderator', 'membership_officer', 'content_editor', 'auditor', 'governance_committee', 'super_admin'];
    if (!validRoles.includes(role)) return res.status(400).json({ error: 'Invalid role.' });
    const user = await User.findByIdAndUpdate(req.params.id, { role }, { new: true }).select('-passwordHash -mfaSecret');
    if (!user) return res.status(404).json({ error: 'User not found.' });

    await recordAudit({
      actor: req.user,
      action: 'USER_ROLE_CHANGED',
      targetType: 'User',
      targetId: user._id,
      reason: `Role changed to ${role}`
    });
    res.json({ user });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Remove a user account from the console (super admin only).
router.delete('/users/:id', requireRoles('super_admin'), async (req, res) => {
  try {
    if (String(req.params.id) === String(req.user._id)) {
      return res.status(400).json({ error: 'You cannot remove your own account.' });
    }
    const user = await User.findById(req.params.id);
    if (!user) return res.status(404).json({ error: 'User not found.' });

    if (user.role === 'super_admin') {
      const otherAdmins = await User.countDocuments({ role: 'super_admin', _id: { $ne: user._id } });
      if (otherAdmins === 0) return res.status(400).json({ error: 'At least one super admin must remain.' });
    }

    await User.findByIdAndDelete(user._id);
    await recordAudit({
      actor: req.user,
      action: 'USER_REMOVED',
      targetType: 'User',
      targetId: user._id,
      reason: `Removed ${user.email} (${user.role})`
    });
    res.json({ message: `${user.name || user.email} removed.` });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/deletion-requests', requireRoles('super_admin', 'moderator', 'governance_committee'), async (req, res) => {
  try {
    const users = await User.find({ deletionRequestedAt: { $ne: null } })
      .select('name email role companyId deletionRequestedAt createdAt')
      .sort({ deletionRequestedAt: -1 })
      .lean();
    res.json({ requests: users });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/deletion-requests/:id', requireRoles('super_admin', 'moderator', 'governance_committee'), async (req, res) => {
  try {
    const user = await User.findById(req.params.id);
    if (!user) return res.status(404).json({ error: 'User not found.' });

    if (user.companyId) {
      await Company.findByIdAndUpdate(user.companyId, { $unset: { ownerUserId: '' } });
    }
    await User.findByIdAndDelete(user._id);

    await recordAudit({
      actor: req.user,
      action: 'USER_DELETED',
      targetType: 'User',
      targetId: user._id,
      reason: `Account deletion request approved for ${user.email}`
    });
    res.json({ message: `Deleted account ${user.email}.` });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/companies/:id', requireRoles('super_admin', 'moderator', 'governance_committee'), async (req, res) => {
  try {
    const company = await Company.findById(req.params.id);
    if (!company) return res.status(404).json({ error: 'Company not found.' });

    // Removing a listing also removes the login credentials tied to it.
    const linkedUsers = await User.find({
      $or: [{ companyId: company._id }, { _id: company.ownerUserId }]
    }).select('_id email');

    const removable = linkedUsers.filter((u) => String(u._id) !== String(req.user._id));
    if (removable.length) {
      await User.deleteMany({ _id: { $in: removable.map((u) => u._id) } });
    }

    if (company.ownerUserId && String(company.ownerUserId) === String(req.user._id)) {
      await User.findByIdAndUpdate(company.ownerUserId, { $unset: { companyId: '' } });
    }
    await Company.findByIdAndDelete(company._id);
    // Keep job data consistent when a company is removed.
    await Job.deleteMany({ companyId: company._id });
    await JobApplication.deleteMany({ companyId: company._id });

    await recordAudit({
      actor: req.user,
      action: 'COMPANY_DELETED',
      targetType: 'Company',
      targetId: company._id,
      reason: `Removed company ${company.name} and ${removable.length} linked account(s)`
    });
    res.json({ message: `Removed company ${company.name} and ${removable.length} linked account(s).` });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GSHA team roster shown on the About Us page.
router.get('/team', requireRoles('super_admin', 'content_editor', 'moderator'), async (_req, res) => {
  try {
    const members = await TeamMember.find({}).sort({ order: 1, createdAt: 1 });
    res.json({ members });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

function validateTeamMember(body) {
  const name = String(body.name || '').trim();
  const role = String(body.role || '').trim();
  const company = String(body.company || '').trim();
  const description = String(body.description || '').trim();
  const photoUrl = String(body.photoUrl || '').trim();
  if (!name) return { error: 'Name is required.' };
  if (name.length > 80) return { error: 'Name must be 80 characters or fewer.' };
  if (role.length > 120) return { error: 'Role must be 120 characters or fewer.' };
  if (company.length > 120) return { error: 'Company must be 120 characters or fewer.' };
  if (description.length > 300) return { error: 'Description must be 300 characters or fewer.' };
  if (photoUrl && (!photoUrl.startsWith('data:image/') || photoUrl.length > 300000)) {
    return { error: 'Photo must be a compressed image under 300 KB.' };
  }
  const rawLinks = body.socialLinks && typeof body.socialLinks === 'object' ? body.socialLinks : {};
  const socialLinks = {
    linkedin: String(rawLinks.linkedin || '').trim(),
    facebook: String(rawLinks.facebook || '').trim(),
    twitter: String(rawLinks.twitter || '').trim(),
    github: String(rawLinks.github || '').trim(),
    instagram: String(rawLinks.instagram || '').trim(),
    website: String(rawLinks.website || '').trim()
  };
  const slug = slugify(name, { lower: true, strict: true }) || '';
  return { value: { name, slug, role, company, description, photoUrl, socialLinks } };
}

router.post('/team', requireRoles('super_admin', 'content_editor'), async (req, res) => {
  try {
    const { error, value } = validateTeamMember(req.body);
    if (error) return res.status(400).json({ error });
    const member = await TeamMember.create(value);
    await recordAudit({ actor: req.user, action: 'TEAM_MEMBER_ADDED', targetType: 'TeamMember', targetId: member._id, reason: `Added ${member.name}` });
    res.status(201).json({ member });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.put('/team/:id', requireRoles('super_admin', 'content_editor'), async (req, res) => {
  try {
    const { error, value } = validateTeamMember(req.body);
    if (error) return res.status(400).json({ error });
    const member = await TeamMember.findByIdAndUpdate(req.params.id, value, { new: true });
    if (!member) return res.status(404).json({ error: 'Team member not found.' });
    await recordAudit({ actor: req.user, action: 'TEAM_MEMBER_UPDATED', targetType: 'TeamMember', targetId: member._id, reason: `Updated ${member.name}` });
    res.json({ member });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/team/:id', requireRoles('super_admin', 'content_editor'), async (req, res) => {
  try {
    const member = await TeamMember.findByIdAndDelete(req.params.id);
    if (!member) return res.status(404).json({ error: 'Team member not found.' });
    await recordAudit({ actor: req.user, action: 'TEAM_MEMBER_REMOVED', targetType: 'TeamMember', targetId: member._id, reason: `Removed ${member.name}` });
    res.json({ message: `${member.name} removed.` });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Admin-side edit of a company record (identity, contact, profile and listing status).
router.patch('/companies/:id', requireRoles('super_admin', 'membership_officer', 'moderator', 'governance_committee'), async (req, res) => {
  try {
    const company = await Company.findById(req.params.id);
    if (!company) return res.status(404).json({ error: 'Company not found.' });

    if (isSelfCompanyConflict(req.user, company._id)) {
      return res.status(403).json({ error: 'Conflict of interest rule: cannot edit your own or an affiliated company.' });
    }

    const body = req.body || {};

    if (body.name !== undefined) {
      const name = String(body.name).trim();
      if (!name) return res.status(400).json({ error: 'Company name is required.' });
      if (name.length > 120) return res.status(400).json({ error: 'Company name must be 120 characters or fewer.' });
      company.name = name;
    }
    if (body.tagline !== undefined) {
      const tagline = String(body.tagline).trim();
      if (tagline.length > 120) return res.status(400).json({ error: 'Tagline must be 120 characters or fewer.' });
      company.tagline = tagline;
    }

    for (const field of ['description', 'website', 'email', 'phone', 'whatsapp', 'ceoName', 'minProjectSize', 'hourlyRate']) {
      if (body[field] !== undefined) company[field] = String(body[field]).trim();
    }

    for (const field of ['languages', 'industries', 'technologies']) {
      if (body[field] !== undefined) {
        if (!Array.isArray(body[field])) return res.status(400).json({ error: `${field} must be a list.` });
        company[field] = body[field].map((item) => String(item).trim()).filter(Boolean).slice(0, 100);
      }
    }

    if (body.foundingYear !== undefined) {
      if (body.foundingYear === '' || body.foundingYear === null) {
        company.foundingYear = undefined;
      } else {
        const year = Number(body.foundingYear);
        if (!Number.isInteger(year) || year < 1980 || year > 2030) {
          return res.status(400).json({ error: 'Business since must be a year between 1980 and 2030.' });
        }
        company.foundingYear = year;
      }
    }

    const enumFields = {
      teamSizeBand: Company.schema.path('teamSizeBand')?.enumValues,
      listingStatus: Company.schema.path('listingStatus')?.enumValues,
      verificationLevel: Company.schema.path('verificationLevel')?.enumValues
    };
    for (const [field, allowed] of Object.entries(enumFields)) {
      if (body[field] !== undefined && allowed?.length) {
        if (!allowed.includes(body[field])) return res.status(400).json({ error: `Invalid ${field}.` });
        company[field] = body[field];
      }
    }

    if (body.primaryLocation && typeof body.primaryLocation === 'object') {
      const city = String(body.primaryLocation.city || '').trim();
      const area = String(body.primaryLocation.area || '').trim();
      const address = String(body.primaryLocation.address || '').trim();
      if (!company.locations?.length) {
        company.locations = [{ city: city || 'Gujranwala', area, address, isPrimary: true }];
      } else {
        company.locations[0].city = city || company.locations[0].city || 'Gujranwala';
        company.locations[0].area = area;
        company.locations[0].address = address;
        company.locations[0].isPrimary = true;
      }
    }

    if (body.socialLinks && typeof body.socialLinks === 'object') {
      for (const network of ['linkedin', 'github', 'twitter', 'facebook', 'instagram']) {
        if (body.socialLinks[network] !== undefined) {
          company.socialLinks[network] = String(body.socialLinks[network]).trim();
        }
      }
    }

    if (body.teamMembers !== undefined) {
      if (!Array.isArray(body.teamMembers)) {
        return res.status(400).json({ error: 'teamMembers must be a list.' });
      }
      company.teamMembers = body.teamMembers
        .filter((m) => m && typeof m === 'object')
        .map((m) => ({
          firstName: String(m.firstName || '').trim(),
          lastName: String(m.lastName || '').trim(),
          role: String(m.role || '').trim(),
          favoriteProject: String(m.favoriteProject || '').trim(),
          photoUrl: String(m.photoUrl || '').trim(),
          bio: String(m.bio || '').trim(),
          longBio: String(m.longBio || '').trim(),
          tags: Array.isArray(m.tags) ? m.tags.map((t) => String(t).trim()).filter(Boolean) : [],
          featured: Boolean(m.featured),
          socialLinks: {
            linkedin: String(m.socialLinks?.linkedin || '').trim(),
            facebook: String(m.socialLinks?.facebook || '').trim(),
            twitter: String(m.socialLinks?.twitter || '').trim(),
            github: String(m.socialLinks?.github || '').trim(),
            instagram: String(m.socialLinks?.instagram || '').trim(),
            website: String(m.socialLinks?.website || '').trim()
          }
        }))
        .slice(0, 100);
    }

    await company.save();

    await recordAudit({
      actor: req.user,
      action: 'COMPANY_UPDATED_BY_ADMIN',
      targetType: 'Company',
      targetId: company._id,
      reason: `Admin ${req.user.email} edited ${company.name}'s company details.`
    });

    res.json({ company });
  } catch (err) {
    if (err.name === 'ValidationError') {
      return res.status(400).json({ error: Object.values(err.errors)[0]?.message || 'Invalid company data.' });
    }
    res.status(500).json({ error: err.message });
  }
});

// Full company record for the admin detail view.
router.get('/companies/:id', requireRoles('super_admin', 'membership_officer', 'auditor', 'moderator', 'governance_committee'), async (req, res) => {
  try {
    const company = await Company.findById(req.params.id)
      .select('-teamMembers.photoUrl -pendingEdits')
      .lean();
    if (!company) return res.status(404).json({ error: 'Company not found.' });

    const [products, reports, inquiriesCount, verifications, owner] = await Promise.all([
      Product.find({ companyId: company._id }).lean(),
      Report.find({ companyId: company._id }).sort({ createdAt: -1 }).limit(10).lean(),
      Inquiry.countDocuments({ companyId: company._id }),
      VerificationRecord.find({ companyId: company._id }).select('documentType status originalName createdAt').sort({ createdAt: -1 }).lean(),
      company.ownerUserId ? User.findById(company.ownerUserId).select('name email passwordSet').lean() : null
    ]);

    res.json({ company, products, reports, inquiriesCount, verifications, owner });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
