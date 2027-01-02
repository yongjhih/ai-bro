import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const CACHE_TTL_MS = 15_000;
const MAX_SKILL_BYTES = 16_384;
const cache = new Map();

/**
 * Lightweight, zero-dependency parser for SKILL.md / command .md YAML frontmatter.
 * Strictly read-only — never writes to any skills or transcript directory.
 */
export function parseSkillMarkdown(raw, fallbackName) {
  const text = String(raw || '').replace(/\r\n/g, '\n');
  let name = fallbackName;
  let description = '';
  let body = text;

  const fmMatch = text.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (fmMatch) {
    const fm = fmMatch[1];
    body = fmMatch[2] || '';
    const lines = fm.split('\n');
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      const nameMatch = line.match(/^name\s*:\s*(.+)$/);
      if (nameMatch) {
        const cleaned = nameMatch[1].trim().replace(/^['"]|['"]$/g, '');
        if (cleaned) name = cleaned;
        continue;
      }
      const descMatch = line.match(/^description\s*:\s*(.*)$/);
      if (descMatch) {
        const val = descMatch[1].trim();
        if (val === '|' || val === '>' || val === '|-' || val === '>-') {
          const block = [];
          for (let j = i + 1; j < lines.length; j += 1) {
            if (/^\s+/.test(lines[j])) {
              block.push(lines[j].trim());
              i = j;
            } else if (lines[j].trim() === '') {
              i = j;
            } else {
              break;
            }
          }
          description = block.join(' ').trim();
        } else {
          description = val.replace(/^['"]|['"]$/g, '').trim();
        }
      }
    }
  }

  if (!description) {
    const firstLine = body
      .split('\n')
      .map((l) => l.trim())
      .find((l) => l && !l.startsWith('#') && !l.startsWith('```') && !l.startsWith('---'));
    if (firstLine) {
      description = firstLine.replace(/^[-*]\s+/, '').trim();
    }
  }

  // Keep description concise for autocomplete popover rows
  if (description.length > 180) {
    description = `${description.slice(0, 177).trimEnd()}…`;
  }

  return {
    name: String(name || fallbackName || '')
      .trim()
      .replace(/^\//, ''),
    description,
  };
}

function safeReadHead(filePath) {
  try {
    const fd = fs.openSync(filePath, 'r');
    try {
      const buf = Buffer.alloc(MAX_SKILL_BYTES);
      const bytesRead = fs.readSync(fd, buf, 0, MAX_SKILL_BYTES, 0);
      return buf.toString('utf8', 0, bytesRead);
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return null;
  }
}

function safeReaddir(dirPath) {
  try {
    return fs.readdirSync(dirPath, { withFileTypes: true });
  } catch {
    return [];
  }
}

function scanSkillsFolder(rootDir, { scope, source, out }) {
  for (const entry of safeReaddir(rootDir)) {
    if (entry.name.startsWith('.')) continue;
    const entryPath = path.join(rootDir, entry.name);
    if (entry.isDirectory() || entry.isSymbolicLink()) {
      const skillFile = path.join(entryPath, 'SKILL.md');
      const raw = safeReadHead(skillFile);
      if (raw !== null) {
        const parsed = parseSkillMarkdown(raw, entry.name);
        if (parsed.name) {
          out.push({
            name: parsed.name,
            description: parsed.description,
            scope,
            source,
          });
        }
      }
    }
  }
}

function scanCommandsFolder(rootDir, { scope, source, out }) {
  for (const entry of safeReaddir(rootDir)) {
    if (entry.name.startsWith('.') || !entry.name.endsWith('.md')) continue;
    const filePath = path.join(rootDir, entry.name);
    const raw = safeReadHead(filePath);
    if (raw !== null) {
      const fallback = entry.name.replace(/\.md$/i, '');
      const parsed = parseSkillMarkdown(raw, fallback);
      if (parsed.name) {
        out.push({
          name: parsed.name,
          description: parsed.description,
          scope,
          source,
        });
      }
    }
  }
}

function scanGeminiPluginsFolder(pluginsRoot, { scope, source, out }) {
  for (const plugin of safeReaddir(pluginsRoot)) {
    if (plugin.name.startsWith('.')) continue;
    const skillsDir = path.join(pluginsRoot, plugin.name, 'skills');
    // Case 1: plugin has skills/SKILL.md directly
    const directSkill = path.join(skillsDir, 'SKILL.md');
    const directRaw = safeReadHead(directSkill);
    if (directRaw !== null) {
      const parsed = parseSkillMarkdown(directRaw, plugin.name);
      if (parsed.name) {
        out.push({
          name: parsed.name,
          description: parsed.description,
          scope,
          source,
        });
      }
    }
    // Case 2: plugin has skills/<skill-name>/SKILL.md
    scanSkillsFolder(skillsDir, { scope, source, out });
  }
}

/**
 * Discovers installed skills and custom slash commands strictly read-only.
 */
export function discoverLocalSkills({
  projectPath = null,
  claudeDir = null,
  homeDir = os.homedir(),
  useCache = true,
} = {}) {
  const resolvedClaudeDir = claudeDir || path.join(homeDir, '.claude');
  const cacheKey = `${projectPath || ''}::${resolvedClaudeDir}::${homeDir}`;
  const now = Date.now();
  if (useCache) {
    const cached = cache.get(cacheKey);
    if (cached && now - cached.at < CACHE_TTL_MS) {
      return cached.skills;
    }
  }

  const discovered = [];

  // 1. Project-scoped skills & commands (highest priority)
  if (projectPath && typeof projectPath === 'string') {
    scanSkillsFolder(path.join(projectPath, '.claude', 'skills'), {
      scope: 'project',
      source: 'claude',
      out: discovered,
    });
    scanCommandsFolder(path.join(projectPath, '.claude', 'commands'), {
      scope: 'project',
      source: 'claude',
      out: discovered,
    });
    scanSkillsFolder(path.join(projectPath, '.agents', 'skills'), {
      scope: 'project',
      source: 'agents',
      out: discovered,
    });
    scanSkillsFolder(path.join(projectPath, 'skills'), {
      scope: 'project',
      source: 'project',
      out: discovered,
    });
  }

  // 2. User-scoped Claude Code, Antigravity / Gemini, and Agents skills (strictly read-only)
  scanSkillsFolder(path.join(resolvedClaudeDir, 'skills'), {
    scope: 'user',
    source: 'claude',
    out: discovered,
  });
  scanCommandsFolder(path.join(resolvedClaudeDir, 'commands'), {
    scope: 'user',
    source: 'claude',
    out: discovered,
  });
  scanSkillsFolder(path.join(homeDir, '.gemini', 'skills'), {
    scope: 'user',
    source: 'agy',
    out: discovered,
  });
  scanSkillsFolder(path.join(homeDir, '.gemini', 'antigravity-cli', 'builtin', 'skills'), {
    scope: 'builtin',
    source: 'agy',
    out: discovered,
  });
  scanGeminiPluginsFolder(path.join(homeDir, '.gemini', 'config', 'plugins'), {
    scope: 'plugin',
    source: 'agy',
    out: discovered,
  });
  scanSkillsFolder(path.join(homeDir, '.agents', 'skills'), {
    scope: 'user',
    source: 'agents',
    out: discovered,
  });

  // Deduplicate by lowercase skill name (project overrides user/builtin)
  const seen = new Set();
  const unique = [];
  for (const item of discovered) {
    const key = item.name.toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    unique.push(item);
  }

  // Sort project skills first, then alphabetical
  const scopeRank = { project: 0, user: 1, builtin: 2, plugin: 3 };
  unique.sort((a, b) => {
    const ra = scopeRank[a.scope] ?? 9;
    const rb = scopeRank[b.scope] ?? 9;
    if (ra !== rb) return ra - rb;
    return a.name.localeCompare(b.name);
  });

  if (useCache) {
    cache.set(cacheKey, { at: now, skills: unique });
  }
  return unique;
}
