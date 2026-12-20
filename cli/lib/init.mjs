/**
 * init.mjs — Anti-bloat workspace bootstrapper for locker-sync CLI
 *
 * Scaffolds:
 *   1. Lean (<1 KB) canonical AGENTS.md pointer instructing agents to use `recall_context`
 *   2. .mcp.json (Claude Code / Cursor) — created or merged non-destructively
 *   3. .agents/mcp_config.json (Google Antigravity, using `serverUrl`) — created or merged
 *   4. .github/workflows/locker-pr-gatekeeper.yml (warn-only mode by default)
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

export const DEFAULT_HOST = 'https://locker.rcormier.dev';
export const MAX_AGENTS_MD_BYTES = 1024;

/**
 * Build the lean (<1 KB) canonical AGENTS.md pointer.
 *
 * @param {{ projectKey?: string }} opts
 * @returns {string}
 */
export function buildAgentsPointer({ projectKey = '' } = {}) {
  const scopeLine = projectKey
    ? `- Scope: \`projectKey: "${projectKey}"\` (pass to \`recall_context\`).`
    : `- Scope: omit \`projectKey\` for personal/default scope, or pass your workspace key.`;

  return [
    '# AGENTS.md — Locker Dynamic Context Pointer',
    '',
    'This repository uses **Locker** as its single source of truth for stack rules, architecture decisions, and conventions. Do not duplicate static rules here.',
    '',
    '## Required Agent Protocol',
    'Before planning or editing code, call the Locker MCP tool `recall_context` (`optimize: true`) scoped to your current task.',
    '- Query by task keywords (e.g., `"auth"`, `"database"`, `"testing"`).',
    scopeLine,
    '- Never commit plaintext secrets or API keys; use Locker credential tools.',
    '',
    '*Bootstrapped by `locker init` for Claude Code, Cursor, Copilot, Codex, and Antigravity.*',
    '',
  ].join('\n');
}

/**
 * Merge a Locker server entry into an existing JSON MCP config (or create a new one).
 *
 * @param {string | null} existingRaw - Existing file contents, or null if file does not exist
 * @param {object} lockerEntry - Server config object for `mcpServers.locker`
 * @param {string} fileLabel - Human-readable filename for error messages
 * @returns {string} Pretty-printed JSON with trailing newline
 */
export function mergeMcpConfig(existingRaw, lockerEntry, fileLabel) {
  let base = {};
  if (existingRaw !== null && existingRaw.trim() !== '') {
    try {
      const parsed = JSON.parse(existingRaw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        base = parsed;
      } else {
        throw new Error(`${fileLabel} must contain a JSON object`);
      }
    } catch (err) {
      throw new Error(`Cannot merge ${fileLabel}: ${err.message}`);
    }
  }

  const existingServers =
    base.mcpServers && typeof base.mcpServers === 'object' && !Array.isArray(base.mcpServers)
      ? base.mcpServers
      : {};

  const merged = {
    ...base,
    mcpServers: {
      ...existingServers,
      locker: lockerEntry,
    },
  };

  return JSON.stringify(merged, null, 2) + '\n';
}

/**
 * Build the warn-only GitHub Actions workflow for Locker PR Policy Gatekeeper.
 *
 * @param {{ host: string, projectKey?: string }} opts
 * @returns {string}
 */
