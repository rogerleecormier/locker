#!/usr/bin/env node

import { Command } from 'commander';
import { resolveToken, readConfig, saveToken, deleteToken, promptForToken } from '../lib/auth.mjs';
import { initWorkspace, DEFAULT_HOST } from '../lib/init.mjs';
import { auditWorkspace, DEFAULT_MAX_BYTES, DEFAULT_MAX_TOKENS } from '../lib/audit.mjs';
import { syncWorkspace } from '../lib/sync.mjs';
import { statusCommand } from '../lib/status.mjs';

const isTTY = process.stdout.isTTY;
const c = {
  reset:   isTTY ? '\x1b[0m'  : '',
  bold:    isTTY ? '\x1b[1m'  : '',
  dim:     isTTY ? '\x1b[2m'  : '',
  green:   isTTY ? '\x1b[32m' : '',
  yellow:  isTTY ? '\x1b[33m' : '',
  cyan:    isTTY ? '\x1b[36m' : '',
  red:     isTTY ? '\x1b[31m' : '',
  magenta: isTTY ? '\x1b[35m' : '',
};

const VALID_FORMATS = ['cursor', 'claude', 'copilot', 'gemini', 'agents', 'antigravity'];

function fatal(msg) {
  process.stderr.write(`${c.red}✗ Error:${c.reset} ${msg}\n`);
  process.exit(1);
}

const program = new Command();

program
  .name('locker')
  .description('Anti-bloat workspace bootstrapper and MCP context manager for your Locker vault')
  .version('0.2.0');

// ── init command (primary) ────────────────────────────────────────────────────

program
  .command('init')
  .description('Bootstrap a lean AGENTS.md pointer, MCP client configs, and PR gatekeeper workflow')
  .option('-p, --project <key>', 'Project workspace key (default: personal scope)', '')
  .option('--host <url>',        'Locker API base URL', DEFAULT_HOST)
  .option('--dry-run',           'Print planned files without writing to disk')
  .action(async (opts) => {
    const host       = opts.host.replace(/\/$/, '');
    const projectKey = opts.project ?? '';
    const dryRun     = opts.dryRun ?? false;

    await initWorkspace({ host, projectKey, dryRun, colors: c, onFatal: fatal });
  });

// ── audit command ─────────────────────────────────────────────────────────────

program
  .command('audit')
  .description('Scan AGENTS.md, CLAUDE.md, and .cursorrules for token bloat, secrets, and conflicts')
  .option('--max-bytes <n>',  'Maximum bytes before flagging bloat', String(DEFAULT_MAX_BYTES))
  .option('--max-tokens <n>', 'Maximum estimated tokens before flagging bloat', String(DEFAULT_MAX_TOKENS))
  .option('--strict',         'Exit with code 1 if bloat, secrets, or conflicts are found')
  .action((opts) => {
    const maxBytes  = Number.parseInt(opts.maxBytes, 10) || DEFAULT_MAX_BYTES;
    const maxTokens = Number.parseInt(opts.maxTokens, 10) || DEFAULT_MAX_TOKENS;

    const result = auditWorkspace({ maxBytes, maxTokens, colors: c });
    if (
      opts.strict &&
      (result.bloatedFiles.length > 0 ||
        result.secretsFound.length > 0 ||
        result.conflictsFound.length > 0)
    ) {
      process.exit(1);
    }
  });

// ── auth command ──────────────────────────────────────────────────────────────

const auth = program.command('auth').description('Manage Locker API authentication');

auth
  .command('login')
  .description('Save an API token to ~/.locker/config.json')
  .option('--token <token>', 'Token to save (skips interactive prompt)')
  .action(async (opts) => {
    let token = opts.token?.trim() || null;

    if (!token) {
      token = await promptForToken();
    }

    if (!token) {
      fatal('No token provided. Run with --token <value> or in an interactive terminal.');
    }

    saveToken(token);
    process.stdout.write(
      `${c.green}${c.bold}✓ Token saved${c.reset} to ${c.dim}~/.locker/config.json${c.reset}\n`
    );
  });

