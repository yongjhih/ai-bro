import YAML from 'yaml';

export type RejsonCodec =
  | 'root-json'
  | 'root-yaml'
  | 'root-csv'
  | 'root-tsv'
  | 'jwt'
  | 'escaped-json'
  | 'url'
  | 'base64'
  | 'base64url'
  | 'raw';

export interface RejsonNode {
  codec: RejsonCodec;
  raw?: string;
  value: unknown;
  children?: Record<string, RejsonNode> | RejsonNode[];
}

export interface RejsonParseResult {
  root: RejsonNode;
  rootFormat: RejsonCodec;
  nestedWrappers: number;
}

const MAX_DEPTH = 8;

function decodeBase64ToUtf8(input: string, urlSafe: boolean): string | null {
  try {
    let normalized = input.trim();
    if (urlSafe) {
      normalized = normalized.replace(/-/g, '+').replace(/_/g, '/');
    }
    const pad = (4 - (normalized.length % 4)) % 4;
    normalized += '='.repeat(pad);
    const bin = atob(normalized);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    // Reject binary garbage (allow printable ASCII, whitespace, and non-control UTF-8)
    let bad = 0;
    for (let i = 0; i < text.length; i += 1) {
      const c = text.charCodeAt(i);
      if (c < 9 || (c > 13 && c < 32) || c === 0xfffd) bad += 1;
    }
    if (bad > 0 || text.trim().length === 0) return null;
    return text;
  } catch {
    return null;
  }
}

function tryDecodeJwt(str: string): { header: Record<string, unknown>; payload: Record<string, unknown>; signature: string } | null {
  const parts = str.trim().split('.');
  if (parts.length !== 3) return null;
  if (!/^[A-Za-z0-9_-]{8,}$/.test(parts[0]) || !/^[A-Za-z0-9_-]{8,}$/.test(parts[1])) return null;
  const hText = decodeBase64ToUtf8(parts[0], true);
  const pText = decodeBase64ToUtf8(parts[1], true);
  if (!hText || !pText) return null;
  try {
    const header = JSON.parse(hText);
    const payload = JSON.parse(pText);
    if (!header || typeof header !== 'object' || Array.isArray(header)) return null;
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
    return { header, payload, signature: parts[2] };
  } catch {
    return null;
  }
}

function tryDecodeEscapedJson(str: string): unknown | undefined {
  const t = str.trim();
  if (!(t.startsWith('{') && t.endsWith('}')) && !(t.startsWith('[') && t.endsWith(']'))) {
    return undefined;
  }
  try {
    const parsed = JSON.parse(t);
    if (parsed !== null && typeof parsed === 'object') return parsed;
  } catch {
    // ignore
  }
  return undefined;
}

function tryDecodeUrl(str: string): Record<string, unknown> | null {
  const t = str.trim();
  if (!/^https?:\/\/\S+$/i.test(t)) return null;
  try {
    const u = new URL(t);
    const params: Record<string, string | string[]> = {};
    let hasInteresting = false;
    for (const [k, v] of u.searchParams.entries()) {
      hasInteresting = true;
      if (k in params) {
        const prev = params[k];
        params[k] = Array.isArray(prev) ? [...prev, v] : [prev, v];
      } else {
        params[k] = v;
      }
    }
    if (!hasInteresting && !u.hash) return null;
    return {
      origin: u.origin,
      pathname: u.pathname,
      ...(hasInteresting ? { params } : {}),
      ...(u.hash ? { hash: u.hash } : {}),
    };
  } catch {
    return null;
  }
}

function tryDecodeBase64(str: string): { codec: 'base64' | 'base64url'; text: string } | null {
  const t = str.trim();
  if (t.length < 16 || /\s/.test(t)) return null;
  const isStd = /^[A-Za-z0-9+/]+={0,2}$/.test(t) && t.length % 4 === 0;
  const isUrl = /^[A-Za-z0-9_-]+={0,2}$/.test(t) && /[-_]/.test(t);
  if (!isStd && !isUrl) return null;
  const decoded = decodeBase64ToUtf8(t, isUrl);
  if (!decoded) return null;
  // Require meaningful structure or clear multi-word/JSON/JWT/URL content to reduce false positives on random hashes
  const looksStructured =
    tryDecodeJwt(decoded) !== null ||
    tryDecodeEscapedJson(decoded) !== undefined ||
    /^https?:\/\//i.test(decoded.trim()) ||
    /^[ -~\t\r\n]+$/.test(decoded);
  if (!looksStructured) return null;
  return { codec: isUrl ? 'base64url' : 'base64', text: decoded };
}

