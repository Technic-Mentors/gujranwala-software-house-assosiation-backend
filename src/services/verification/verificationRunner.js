import Company from '../../models/Company.js';
import Verification from '../../models/Verification.js';
import VerificationEvidence from '../../models/VerificationEvidence.js';
import { evaluatePhoneModule } from './phoneService.js';
import { verifyLocation } from './locationService.js';
import { verifyWebsite } from './websiteService.js';
import { verifyRegistration } from './registrationService.js';
import { verifyOnlinePresence } from './onlinePresenceService.js';
import { calculateVerificationScore } from './scoreService.js';
import { runAiAnalysis } from './aiAnalysisService.js';
import { recordAudit } from '../../utils/audit.js';
import { sendEmail } from '../../utils/email.js';
import { BRAND } from '../../utils/constants.js';
import { welcomeEmailHtml } from '../../utils/emailTemplates.js';

/**
 * Deterministic, rule-based auto-approval gate.
 * AI never approves or rejects autonomously — only these hard evidence rules decide.
 * Configure via env:
 *   AUTO_APPROVE_LISTINGS=true|false (default: true)
 *   AUTO_APPROVE_MIN_SCORE=75        (default: 75)
 */
export function evaluateAutoApproval(company, modules, scoreResult, aiAnalysis) {
  const enabled = String(process.env.AUTO_APPROVE_LISTINGS ?? 'true').toLowerCase() !== 'false';
  const minScore = Math.max(0, Math.min(100, Number(process.env.AUTO_APPROVE_MIN_SCORE) || 75));
  const blockers = [];

  if (!enabled) blockers.push('Auto-approval is disabled.');
  if (!['pending_review', 'more_info_requested'].includes(company.listingStatus)) {
    blockers.push(`Listing status "${company.listingStatus}" is not eligible for auto-approval.`);
  }
  if (!company.name?.trim() || !company.email?.trim()) {
    blockers.push('Company name and email are required.');
  }
  if (scoreResult.score < minScore) {
    blockers.push(`Score ${scoreResult.score}/100 is below the auto-approval threshold (${minScore}).`);
  }
  if (modules.phone?.status !== 'pass') {
    blockers.push('Phone/OTP verification has not passed yet.');
  }
  if (modules.location?.status !== 'pass') {
    blockers.push('Office location verification has not passed yet.');
  }
  const declaredCity = String(company.locations?.[0]?.city || company.city || '').trim();
  const inGujranwala = modules.location?.details?.inGujranwala;
  if (!/gujranwala/i.test(declaredCity) || inGujranwala === false) {
    blockers.push(`Only Gujranwala-based companies are eligible (detected city: ${declaredCity || 'unknown'}).`);
  }
  if (modules.registration?.details?.hasDuplicate) {
    blockers.push('Duplicate registration/NTN number detected.');
  }
  if (Array.isArray(aiAnalysis?.discrepancies) && aiAnalysis.discrepancies.length > 0) {
    blockers.push(`${aiAnalysis.discrepancies.length} discrepancy item(s) flagged for manual review.`);
  }

  return {
    eligible: blockers.length === 0,
    minScore,
    blockers
  };
}

function mapStatusToEvidenceResult(status) {
  if (status === 'pass') return 'pass';
  if (status === 'partial') return 'partial';
  if (status === 'fail') return 'fail';
  if (status === 'admin_assisted') return 'admin_assisted';
  return 'unavailable';
}

export async function getOrCreateVerification(companyId) {
  let verification = await Verification.findOne({ companyId });
  if (!verification) {
    verification = await Verification.create({ companyId, overallStatus: 'in_progress' });
    await Company.findByIdAndUpdate(companyId, {
      verificationId: verification._id,
      verificationStatus: 'in_progress'
    });
  }
  return verification;
}

/**
 * Executes all verification modules for a company, saves VerificationEvidence,
 * runs advisory AI/rule analysis, and updates Verification + Company score.
 * Works cleanly inside Vercel/Express ($0 stack) without requiring Redis.
 */
