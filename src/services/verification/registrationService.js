import VerificationRecord from '../../models/VerificationRecord.js';

const OFFICIAL_PORTALS = {
  ntn: 'https://e.fbr.gov.pk/',
  secp: 'https://eservices.secp.gov.pk/',
  pseb: 'https://pseb.org.pk/'
};

/**
 * Business Registration Verification (25 pts).
 * SECP / FBR do not expose open public REST APIs, so this validates uploaded
 * evidence, checks for duplicates across other companies, and prepares an
 * admin-assisted review checklist with official portal links.
 */
export async function verifyRegistration(company) {
  const checkedAt = new Date();
  const maxScore = 25;

  const records = await VerificationRecord.find({ companyId: company._id })
    .sort({ createdAt: -1 })
    .lean();

  if (records.length === 0) {
    return {
      status: 'needs_info',
      score: 0,
      maxScore,
      source: 'document_registry',
      summary: 'No SECP, FBR/NTN, PSEB, or office utility bill uploaded yet.',
      details: { documentCount: 0, duplicateDetected: false, officialPortals: OFFICIAL_PORTALS },
      checkedAt
    };
  }

  const approvedDocs = records.filter((r) => r.status === 'approved');
  const hasSecpOrNtn = records.some((r) => ['secp', 'ntn', 'pseb'].includes(r.documentType));
  const hasUtilityBill = records.some((r) => r.documentType === 'utility_bill');
  const hasDocNumber = records.some((r) => Boolean(String(r.documentNumber || '').trim()));
  const domainMatched = records.some((r) => Boolean(r.domainMatchChecked));

  // Duplicate check on documentNumber across other companies
  const docNumbers = records
    .map((r) => String(r.documentNumber || '').trim())
    .filter((n) => n.length >= 4);

  let duplicateDetected = false;
  if (docNumbers.length > 0) {
    const dup = await VerificationRecord.findOne({
      companyId: { $ne: company._id },
      documentNumber: { $in: docNumbers }
    }).lean();
    duplicateDetected = Boolean(dup);
  }

  let score = 0;
  if (hasSecpOrNtn) score += 10;
  if (hasDocNumber) score += 5;
  if (hasUtilityBill) score += 4;
  if (domainMatched) score += 3;
  if (approvedDocs.length > 0) score += 3;
  if (duplicateDetected) score = Math.max(0, score - 15);

  let status = 'admin_assisted';
  if (duplicateDetected) status = 'fail';
  else if (approvedDocs.length > 0 && hasSecpOrNtn) status = 'pass';

  const summary = duplicateDetected
    ? 'Warning: submitted registration/NTN number matches another company record. Admin investigation required.'
    : approvedDocs.length > 0
      ? `Registration evidence approved by admin (${records.length} document${records.length === 1 ? '' : 's'}).`
      : `${records.length} document${records.length === 1 ? '' : 's'} uploaded. External SECP/FBR API is unavailable — ready for admin-assisted verification.`;

  return {
    status,
    score: Math.min(maxScore, score),
    maxScore,
    source: approvedDocs.length > 0 ? 'admin_verified' : 'admin_assisted',
    summary,
    details: {
      documentCount: records.length,
      types: [...new Set(records.map((r) => r.documentType))],
      hasDocNumber,
      hasUtilityBill,
      domainMatched,
      approvedCount: approvedDocs.length,
      duplicateDetected,
      officialPortals: OFFICIAL_PORTALS
    },
    checkedAt
  };
}