function buildNode(value: unknown, depth: number, counter: { count: number }): RejsonNode {
  if (depth >= MAX_DEPTH) {
    return { codec: 'raw', value };
  }

  if (typeof value === 'string') {
    // Priority 1: JWT
    const jwt = tryDecodeJwt(value);
    if (jwt) {
      counter.count += 1;
      return {
        codec: 'jwt',
        raw: value,
        value: jwt,
        children: {
          header: buildNode(jwt.header, depth + 1, counter),
          payload: buildNode(jwt.payload, depth + 1, counter),
          signature: { codec: 'raw', value: jwt.signature },
        },
      };
    }

    // Priority 2: Escaped JSON
    const escaped = tryDecodeEscapedJson(value);
    if (escaped !== undefined) {
      counter.count += 1;
      const inner = buildNode(escaped, depth + 1, counter);
      return {
        codec: 'escaped-json',
        raw: value,
        value: escaped,
        children: inner.children,
      };
    }

    // Priority 3: URL with query params / hash
    const urlObj = tryDecodeUrl(value);
    if (urlObj) {
      counter.count += 1;
      const inner = buildNode(urlObj, depth + 1, counter);
      return {
        codec: 'url',
        raw: value,
        value: urlObj,
        children: inner.children,
      };
    }

    // Priority 4: Base64 / Base64URL
    const b64 = tryDecodeBase64(value);
    if (b64) {
      counter.count += 1;
      const inner = buildNode(b64.text, depth + 1, counter);
      return {
        codec: b64.codec,
        raw: value,
        value: inner.value,
        children: inner.children,
      };
    }

    return { codec: 'raw', value };
  }

  if (Array.isArray(value)) {
    return {
      codec: 'raw',
      value,
      children: value.map((item) => buildNode(item, depth + 1, counter)),
    };
  }

  if (value !== null && typeof value === 'object') {
    const entries: Record<string, RejsonNode> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      entries[k] = buildNode(v, depth + 1, counter);
    }
    return {
      codec: 'raw',
      value,
      children: entries,
    };
  }

  return { codec: 'raw', value };
}

export function parseCsvOrTsv(input: string, delimiter: ',' | '\t'): string[][] | null {
  const lines = input
    .trim()
    .split(/\r?\n/)
    .filter((l) => l.trim().length > 0);
  if (lines.length < 2) return null;

  const parseLine = (line: string): string[] => {
    const cells: string[] = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          cur += '"';
          i += 1;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === delimiter && !inQuotes) {
        cells.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    cells.push(cur.trim());
    return cells;
  };

  const rows = lines.map(parseLine);
  const cols = rows[0].length;
  if (cols < 2) return null;
  if (!rows.every((r) => r.length === cols)) return null;
  return rows;
}

/**
 * Attempts to decode structured text (JSON, YAML, CSV, TSV, or standalone JWT / URL / Base64)
 * recursively into a Rejson AST. Returns null for ordinary prose/code.
 */
export function tryParseRejson(input: string, langHint = ''): RejsonParseResult | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  const lang = langHint.toLowerCase();
  const counter = { count: 0 };

  // 1. Standalone JWT / URL / Base64
  if (tryDecodeJwt(trimmed)) {
    const root = buildNode(trimmed, 0, counter);
    return { root, rootFormat: 'jwt', nestedWrappers: counter.count };
  }

  // 2. JSON root
  if (
    lang === 'json' ||
    lang === 'jsonc' ||
    (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
    (trimmed.startsWith('[') && trimmed.endsWith(']'))
  ) {
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed !== null && typeof parsed === 'object') {
        const inner = buildNode(parsed, 0, counter);
        return {
          root: { ...inner, codec: 'root-json', raw: trimmed },
          rootFormat: 'root-json',
          nestedWrappers: counter.count,
        };
      }
    } catch {
      // fall through
    }
  }

  // 3. CSV / TSV root
  if (lang === 'csv' || lang === 'tsv') {
    const rows = parseCsvOrTsv(trimmed, lang === 'tsv' ? '\t' : ',');
    if (rows) {
      const [headers, ...body] = rows;
      const objects = body.map((row) =>
        Object.fromEntries(headers.map((h, i) => [h || `col_${i}`, row[i] ?? ''])),
      );
      const inner = buildNode(objects, 0, counter);
      return {
        root: { ...inner, codec: lang === 'tsv' ? 'root-tsv' : 'root-csv', raw: trimmed },
        rootFormat: lang === 'tsv' ? 'root-tsv' : 'root-csv',
        nestedWrappers: counter.count,
      };
    }
  }

  // 4. YAML root (when language explicitly yaml/yml)
  if (lang === 'yaml' || lang === 'yml') {
    try {
      const parsed = YAML.parse(trimmed);
      if (parsed !== null && typeof parsed === 'object') {
        const inner = buildNode(parsed, 0, counter);
        return {
          root: { ...inner, codec: 'root-yaml', raw: trimmed },
          rootFormat: 'root-yaml',
          nestedWrappers: counter.count,
        };
      }
    } catch {
      // ignore
    }
  }

  // 5. Standalone Base64/Base64URL or URL with query params
  if (lang === 'base64' || lang === 'jwt' || lang === 'url') {
    const root = buildNode(trimmed, 0, counter);
    if (root.codec !== 'raw') {
      return { root, rootFormat: root.codec, nestedWrappers: counter.count };
    }
  }

  return null;
}

export function extractDecodedValue(node: RejsonNode): unknown {
  if (Array.isArray(node.children)) {
    return node.children.map(extractDecodedValue);
  }
  if (node.children && typeof node.children === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, child] of Object.entries(node.children)) {
      out[k] = extractDecodedValue(child);
    }
    return out;
  }
  return node.value;
}
