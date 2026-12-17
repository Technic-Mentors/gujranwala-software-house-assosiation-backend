import JobApplication from '../models/JobApplication.js';
import Job from '../models/Job.js';
import Company from '../models/Company.js';
import { sendEmail } from './email.js';
import { BRAND } from './constants.js';
import { jobApplicantDigestEmailHtml } from './emailTemplates.js';

/**
 * Sends one daily digest of new applicants per company and marks the
 * applications as digested. Returns the number of digests sent.
 */
export async function sendJobApplicantDigests() {
  const pending = await JobApplication.find({ digestSentAt: null })
    .select('jobId companyId applicantName applicantEmail')
    .lean();
  if (!pending.length) return 0;

  const byCompany = new Map();
  for (const application of pending) {
    const key = String(application.companyId);
    if (!byCompany.has(key)) byCompany.set(key, []);
    byCompany.get(key).push(application);
  }

  let sent = 0;
  for (const [companyId, applications] of byCompany) {
    const company = await Company.findById(companyId).select('name email').lean();
    if (!company?.email) continue;

    const jobIds = [...new Set(applications.map((a) => String(a.jobId)))];
    const jobs = await Job.find({ _id: { $in: jobIds } }).select('title').lean();
    const titleMap = new Map(jobs.map((j) => [String(j._id), j.title]));

    const grouped = jobIds.map((id) => ({
      title: titleMap.get(id) || 'Job',
      applicants: applications
        .filter((a) => String(a.jobId) === id)
        .map((a) => ({ name: a.applicantName, email: a.applicantEmail }))
    }));

    try {
      await sendEmail({
        to: company.email,
        subject: `[${BRAND.shortName} Jobs] Daily applicant digest`,
        text: `Hello ${company.name},\n\nNew applicants:\n${grouped.map((g) => `${g.title}: ${g.applicants.map((a) => `${a.name} (${a.email})`).join(', ')}`).join('\n')}\n\nOpen your company dashboard to review them.`,
        html: jobApplicantDigestEmailHtml({ companyName: company.name, jobs: grouped })
      });
      sent += 1;
    } catch (err) {
      console.error('[EMAIL] Applicant digest failed:', err.message);
      continue;
    }

    await JobApplication.updateMany(
      { _id: { $in: applications.map((a) => a._id) } },
      { $set: { digestSentAt: new Date() } }
    );
  }

  return sent;
}

/** Runs the digest once a day. Best effort: serverless deployments skip it. */
export function startJobDigestScheduler() {
  const run = () => {
    sendJobApplicantDigests().catch((err) => console.error('[JOBS] Digest failed:', err.message));
  };
  const timer = setInterval(run, 24 * 60 * 60 * 1000);
  if (typeof timer.unref === 'function') timer.unref();
  return timer;
}
