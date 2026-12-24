import axios from 'axios';

function parseLinkedInCompanySlug(rawUrl) {
  const value = String(rawUrl || '').trim();
  if (!value) return null;
  try {
    const parsed = new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`);
    const host = parsed.hostname.toLowerCase();
    if (host !== 'linkedin.com' && !host.endsWith('.linkedin.com')) return null;
    const match = parsed.pathname.match(/^\/(company|school)\/([a-zA-Z0-9._-]+)/i);
    if (match) return { valid: true, type: match[1].toLowerCase(), slug: match[2] };
    // Accept /in/ only as a lower-confidence fallback when no company page is provided
    const personal = parsed.pathname.match(/^\/in\/([a-zA-Z0-9._-]+)/i);
    if (personal) return { valid: true, type: 'in', slug: personal[1] };
    return null;
  } catch {
    return null;
  }
}

export function isLinkedInApiConfigured() {
  return Boolean(process.env.LINKEDIN_ACCESS_TOKEN);
}

/**
 * Verifies a LinkedIn company page via the official LinkedIn REST API when
 * LINKEDIN_ACCESS_TOKEN is configured (obtained via LinkedIn OAuth/SDK).
 */
async function verifyViaLinkedInApi(slug) {
  const res = await axios.get('https://api.linkedin.com/v2/organizations', {
    timeout: 8000,
    params: { q: 'vanityName', vanityName: slug },
    headers: {
      Authorization: `Bearer ${process.env.LINKEDIN_ACCESS_TOKEN}`,
      'X-Restli-Protocol-Version': '2.0.0'
    }
  });
  const org = Array.isArray(res.data?.elements) ? res.data.elements[0] : null;
  if (!org) return null;
  return {
    id: org.id || '',
    name: org.localizedName || org.name?.localized?.en_US || slug,
    vanityName: org.vanityName || slug,
    website: org.localizedWebsite || ''
  };
}

/**
 * Online Presence Verification (15 pts) — LinkedIn ONLY.
 * - Uses the official LinkedIn API/SDK when LINKEDIN_ACCESS_TOKEN is configured.
 * - Otherwise validates the submitted LinkedIn company URL format honestly
 *   (clearly marked as URL-validated until LinkedIn API credentials are added).
 */
export async function verifyOnlinePresence(company) {
  const checkedAt = new Date();
  const maxScore = 15;

  const linkedinUrl = String(company.socialLinks?.linkedin || '').trim();
  const parsed = parseLinkedInCompanySlug(linkedinUrl);

  if (!linkedinUrl) {
    return {
      status: 'needs_info',
      score: 0,
      maxScore,
      source: 'linkedin',
      summary: 'LinkedIn company profile URL is missing.',
      details: {
        linkedinUrl: '',
        linkedinValid: false,
        linkedinApiVerified: false,
        linkedinApiConfigured: isLinkedInApiConfigured()
      },
      checkedAt
    };
  }

  if (!parsed) {
    return {
      status: 'fail',
      score: 0,
      maxScore,
      source: 'linkedin',
      summary: 'Provided URL is not a valid LinkedIn company profile link.',
      details: {
        linkedinUrl,
        linkedinValid: false,
        linkedinApiVerified: false,
        linkedinApiConfigured: isLinkedInApiConfigured()
      },
      checkedAt
    };
  }

  // Option 1: Official LinkedIn API / SDK verification
  if (isLinkedInApiConfigured() && parsed.type === 'company') {
    try {
      const org = await verifyViaLinkedInApi(parsed.slug);
      if (org) {
        return {
          status: 'pass',
          score: maxScore,
          maxScore,
          source: 'linkedin_api',
          summary: `Verified via LinkedIn API (${org.name}).`,
          details: {
            linkedinUrl,
            linkedinValid: true,
            linkedinType: parsed.type,
            linkedinSlug: parsed.slug,
            linkedinApiVerified: true,
            linkedinApiConfigured: true,
            organizationName: org.name,
            organizationId: String(org.id || '')
          },
          checkedAt
        };
      }
      return {
        status: 'fail',
        score: 0,
        maxScore,
        source: 'linkedin_api',
        summary: 'LinkedIn company page could not be found via LinkedIn API.',
        details: {
          linkedinUrl,
          linkedinValid: true,
          linkedinType: parsed.type,
          linkedinSlug: parsed.slug,
          linkedinApiVerified: false,
          linkedinApiConfigured: true
        },
        checkedAt
      };
    } catch (err) {
      return {
        status: 'unavailable',
        score: 0,
        maxScore,
        source: 'linkedin_api',
        summary: `LinkedIn API error: ${err.message}`,
        details: {
          linkedinUrl,
          linkedinValid: true,
          linkedinSlug: parsed.slug,
          linkedinApiVerified: false,
          linkedinApiConfigured: true
        },
        checkedAt
      };
    }
  }

  // Option 2: No LinkedIn API token configured — validate URL format honestly
  const isCompanyPage = parsed.type === 'company' || parsed.type === 'school';
  return {
    status: isCompanyPage ? 'pass' : 'partial',
    score: isCompanyPage ? maxScore : 10,
    maxScore,
    source: 'linkedin_url_validator',
    summary: isCompanyPage
      ? 'Valid LinkedIn company profile URL provided (configure LINKEDIN_ACCESS_TOKEN for API verification).'
      : 'Personal LinkedIn URL provided — a company page (/company/...) is recommended.',
    details: {
      linkedinUrl,
      linkedinValid: true,
      linkedinType: parsed.type,
      linkedinSlug: parsed.slug,
      linkedinApiVerified: false,
      linkedinApiConfigured: false
    },
    checkedAt
  };
}