export function buildGatekeeperWorkflow({ host, projectKey = '' }) {
  const cleanHost = host.replace(/\/$/, '');
  const projectKeyLine = projectKey
    ? `  LOCKER_PROJECT_KEY: "${projectKey}"`
    : `  LOCKER_PROJECT_KEY: ""`;

  return `# Locker PR Policy Gatekeeper (warn-only by default)
# Checks PR diffs against your Locker vault rules via /api/cicd/gatekeeper.
# Set LOCKER_GATEKEEPER_FAIL_ON_VIOLATION=true to enforce blocking mode.

name: Locker PR Gatekeeper

on:
  pull_request:
    types: [opened, synchronize, reopened]

env:
  LOCKER_HOST: ${cleanHost}
${projectKeyLine}
  LOCKER_GATEKEEPER_WARN_ONLY: "true"

jobs:
  gatekeeper:
    name: Policy Check (Warn-Only)
    runs-on: ubuntu-latest
    continue-on-error: true
    permissions:
      contents: read
      pull-requests: write

    steps:
      - name: Checkout repository
        uses: actions/checkout@v4
        with:
          fetch-depth: 0

      - name: Run Locker PR Policy Gatekeeper
        env:
          LOCKER_API_TOKEN: \${{ secrets.LOCKER_API_TOKEN }}
        run: |
          if [ -z "$LOCKER_API_TOKEN" ]; then
            echo "::warning::LOCKER_API_TOKEN secret is not set; skipping Locker PR Gatekeeper."
            exit 0
          fi

          BASE_REF="origin/\${{ github.base_ref }}"
          ARCH_DIFF=$(git diff "$BASE_REF"...HEAD -- . ':!package-lock.json' ':!pnpm-lock.yaml' | head -c 40000)

          PAYLOAD=$(node -e '
            const payload = {
              project_token: process.env.LOCKER_API_TOKEN,
              ...(process.env.LOCKER_PROJECT_KEY ? { project_key: process.env.LOCKER_PROJECT_KEY } : {}),
              architecture_diff: process.env.ARCH_DIFF || "(no diff)"
            };
            process.stdout.write(JSON.stringify(payload));
          ' ARCH_DIFF="$ARCH_DIFF")

          RESPONSE=$(curl -sS -w "\\n%{http_code}" -X POST "$LOCKER_HOST/api/cicd/gatekeeper" \\
            -H "Content-Type: application/json" \\
            -d "$PAYLOAD")

          HTTP_CODE=$(printf "%s" "$RESPONSE" | tail -n1)
          BODY=$(printf "%s" "$RESPONSE" | sed '$d')

          echo "Gatekeeper HTTP $HTTP_CODE: $BODY"

          PASS=$(node -e '
            try {
              const d = JSON.parse(process.argv[1]);
              process.stdout.write(String(Boolean(d.pass)));
            } catch { process.stdout.write("false"); }
          ' "$BODY")

          if [ "$PASS" != "true" ]; then
            REASON=$(node -e '
              try {
                const d = JSON.parse(process.argv[1]);
                process.stdout.write(d.violation_reason || d.error || "Policy violation detected");
              } catch { process.stdout.write("Policy violation detected"); }
            ' "$BODY")
            echo "::warning::Locker PR Gatekeeper: $REASON"
            if [ "$LOCKER_GATEKEEPER_WARN_ONLY" != "true" ]; then
              exit 1
            fi
          fi
`;
}

/**
 * Bootstrap an anti-bloat Locker workspace.
 *
 * @param {{
 *   host?:       string,
 *   projectKey?: string,
 *   dryRun?:     boolean,
 *   workspaceDir?: string,
 *   colors?:     Record<string, string>,
 *   onFatal?:    (msg: string) => never,
 * }} opts
 */
