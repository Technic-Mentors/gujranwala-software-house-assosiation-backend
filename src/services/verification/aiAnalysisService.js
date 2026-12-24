import axios from 'axios';

function buildRuleBasedAnalysis(company, modules, scoreResult) {
  const discrepancies = [];
  const missingDetails = [];

  if (!company.phone?.trim()) missingDetails.push('Business phone number (+92) is missing.');
  else if (!modules.phone?.details?.otpVerified) missingDetails.push('Phone OTP verification has not been completed yet.');

  if (!company.locations?.[0]?.area && !company.locations?.[0]?.address) {
    missingDetails.push('Office area and city are missing.');
  }
  if (modules.location?.details?.inGujranwala === false) {
    discrepancies.push('Geocoded location does not clearly confirm Gujranwala city.');
  }

  if (!company.website?.trim()) {
    missingDetails.push('Company website URL is missing.');
  } else {
    if (modules.website?.details?.nameMatched === false) {
      discrepancies.push('Website content does not clearly mention the submitted company name.');
    }
    if (modules.website?.details?.isHttps === false) {
      discrepancies.push('Website is not served over HTTPS.');
    }
    if (modules.website?.details?.domainMatch === false && company.email) {
      discrepancies.push('Business email domain does not match the company website domain.');
    }
  }

  if (modules.registration?.details?.duplicateDetected) {
    discrepancies.push('Submitted registration/NTN number matches another company in the database.');
  }
  // Note: Business registration documents are a post-listing step, not required for listing verification.
  if (!modules.onlinePresence?.details?.linkedinValid) {
    missingDetails.push('Valid LinkedIn company profile URL is missing.');
  }

  let recommendation = 'Request additional supporting evidence before final approval.';
  if (discrepancies.length > 0 && modules.registration?.details?.duplicateDetected) {
    recommendation = 'Hold for strict manual investigation due to duplicate registration number.';
  } else if (scoreResult.score >= 85 && discrepancies.length === 0) {
    recommendation = 'Strong evidence collected. Ready for final human admin approval.';
  } else if (scoreResult.score >= 60) {
    recommendation = 'Manual admin review recommended to verify remaining items.';
  }

  const summary = `Automated evidence score is ${scoreResult.score}/100 (${scoreResult.scoreBand.replace('_', ' ')}). Found ${discrepancies.length} potential discrepanc${discrepancies.length === 1 ? 'y' : 'ies'} and ${missingDetails.length} missing item${missingDetails.length === 1 ? '' : 's'}. AI/automated scoring is advisory only; final approval requires an admin decision.`;

  return {
    provider: 'rule_based_free',
    summary,
    riskAssessment: scoreResult.riskLevel,
    recommendation,
    discrepancies,
    missingDetails,
    analyzedAt: new Date()
  };
}

/**
 * AI Verification Analysis (advisory only — never approves or rejects).
 * Priority: OpenAI (OPENAI_API_KEY) -> Google Gemini free tier (GEMINI_API_KEY) -> Rule-based ($0).
 */
export async function runAiAnalysis(company, modules, scoreResult) {
  const evidenceSnapshot = {
    submittedCompany: {
      name: company.name,
      city: company.locations?.[0]?.city || '',
      area: company.locations?.[0]?.area || '',
      address: company.locations?.[0]?.address || '',
      email: company.email,
      phone: company.phone,
      website: company.website,
      linkedin: company.socialLinks?.linkedin || '',
      services: (company.services || []).map((s) => s.name)
    },
    moduleResults: modules,
    score: scoreResult
  };

  const systemPrompt =
    'You are an advisory business verification analyst for the Gujranwala Software House Association (GSHA). ' +
    'Compare submitted company details ONLY against the collected evidence JSON. Never invent verification results or approve/reject the company. ' +
    'Return strict JSON with keys: summary (string), riskAssessment ("low"|"medium"|"high"), recommendation (string), discrepancies (string[]), missingDetails (string[]).';

  // 1. OpenAI API (if key configured)
  if (process.env.OPENAI_API_KEY) {
    try {
      const res = await axios.post(
        'https://api.openai.com/v1/chat/completions',
        {
          model: process.env.OPENAI_MODEL || 'gpt-4o-mini',
          temperature: 0.1,
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: JSON.stringify(evidenceSnapshot) }
          ]
        },
        {
          timeout: 15000,
          headers: {
            Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
            'Content-Type': 'application/json'
          }
        }
      );
      const parsed = JSON.parse(res.data?.choices?.[0]?.message?.content || '{}');
      return {
        provider: 'openai',
        summary: String(parsed.summary || ''),
        riskAssessment: ['low', 'medium', 'high'].includes(parsed.riskAssessment) ? parsed.riskAssessment : scoreResult.riskLevel,
        recommendation: String(parsed.recommendation || 'Manual admin review recommended.'),
        discrepancies: Array.isArray(parsed.discrepancies) ? parsed.discrepancies.map(String) : [],
        missingDetails: Array.isArray(parsed.missingDetails) ? parsed.missingDetails.map(String) : [],
        analyzedAt: new Date()
      };
    } catch (err) {
      console.error('[AI-VERIFY] OpenAI failed, falling back to free analyzer:', err.message);
    }
  }

  // 2. Google Gemini API free tier (if key configured)
  if (process.env.GEMINI_API_KEY) {
    try {
      const model = process.env.GEMINI_MODEL || 'gemini-2.0-flash';
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${process.env.GEMINI_API_KEY}`;
      const res = await axios.post(
        url,
        {
          contents: [{ parts: [{ text: `${systemPrompt}\n\nEvidence JSON:\n${JSON.stringify(evidenceSnapshot)}` }] }],
          generationConfig: { temperature: 0.1, responseMimeType: 'application/json' }
        },
        { timeout: 15000 }
      );
      const rawText = res.data?.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
      const parsed = JSON.parse(rawText);
      return {
        provider: 'gemini_free',
        summary: String(parsed.summary || ''),
        riskAssessment: ['low', 'medium', 'high'].includes(parsed.riskAssessment) ? parsed.riskAssessment : scoreResult.riskLevel,
        recommendation: String(parsed.recommendation || 'Manual admin review recommended.'),
        discrepancies: Array.isArray(parsed.discrepancies) ? parsed.discrepancies.map(String) : [],
        missingDetails: Array.isArray(parsed.missingDetails) ? parsed.missingDetails.map(String) : [],
        analyzedAt: new Date()
      };
    } catch (err) {
      console.error('[AI-VERIFY] Gemini failed, falling back to free analyzer:', err.message);
    }
  }

  // 3. Zero-cost deterministic discrepancy analyzer
  return buildRuleBasedAnalysis(company, modules, scoreResult);
}
