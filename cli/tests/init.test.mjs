/**
 * init.test.mjs — Unit tests for cli/lib/init.mjs
 *
 * Run: node --test tests/init.test.mjs
 */

import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import {
  initWorkspace,
  buildAgentsPointer,
  mergeMcpConfig,
  buildGatekeeperWorkflow,
  MAX_AGENTS_MD_BYTES,
} from '../lib/init.mjs';

const TMP = join(tmpdir(), `locker-init-test-${Date.now()}`);

function makeTmpDir() {
  mkdirSync(TMP, { recursive: true });
}

function cleanTmp() {
  try { rmSync(TMP, { recursive: true, force: true }); } catch {}
}

describe('initWorkspace()', () => {
  beforeEach(() => makeTmpDir());
  afterEach(() => cleanTmp());

  test('buildAgentsPointer() stays under 1 KB and references recall_context', () => {
    const content = buildAgentsPointer({ projectKey: 'org:1234-5678' });
    const bytes = Buffer.byteLength(content, 'utf8');
    assert.ok(bytes < MAX_AGENTS_MD_BYTES, `Expected <1024 bytes, got ${bytes}`);
    assert.ok(content.includes('recall_context'), 'Should instruct agents to call recall_context');
    assert.ok(content.includes('org:1234-5678'), 'Should include projectKey when provided');
    assert.ok(content.includes('Antigravity'), 'Should mention Antigravity');
    assert.ok(content.includes('Claude Code'), 'Should mention Claude Code');
  });

  test('writes AGENTS.md, .mcp.json, .agents/mcp_config.json, and gatekeeper workflow', async () => {
    const result = await initWorkspace({
      host: 'https://locker.example.com',
      projectKey: 'my-proj',
      dryRun: false,
      workspaceDir: TMP,
    });

    assert.equal(result.dryRun, false);
    assert.ok(result.agentsBytes < 1024, 'AGENTS.md should be < 1 KB');

    const agentsPath = join(TMP, 'AGENTS.md');
    const mcpPath = join(TMP, '.mcp.json');
    const antigravityPath = join(TMP, '.agents', 'mcp_config.json');
    const workflowPath = join(TMP, '.github', 'workflows', 'locker-pr-gatekeeper.yml');

    assert.ok(existsSync(agentsPath), 'AGENTS.md should be created');
    assert.ok(existsSync(mcpPath), '.mcp.json should be created');
    assert.ok(existsSync(antigravityPath), '.agents/mcp_config.json should be created');
    assert.ok(existsSync(workflowPath), 'locker-pr-gatekeeper.yml should be created');

    const mcpJson = JSON.parse(readFileSync(mcpPath, 'utf8'));
    assert.equal(mcpJson.mcpServers.locker.url, 'https://locker.example.com/api/mcp');
    assert.equal(mcpJson.mcpServers.locker.headers.Authorization, 'Bearer ${LOCKER_API_TOKEN}');

    const agJson = JSON.parse(readFileSync(antigravityPath, 'utf8'));
    assert.equal(agJson.mcpServers.locker.serverUrl, 'https://locker.example.com/api/mcp');
    assert.equal(agJson.mcpServers.locker.url, undefined, 'Antigravity config should use serverUrl');

    const workflow = readFileSync(workflowPath, 'utf8');
    assert.ok(workflow.includes('LOCKER_GATEKEEPER_WARN_ONLY: "true"'), 'Should default to warn-only');
    assert.ok(workflow.includes('continue-on-error: true'), 'Should set continue-on-error: true');
    assert.ok(workflow.includes('/api/cicd/gatekeeper'), 'Should target gatekeeper endpoint');
  });

  test('merges into existing .mcp.json and .agents/mcp_config.json without clobbering other servers', async () => {
    writeFileSync(
      join(TMP, '.mcp.json'),
      JSON.stringify({
        mcpServers: {
          github: { command: 'npx', args: ['-y', '@modelcontextprotocol/server-github'] },
        },
        customKey: true,
      }, null, 2),
      'utf8'
    );

    mkdirSync(join(TMP, '.agents'), { recursive: true });
    writeFileSync(
      join(TMP, '.agents', 'mcp_config.json'),
      JSON.stringify({
        mcpServers: {
          context7: { serverUrl: 'https://mcp.context7.com/mcp' },
        },
      }, null, 2),
      'utf8'
    );

    await initWorkspace({
      host: 'https://locker.rcormier.dev',
      dryRun: false,
      workspaceDir: TMP,
    });

    const mcpJson = JSON.parse(readFileSync(join(TMP, '.mcp.json'), 'utf8'));
    assert.equal(mcpJson.customKey, true, 'Preserves unrelated top-level keys');
    assert.ok(mcpJson.mcpServers.github, 'Preserves existing github MCP server');
    assert.ok(mcpJson.mcpServers.locker, 'Adds locker MCP server');

    const agJson = JSON.parse(readFileSync(join(TMP, '.agents', 'mcp_config.json'), 'utf8'));
    assert.ok(agJson.mcpServers.context7, 'Preserves existing context7 MCP server');
    assert.equal(agJson.mcpServers.locker.serverUrl, 'https://locker.rcormier.dev/api/mcp');
  });

  test('dry-run does NOT write any files to disk', async () => {
    const stdoutChunks = [];
    const origWrite = process.stdout.write.bind(process.stdout);
    process.stdout.write = (chunk) => { stdoutChunks.push(String(chunk)); return true; };

    try {
      const result = await initWorkspace({
        host: 'https://locker.rcormier.dev',
        dryRun: true,
        workspaceDir: TMP,
      });

      assert.equal(result.dryRun, true);
      assert.ok(!existsSync(join(TMP, 'AGENTS.md')), 'AGENTS.md must not exist in dry-run');
      assert.ok(!existsSync(join(TMP, '.mcp.json')), '.mcp.json must not exist in dry-run');
      assert.ok(!existsSync(join(TMP, '.agents', 'mcp_config.json')), 'mcp_config.json must not exist in dry-run');
      assert.ok(!existsSync(join(TMP, '.github', 'workflows', 'locker-pr-gatekeeper.yml')), 'workflow must not exist in dry-run');

      const out = stdoutChunks.join('');
      assert.ok(out.includes('dry-run'), 'Should print dry-run notice');
    } finally {
      process.stdout.write = origWrite;
    }
  });

  test('mergeMcpConfig throws descriptive error on malformed JSON', () => {
    assert.throws(
      () => mergeMcpConfig('{ invalid json', { url: 'x' }, '.mcp.json'),
      /Cannot merge \.mcp\.json/
    );
  });

  test('buildGatekeeperWorkflow strips trailing slash from host', () => {
    const wf = buildGatekeeperWorkflow({ host: 'https://locker.rcormier.dev/' });
    assert.ok(wf.includes('LOCKER_HOST: https://locker.rcormier.dev\n'));
  });
});