export async function initWorkspace({
  host = DEFAULT_HOST,
  projectKey = '',
  dryRun = false,
  workspaceDir = process.cwd(),
  colors: c = {},
  onFatal = (msg) => { throw new Error(msg); },
} = {}) {
  const cleanHost = host.replace(/\/$/, '');
  const mcpUrl = `${cleanHost}/api/mcp`;

  process.stdout.write(
    `${c.bold ?? ''}${c.cyan ?? ''}⟳ Initializing Locker anti-bloat workspace${c.reset ?? ''}` +
    (projectKey ? ` [project: ${c.yellow ?? ''}${projectKey}${c.reset ?? ''}]` : '') +
    (dryRun ? ` ${c.magenta ?? ''}(dry-run)${c.reset ?? ''}` : '') +
    '\n'
  );

  const agentsContent = buildAgentsPointer({ projectKey });
  const agentsBytes = Buffer.byteLength(agentsContent, 'utf8');
  if (agentsBytes >= MAX_AGENTS_MD_BYTES) {
    onFatal(`Generated AGENTS.md pointer exceeds ${MAX_AGENTS_MD_BYTES} bytes (${agentsBytes} bytes).`);
  }

  const mcpJsonPath = join(workspaceDir, '.mcp.json');
  const antigravityConfigPath = join(workspaceDir, '.agents', 'mcp_config.json');
  const workflowPath = join(workspaceDir, '.github', 'workflows', 'locker-pr-gatekeeper.yml');
  const agentsPath = join(workspaceDir, 'AGENTS.md');

  let mcpJsonContent;
  let antigravityContent;
  try {
    const existingMcp = existsSync(mcpJsonPath) ? readFileSync(mcpJsonPath, 'utf8') : null;
    mcpJsonContent = mergeMcpConfig(
      existingMcp,
      {
        type: 'http',
        url: mcpUrl,
        headers: {
          Authorization: 'Bearer ${LOCKER_API_TOKEN}',
        },
      },
      '.mcp.json'
    );

    const existingAntigravity = existsSync(antigravityConfigPath)
      ? readFileSync(antigravityConfigPath, 'utf8')
      : null;
    antigravityContent = mergeMcpConfig(
      existingAntigravity,
      {
        serverUrl: mcpUrl,
        headers: {
          Authorization: 'Bearer ${LOCKER_API_TOKEN}',
        },
      },
      '.agents/mcp_config.json'
    );
  } catch (err) {
    onFatal(err.message);
  }

  const workflowContent = buildGatekeeperWorkflow({ host: cleanHost, projectKey });

  const plannedFiles = [
    { relPath: 'AGENTS.md', absPath: agentsPath, content: agentsContent, note: `${agentsBytes} bytes (<1 KB)` },
    { relPath: '.mcp.json', absPath: mcpJsonPath, content: mcpJsonContent, note: existsSync(mcpJsonPath) ? 'merged' : 'created' },
    { relPath: '.agents/mcp_config.json', absPath: antigravityConfigPath, content: antigravityContent, note: existsSync(antigravityConfigPath) ? 'merged (serverUrl)' : 'created (serverUrl)' },
    { relPath: '.github/workflows/locker-pr-gatekeeper.yml', absPath: workflowPath, content: workflowContent, note: 'warn-only' },
  ];

  for (const file of plannedFiles) {
    process.stdout.write(`${c.dim ?? ''}  → ${file.relPath} (${file.note})${c.reset ?? ''}\n`);
  }

  if (dryRun) {
    process.stdout.write(`\n${c.magenta ?? ''}${c.bold ?? ''}[dry-run] Planned file contents:${c.reset ?? ''}\n`);
    for (const file of plannedFiles) {
      process.stdout.write(`${'─'.repeat(60)}\n`);
      process.stdout.write(`${c.bold ?? ''}${file.relPath}${c.reset ?? ''}\n`);
      process.stdout.write(file.content);
    }
    process.stdout.write(`${'─'.repeat(60)}\n`);
    process.stdout.write(`${c.magenta ?? ''}[dry-run] No files written.${c.reset ?? ''}\n`);
    return { dryRun: true, files: plannedFiles, agentsBytes };
  }

  try {
    for (const file of plannedFiles) {
      const dir = dirname(file.absPath);
      if (!existsSync(dir)) {
        mkdirSync(dir, { recursive: true });
      }
      writeFileSync(file.absPath, file.content, 'utf8');
    }
  } catch (err) {
    onFatal(`Failed to write workspace files: ${err.message}`);
  }

  process.stdout.write(
    `\n${c.green ?? ''}${c.bold ?? ''}✓ Workspace bootstrapped!${c.reset ?? ''} ` +
    `${plannedFiles.length} files ready.\n`
  );

  return { dryRun: false, files: plannedFiles, agentsBytes };
}