auth
  .command('logout')
  .description('Remove the saved token from ~/.locker/config.json')
  .action(() => {
    const removed = deleteToken();
    if (removed) {
      process.stdout.write(`${c.green}✓ Token removed.${c.reset}\n`);
    } else {
      process.stdout.write(`${c.yellow}No saved token found.${c.reset}\n`);
    }
  });

auth
  .command('status')
  .description('Show which token source is active')
  .action(async () => {
    if (process.env.LOCKER_API_TOKEN?.trim()) {
      process.stdout.write(
        `${c.green}✓ Active${c.reset} — token from ${c.cyan}LOCKER_API_TOKEN${c.reset} env var\n`
      );
      return;
    }

    const config = readConfig();
    if (config?.token?.trim()) {
      const masked = maskToken(config.token.trim());
      process.stdout.write(
        `${c.green}✓ Active${c.reset} — token from ${c.dim}~/.locker/config.json${c.reset} (${masked})\n`
      );
      return;
    }

    process.stdout.write(
      `${c.yellow}✗ No token found.${c.reset} Run ${c.cyan}locker auth login${c.reset} to authenticate.\n`
    );
  });

// ── status command ───────────────────────────────────────────────────────────

program
  .command('status')
  .description('Check credential authorization and display workspace status')
  .option('--host <url>',            'Locker API base URL', DEFAULT_HOST)
  .option('--token <token>',         'API token (overrides env var and config file)')
  .action(async (opts) => {
    const host   = opts.host.replace(/\/$/, '');

    const token = await resolveToken({ flagToken: opts.token });
    if (!token) {
      fatal(
        'No API token found. Run `locker auth login`, set LOCKER_API_TOKEN, or pass --token.'
      );
    }

    await statusCommand({ host, token, colors: c, onFatal: fatal });
  });

// ── sync command (legacy backward compatibility) ──────────────────────────────

program
  .command('sync')
  .description('[legacy] Pull #configs and #rules from Locker and write static agent config files')
  .option('-f, --format <format>',   `Output format: ${VALID_FORMATS.join(' | ')}`, 'cursor')
  .option('-p, --project <key>',     'Project workspace key (default: personal scope)', '')
  .option('--host <url>',            'Locker API base URL', DEFAULT_HOST)
  .option('--token <token>',         'API token (overrides env var and config file)')
  .option('--dry-run',               'Print what would be written without touching disk')
  .action(async (opts) => {
    const format = opts.format;
    if (!VALID_FORMATS.includes(format)) {
      fatal(`Invalid --format "${format}". Must be one of: ${VALID_FORMATS.join(', ')}`);
    }

    const host       = opts.host.replace(/\/$/, '');
    const projectKey = opts.project ?? '';
    const dryRun     = opts.dryRun ?? false;

    const token = await resolveToken({ flagToken: opts.token });
    if (!token) {
      fatal(
        'No API token found. Run `locker auth login`, set LOCKER_API_TOKEN, or pass --token.'
      );
    }

    await syncWorkspace({ host, token, format, projectKey, dryRun, colors: c, onFatal: fatal });
  });

// ── default help ──────────────────────────────────────────────────────────────

program.addHelpText('after', `
${c.bold}LEGACY SYNC FORMATS${c.reset}
  cursor       → .cursorrules
  claude       → CLAUDE.md
  copilot      → .github/copilot-instructions.md
  gemini       → GEMINI.md
  agents       → AGENTS.md
  antigravity  → .agents/rules/rules.md

${c.bold}EXAMPLES${c.reset}
  ${c.dim}# Bootstrap lean AGENTS.md, .mcp.json, .agents/mcp_config.json, and PR gatekeeper${c.reset}
  locker init --project locker

  ${c.dim}# Preview bootstrap files without writing to disk${c.reset}
  locker init --dry-run

  ${c.dim}# Audit repo for token bloat, secrets, and conflicting instructions${c.reset}
  locker audit

  ${c.dim}# Check status and saved memories${c.reset}
  locker status

  ${c.dim}# Legacy static file sync (backward compatible)${c.reset}
  locker sync --format cursor --project locker
`);

// ── helpers ───────────────────────────────────────────────────────────────────

function maskToken(token) {
  if (token.length <= 8) return '***';
  return token.slice(0, 6) + '…' + token.slice(-4);
}

program.parse();
