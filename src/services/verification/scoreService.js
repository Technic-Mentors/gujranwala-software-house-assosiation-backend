export const SCORE_WEIGHTS = {
  phone: 20,
  location: 25,
  website: 15,
  registration: 25, // Post-listing step (excluded from listing verification score)
  onlinePresence: 15
};

const LISTING_TOTAL_WEIGHT =
  SCORE_WEIGHTS.phone +
  SCORE_WEIGHTS.location +
  SCORE_WEIGHTS.website +
  SCORE_WEIGHTS.onlinePresence; // 75 scaled to 100

/**
 * Deterministic 100-point listing verification scoring.
 * Excludes Business Registration (handled as the next step after listing).
 * Never auto-approves or auto-rejects; missing evidence does not imply fraud.
 */
export function calculateVerificationScore(modules = {}) {
  const clamp = (val, max) => Math.max(0, Math.min(max, Math.round(Number(val) || 0)));

  const phone = clamp(modules.phone?.score, SCORE_WEIGHTS.phone);
  const location = clamp(modules.location?.score, SCORE_WEIGHTS.location);
  const website = clamp(modules.website?.score, SCORE_WEIGHTS.website);
  const registration = clamp(modules.registration?.score, SCORE_WEIGHTS.registration);
  const onlinePresence = clamp(modules.onlinePresence?.score, SCORE_WEIGHTS.onlinePresence);

  const listingEarned = phone + location + website + onlinePresence;
  const score = Math.min(100, Math.round((listingEarned / LISTING_TOTAL_WEIGHT) * 100));

  let scoreBand = 'insufficient';
  if (score >= 85) scoreBand = 'strong';
  else if (score >= 60) scoreBand = 'manual_review';

  let riskLevel = 'unknown';
  if (score >= 85) riskLevel = 'low';
  else if (score >= 60) riskLevel = 'medium';
  else riskLevel = 'high';

  // If the only reason for a low score is unavailable external checks (not failures),
  // keep riskLevel as 'unknown' or 'medium' so missing evidence isn't labeled as fraud.
  const statuses = [
    modules.phone?.status,
    modules.location?.status,
    modules.website?.status,
    modules.onlinePresence?.status
  ];
  const hasExplicitFail = statuses.includes('fail');
  if (!hasExplicitFail && score < 60) {
    riskLevel = 'medium';
  }

  return {
    score,
    scoreBand,
    riskLevel,
    breakdown: { phone, location, website, registration, onlinePresence }
  };
}
