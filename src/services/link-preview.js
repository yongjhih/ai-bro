import net from 'node:net';
import { getGithubPrDetail } from './integrations.js';

const CACHE_TTL_MS = 10 * 60 * 1000;
const previewCache = new Map();

function isBlockedHost(hostname) {
  const h = String(hostname || '').toLowerCase();
  if (!h || h === 'localhost' || h === '::1' || h.endsWith('.local') || h.endsWith('.internal')) {
    return true;
  }
  if (net.isIP(h)) {
    if (
      h.startsWith('127.') ||
      h.startsWith('10.') ||
      h.startsWith('192.168.') ||
      h.startsWith('169.254.') ||
      h === '0.0.0.0' ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(h) ||
      h.startsWith('fc') ||
      h.startsWith('fd') ||
      h.startsWith('fe80')
    ) {
      return true;
    }
  }
  return false;
}

function decodeHtmlEntities(str) {
  return String(str || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/g, "'")
    .trim();
}

function extractMeta(html, key) {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const r1 = new RegExp(`<meta[^>]+(?:property|name)=["']${escaped}["'][^>]+content=["']([^"']+)["']`, 'i');
  const r2 = new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${escaped}["']`, 'i');
  const m = html.match(r1) || html.match(r2);
  return m ? decodeHtmlEntities(m[1]) : null;
}

function extractTitle(html) {
  const m = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return m ? decodeHtmlEntities(m[1].replace(/\s+/g, ' ')) : null;
}

/**
 * Fetches lightweight hover preview metadata for a public http(s) URL.
 * Special-cases GitHub Pull Request URLs via optional `gh` CLI for rich PR cards.
 */
export async function fetchLinkPreview(rawUrl, { fetchFn = fetch, prFetcher = getGithubPrDetail } = {}) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw Object.assign(new Error('Invalid URL'), { statusCode: 400 });
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw Object.assign(new Error('Only http/https URLs are previewable'), { statusCode: 400 });
  }

  const normalizedUrl = parsed.toString();
  const cached = previewCache.get(normalizedUrl);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  // Special-case GitHub PR links for instant rich PR preview
  const ghPrMatch = normalizedUrl.match(/^https?:\/\/github\.com\/([^/]+\/[^/]+)\/pull\/(\d+)/i);
  if (ghPrMatch) {
    const pr = await prFetcher({ repo: ghPrMatch[1], number: Number(ghPrMatch[2]) });
    if (pr.available && pr.pr) {
      const data = {
        kind: 'github_pr',
        url: normalizedUrl,
        domain: 'github.com',
        title: `#${pr.pr.number} ${pr.pr.title}`,
        description: `${pr.pr.headRefName} → ${pr.pr.baseRefName}`,
        pr: pr.pr,
      };
      previewCache.set(normalizedUrl, { data, expiresAt: Date.now() + CACHE_TTL_MS });
      return data;
    }
  }

  if (isBlockedHost(parsed.hostname)) {
    return {
      kind: 'link',
      url: normalizedUrl,
      domain: parsed.host,
      title: parsed.host + parsed.pathname,
      description: 'Local or private network URL (preview skipped for safety).',
      image: null,
    };
  }

  try {
    const res = await fetchFn(normalizedUrl, {
      redirect: 'follow',
      headers: {
        'User-Agent': 'ai-chat-link-preview/0.1',
        Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.1',
      },
      signal: AbortSignal.timeout(3500),
    });

    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('text/html') && !contentType.includes('application/xhtml')) {
      const data = {
        kind: 'link',
        url: normalizedUrl,
        domain: parsed.host,
        title: parsed.pathname.split('/').pop() || parsed.host,
        description: contentType || `HTTP ${res.status}`,
        image: null,
      };
      previewCache.set(normalizedUrl, { data, expiresAt: Date.now() + CACHE_TTL_MS });
      return data;
    }

    // Read up to 64 KB of HTML head to stay fast and memory-safe
    const reader = res.body?.getReader?.();
    let html = '';
    if (reader) {
      const decoder = new TextDecoder('utf-8');
      let bytes = 0;
      while (bytes < 64 * 1024) {
        const { done, value } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        html += decoder.decode(value, { stream: true });
        if (html.includes('</head>')) break;
      }
      reader.cancel().catch(() => {});
    } else {
      html = (await res.text()).slice(0, 64 * 1024);
    }

    const title =
      extractMeta(html, 'og:title') ||
      extractMeta(html, 'twitter:title') ||
      extractTitle(html) ||
      parsed.host;
    const description =
      extractMeta(html, 'og:description') ||
      extractMeta(html, 'twitter:description') ||
      extractMeta(html, 'description') ||
      '';
    const rawImg = extractMeta(html, 'og:image') || extractMeta(html, 'twitter:image') || null;
    let image = null;
    if (rawImg) {
      try {
        image = new URL(rawImg, normalizedUrl).toString();
      } catch {
        image = null;
      }
    }
    const siteName = extractMeta(html, 'og:site_name') || parsed.host;

    const data = {
      kind: 'link',
      url: normalizedUrl,
      domain: parsed.host,
      siteName,
      title: title.slice(0, 140),
      description: description.slice(0, 220),
      image,
    };
    previewCache.set(normalizedUrl, { data, expiresAt: Date.now() + CACHE_TTL_MS });
    if (previewCache.size > 200) {
      const firstKey = previewCache.keys().next().value;
      previewCache.delete(firstKey);
    }
    return data;
  } catch (err) {
    return {
      kind: 'link',
      url: normalizedUrl,
      domain: parsed.host,
      title: parsed.host,
      description: err.message || 'Preview unavailable',
      image: null,
    };
  }
}
