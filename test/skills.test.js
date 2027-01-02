import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { discoverLocalSkills, parseSkillMarkdown } from '../src/services/skills.js';

test('parseSkillMarkdown extracts frontmatter name, folded description, and falls back cleanly', () => {
  const parsed = parseSkillMarkdown(
    '---\nname: code-review\ndescription: |\n  Review changes along Standards and Spec axes.\n---\n# Body\n',
    'fallback',
  );
  assert.equal(parsed.name, 'code-review');
  assert.equal(parsed.description, 'Review changes along Standards and Spec axes.');

  const noFm = parseSkillMarkdown('# Deploy Helper\nAutomate safe canary rollouts.\n', 'deploy');
  assert.equal(noFm.name, 'deploy');
  assert.equal(noFm.description, 'Automate safe canary rollouts.');
});

test('discoverLocalSkills scans project and user skill directories read-only and deduplicates by priority', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-chat-skills-'));
  try {
    const projectDir = path.join(root, 'proj');
    const claudeDir = path.join(root, 'claude');
    const homeDir = path.join(root, 'home');

    // Project skill overrides user skill with the same name
    fs.mkdirSync(path.join(projectDir, '.claude', 'skills', 'tdd'), { recursive: true });
    fs.writeFileSync(
      path.join(projectDir, '.claude', 'skills', 'tdd', 'SKILL.md'),
      '---\nname: tdd\ndescription: Project-specific red-green-refactor workflow\n---\n',
    );
    fs.mkdirSync(path.join(projectDir, '.claude', 'commands'), { recursive: true });
    fs.writeFileSync(
      path.join(projectDir, '.claude', 'commands', 'release-check.md'),
      '---\ndescription: Run pre-release verification checklist\n---\n',
    );

    // User Claude skill (same name 'tdd' should be shadowed by project skill)
    fs.mkdirSync(path.join(claudeDir, 'skills', 'tdd'), { recursive: true });
    fs.writeFileSync(
      path.join(claudeDir, 'skills', 'tdd', 'SKILL.md'),
      '---\nname: tdd\ndescription: Global TDD skill\n---\n',
    );
    // User Gemini plugin skill
    fs.mkdirSync(path.join(homeDir, '.gemini', 'config', 'plugins', 'impeccable', 'skills', 'impeccable'), {
      recursive: true,
    });
    fs.writeFileSync(
      path.join(homeDir, '.gemini', 'config', 'plugins', 'impeccable', 'skills', 'impeccable', 'SKILL.md'),
      '---\nname: impeccable\ndescription: Polish frontend UI craft and accessibility\n---\n',
    );

    const skills = discoverLocalSkills({
      projectPath: projectDir,
      claudeDir,
      homeDir,
      useCache: false,
    });

    const tdd = skills.find((s) => s.name === 'tdd');
    assert.ok(tdd);
    assert.equal(tdd.scope, 'project');
    assert.equal(tdd.description, 'Project-specific red-green-refactor workflow');

    const releaseCheck = skills.find((s) => s.name === 'release-check');
    assert.ok(releaseCheck);
    assert.equal(releaseCheck.scope, 'project');

    const impeccable = skills.find((s) => s.name === 'impeccable');
    assert.ok(impeccable);
    assert.equal(impeccable.scope, 'plugin');
    assert.equal(impeccable.source, 'agy');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
