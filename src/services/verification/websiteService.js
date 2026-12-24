import dns from 'dns/promises';
import net from 'net';
import axios from 'axios';
import * as cheerio from 'cheerio';

const SERVICE_KEYWORDS = [
  'software', 'development', 'web', 'mobile', 'app', 'react', 'node', 'laravel',
  'python', 'ai', 'machine learning', 'qa', 'testing', 'erp', 'saas', 'ecommerce',
  'shopify', 'devops', 'cloud', 'ui/ux', 'design', 'seo', 'digital', 'it services',
  'engineering', 'consulting', 'solutions', 'technology'
];

function isPrivateOrReservedIp(ip) {
  if (!ip) return true;
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number);
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true; // link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a >= 224) return true; // multicast / reserved
    return false;
  }
  if (net.isIPv6(ip)) {
    const normalized = ip.toLowerCase();
    if (normalized === '::1' || normalized === '::') return true;
    if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true; // ULA
    if (normalized.startsWith('fe80')) return true; // link-local
    if (normalized.startsWith('::ffff:')) {
      const mapped = normalized.replace('::ffff:', '');
      if (net.isIPv4(mapped)) return isPrivateOrReservedIp(mapped);
    }
    return false;
  }
  return true;
}

function normalizeWebsiteUrl(rawUrl) {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return null;
  const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  const parsed = new URL(withProto);
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new Error('Only http and https website URLs are allowed.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Website URL must not contain credentials.');
  }
  const host = parsed.hostname.toLowerCase();
  if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
    throw new Error('Internal or localhost website URLs are not allowed.');
  }
  return parsed;
}

async function assertSafeHostname(hostname) {
  if (net.isIP(hostname)) {
    if (isPrivateOrReservedIp(hostname)) {
      throw new Error('Website resolves to a private or reserved IP address.');
    }
    return;
  }
  const records = await dns.lookup(hostname, { all: true, verbatim: true });
  if (!records || records.length === 0) {
    throw new Error('Website domain could not be resolved.');
  }
  for (const rec of records) {
    if (isPrivateOrReservedIp(rec.address)) {
      throw new Error('Website resolves to a private or reserved IP address.');
    }
  }
}

export async function verifyWebsite(company) {
  const checkedAt = new Date();
  const maxScore = 15;

  if (!company.website?.trim()) {
    return {
      status: 'needs_info',
      score: 0,
      maxScore,
      source: 'http_cheerio',
      summary: 'No company website URL provided.',
      details: { reachable: false },
      checkedAt
    };
  }

  let parsedUrl;
  try {
    parsedUrl = normalizeWebsiteUrl(company.website);
    await assertSafeHostname(parsedUrl.hostname);
  } catch (err) {
    return {
      status: 'fail',
      score: 0,
      maxScore,
      source: 'ssrf_guard',
      summary: err.message || 'Invalid or unsafe website URL.',
      details: { url: company.website, blocked: true },
      checkedAt
    };
  }

  try {
    // Perform bounded fetch with redirect validation to prevent SSRF via 3xx
    let currentUrl = parsedUrl.toString();
    let response = null;
    for (let hop = 0; hop < 4; hop++) {
      const target = normalizeWebsiteUrl(currentUrl);
      await assertSafeHostname(target.hostname);
      response = await axios.get(target.toString(), {
        timeout: 8000,
        maxRedirects: 0,
        maxContentLength: 1024 * 1024, // 1 MB limit
        validateStatus: (s) => s >= 200 && s < 400,
        headers: {
          'User-Agent': 'GSHA-VerificationBot/1.0 (+https://gsha.pk)',
          Accept: 'text/html,application/xhtml+xml'
        }
      });
      if (response.status >= 300 && response.status < 400 && response.headers.location) {
        currentUrl = new URL(response.headers.location, target).toString();
        continue;
      }
      break;
    }

    const finalUrl = currentUrl;
    const isHttps = finalUrl.startsWith('https://');
    const html = typeof response.data === 'string' ? response.data : '';
    const $ = cheerio.load(html);
    $('script, style, noscript').remove();
    const pageTitle = ($('title').text() || '').trim();
    const text = ($('body').text() || '').replace(/\s+/g, ' ').toLowerCase();

    const companyTokens = String(company.name || '')
      .toLowerCase()
      .split(/\s+/)
      .filter((t) => t.length >= 3);
    const nameMatched = companyTokens.length > 0 && companyTokens.some((tok) => text.includes(tok) || pageTitle.toLowerCase().includes(tok));
    const hasContact = /contact|email|phone|whatsapp|\+92|mailto:|tel:/i.test(html);
    const hasGujranwala = text.includes('gujranwala');
    const matchedKeywords = SERVICE_KEYWORDS.filter((kw) => text.includes(kw)).slice(0, 6);
    const hasServices = matchedKeywords.length >= 2;

    // 15 points breakdown: reachable (4), https (3), name (3), contact (2), gujranwala (1), services (2)
    let score = 4;
    if (isHttps) score += 3;
    if (nameMatched) score += 3;
    if (hasContact) score += 2;
    if (hasGujranwala) score += 1;
    if (hasServices) score += 2;

    // Check email domain match
    let domainMatch = false;
    if (company.email && company.email.includes('@')) {
      const emailDomain = company.email.split('@')[1].toLowerCase();
      const siteHost = new URL(finalUrl).hostname.replace(/^www\./, '').toLowerCase();
      domainMatch = emailDomain === siteHost || siteHost.endsWith(`.${emailDomain}`);
    }

    let status = 'partial';
    if (score >= 12) status = 'pass';
    else if (score <= 4) status = 'needs_info';

    return {
      status,
      score,
      maxScore,
      source: 'http_cheerio',
      summary: `Website reachable (${response.status})${isHttps ? ' over HTTPS' : ' without HTTPS'}. Name match: ${nameMatched ? 'yes' : 'no'}, Gujranwala mentioned: ${hasGujranwala ? 'yes' : 'no'}.`,
      details: {
        finalUrl,
        httpStatus: response.status,
        pageTitle: pageTitle.slice(0, 120),
        isHttps,
        nameMatched,
        hasContact,
        hasGujranwala,
        domainMatch,
        matchedKeywords
      },
      checkedAt
    };
  } catch (err) {
    return {
      status: 'unavailable',
      score: 0,
      maxScore,
      source: 'http_cheerio',
      summary: `Could not verify website: ${err.code || err.message || 'unreachable'}.`,
      details: { url: parsedUrl.toString(), error: err.code || err.message },
      checkedAt
    };
  }
}
