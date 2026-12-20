/**
 * audit.test.mjs — Unit tests for cli/lib/audit.mjs
 *
 * Run: node --test tests/audit.test.mjs
 */

import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import {
  auditWorkspace,
  estimateTokens,
  scanSecrets,
  detectConflicts,
} from '../lib/audit.mjs';

const TMP = join(tmpdir(), `locker-audit-test-${Date.now()}`);

function makeTmpDir() {
  mkdirSync(TMP, { recursive: true });
}

function cleanTmp() {
  try { rmSync(TMP, { recursive: true, force: true }); } catch {}
}

describe('auditWorkspace()', () => {
  beforeEach(() => makeTmpDir());
  afterEach(() => cleanTmp());

  test('reports empty result when no instruction files exist', () => {
    const res = auditWorkspace({ workspaceDir: TMP });
    assert.equal(res.files.length, 0);
    assert.equal(res.totalBytes, 0);
    assert.equal(res.totalTokens, 0);
  });

  test('passes lean AGENTS.md under 1 KB with no secrets or conflicts', () => {
    writeFileSync(
      join(TMP, 'AGENTS.md'),
      '# AGENTS.md\nCall `recall_context` on demand.\n',
      'utf8'
    );

    const res = auditWorkspace({ workspaceDir: TMP });
    assert.equal(res.files.length, 1);
    assert.equal(res.bloatedFiles.length, 0);
    assert.equal(res.secretsFound.length, 0);
    assert.equal(res.conflictsFound.length, 0);
    assert.equal(res.duplicateLegacyFiles, false);
  });

  test('flags token bloat when CLAUDE.md or .cursorrules exceed threshold', () => {
    const bloatedContent = '# Rules\n' + '- Always follow rule item number N.\n'.repeat(60);
    writeFileSync(join(TMP, 'CLAUDE.md'), bloatedContent, 'utf8');
    writeFileSync(join(TMP, '.cursorrules'), 'Use TypeScript.\n', 'utf8');

    const res = auditWorkspace({ workspaceDir: TMP });
    assert.equal(res.files.length, 2);
    assert.equal(res.bloatedFiles.length, 1);
    assert.equal(res.bloatedFiles[0].relPath, 'CLAUDE.md');
    assert.equal(res.duplicateLegacyFiles, true);
    assert.ok(res.totalTokens > 256);
  });

  test('detects plaintext secrets while ignoring env var placeholders', () => {
    const content = [
      'LOCKER_API_TOKEN=${LOCKER_API_TOKEN}',
      'token: lkr_abc1234567890secretvalue',
      'openai_key = "sk-proj1234567890abcdefghij123456"',
    ].join('\n');

    const findings = scanSecrets(content, 'CLAUDE.md');
    assert.ok(findings.length >= 2, `Expected >=2 secret findings, got ${findings.length}`);
    assert.ok(findings.some((f) => f.type === 'Locker API token'));
    assert.ok(findings.some((f) => f.type === 'OpenAI API key'));
    assert.ok(!findings.some((f) => f.line === 1), 'Should ignore ${LOCKER_API_TOKEN} placeholder');
  });

  test('detects conflicting instructions across files', () => {
    const conflicts = detectConflicts([
      { relPath: 'AGENTS.md', content: 'Always use npm for scripts.\nUse single quotes.\n' },
      { relPath: 'CLAUDE.md', content: 'Always use pnpm instead.\nPrefer double quotes.\n' },
    ]);

    assert.equal(conflicts.length, 2);
    assert.ok(conflicts.some((c) => c.topic === 'Package manager'));
    assert.ok(conflicts.some((c) => c.topic === 'Quote style'));
  });

  test('estimateTokens() approximates 4 chars per token', () => {
    assert.equal(estimateTokens(''), 0);
    assert.equal(estimateTokens('abcd'), 1);
    assert.equal(estimateTokens('a'.repeat(400)), 100);
  });
});