export async function runVerificationChecks(companyId) {
  const company = await Company.findById(companyId);
  if (!company) throw new Error('Company not found.');

  const verification = await getOrCreateVerification(companyId);

  // Run independent evidence collectors concurrently
  const [locationMod, websiteMod, registrationMod, onlinePresenceMod] = await Promise.all([
    verifyLocation(company, verification.confirmedLocation),
    verifyWebsite(company),
    verifyRegistration(company),
    verifyOnlinePresence(company)
  ]);
  const phoneMod = evaluatePhoneModule(verification, company);

  const modules = {
    phone: phoneMod,
    location: locationMod,
    website: websiteMod,
    registration: registrationMod,
    onlinePresence: onlinePresenceMod
  };

  const scoreResult = calculateVerificationScore(modules);
  const aiAnalysis = await runAiAnalysis(company, modules, scoreResult);

  // Save fresh evidence snapshots
  await VerificationEvidence.deleteMany({ verificationId: verification._id });
  const evidenceDocs = [
    { type: 'phone', mod: phoneMod },
    { type: 'location', mod: locationMod },
    { type: 'website', mod: websiteMod },
    { type: 'registration', mod: registrationMod },
    { type: 'online_presence', mod: onlinePresenceMod },
    {
      type: 'ai_analysis',
      mod: {
        source: aiAnalysis.provider,
        status: aiAnalysis.discrepancies.length > 0 ? 'partial' : 'pass',
        summary: aiAnalysis.summary,
        details: {
          riskAssessment: aiAnalysis.riskAssessment,
          recommendation: aiAnalysis.recommendation,
          discrepancies: aiAnalysis.discrepancies,
          missingDetails: aiAnalysis.missingDetails
        },
        checkedAt: aiAnalysis.analyzedAt
      }
    }
  ].map(({ type, mod }) => ({
    verificationId: verification._id,
    companyId: company._id,
    evidenceType: type,
    source: mod.source || type,
    result: mapStatusToEvidenceResult(mod.status),
    summary: mod.summary || '',
    data: mod.details || {},
    verifiedAt: mod.checkedAt || new Date()
  }));

  await VerificationEvidence.insertMany(evidenceDocs);

  // Deterministic rule-based auto-approval check (AI never decides alone)
  const autoApproval = evaluateAutoApproval(company, modules, scoreResult, aiAnalysis);

  // Update Verification document without overriding an explicit admin decision unless pending
  verification.modules = modules;
  verification.score = scoreResult.score;
  verification.scoreBand = scoreResult.scoreBand;
  verification.riskLevel = aiAnalysis.riskAssessment || scoreResult.riskLevel;
  verification.aiAnalysis = aiAnalysis;
  verification.discrepancies = aiAnalysis.discrepancies;
  verification.lastCheckedAt = new Date();

  let autoApproved = false;
  if (autoApproval.eligible && !['verified', 'rejected'].includes(verification.overallStatus)) {
    const reason = `Auto-approved by verification policy (score ${scoreResult.score}/100 >= ${autoApproval.minScore}, phone & location verified, no duplicates or discrepancies).`;
    verification.overallStatus = 'verified';
    verification.adminDecision = {
      decision: 'auto_approved',
      reason,
      decidedBy: null,
      decidedAt: new Date()
    };
    autoApproved = true;
  } else if (!['verified', 'rejected'].includes(verification.overallStatus)) {
    verification.overallStatus = 'pending_review';
  }
  await verification.save();

  // Keep Company summary fields in sync
  company.verificationId = verification._id;
  company.verificationScore = scoreResult.score;
  if (autoApproved) {
    company.verificationStatus = 'verified';
    company.verifiedAt = new Date();
    company.verifiedBy = null;
    company.listingStatus = 'approved';
    company.eligibilityChecked = true;
    company.rejectionReason = '';
    company.verificationLevel = company.membershipStatus === 'member' ? 'association_member' : 'business_verified';
  } else if (!['verified', 'rejected'].includes(company.verificationStatus)) {
    company.verificationStatus = verification.overallStatus;
  }
  if (websiteMod.details?.domainMatch) {
    company.domainVerified = true;
  }
  await company.save();

  if (autoApproved) {
    await recordAudit({
      actor: null,
      action: 'VERIFICATION_AUTO_APPROVED',
      targetType: 'Company',
      targetId: company._id,
      reason: verification.adminDecision.reason,
      metadata: { verificationId: String(verification._id), score: scoreResult.score }
    });

    if (company.email) {
      try {
        await sendEmail({
          to: company.email,
          subject: `Welcome to ${BRAND.shortName} — ${company.name} is now live!`,
          text: `Hello ${company.name},\n\nYour business details passed automated verification (score: ${scoreResult.score}/100) and your listing is now live on ${BRAND.shortName}.\n`,
          html: welcomeEmailHtml({
            name: company.ceoName || company.name,
            companyName: company.name,
            socialLinks: company.socialLinks || {},
            companyUrl: `${process.env.CLIENT_URL || 'https://gsha-directory.vercel.app'}/companies/${company.slug}`
          })
        });
      } catch (emailErr) {
        console.error('[VERIFY] Auto-approval email failed:', emailErr.message);
      }
    }
  }

  const evidence = await VerificationEvidence.find({ verificationId: verification._id }).sort({ createdAt: 1 }).lean();
  return {
    verification,
    evidence,
    company,
    autoApproval: {
      ...autoApproval,
      approved: autoApproved
    }
  };
}
