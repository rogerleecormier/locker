/**
 * audit.mjs — Repo context bloat, secret, and conflict auditor for locker-sync CLI
 *
 * Scans AGENTS.md, CLAUDE.md, and .cursorrules in a repository and reports:
 *   1. Token & byte bloat (against the 1 KB / ~250-token anti-bloat target)
 *   2. Potential plaintext secrets / API keys
 *   3. Conflicting instructions within or across agent instruction files
 */

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

export const AUDIT_TARGET_FILES = ['AGENTS.md', 'CLAUDE.md', '.cursorrules'];
export const DEFAULT_MAX_BYTES = 1024;
export const DEFAULT_MAX_TOKENS = 256;

const IGNORED_DIRS = new Set([
  'node_modules',
  '.git',
  '.next',
  '.wrangler',
  'dist',
  'build',
  'coverage',
]);

const SECRET_PATTERNS = [
  { name: 'Locker API token', regex: /\blkr_[A-Za-z0-9_-]{12,}\b/g },
  { name: 'OpenAI API key', regex: /\bsk-[A-Za-z0-9_-]{20,}\b/g },
  { name: 'Anthropic API key', regex: /\bsk-ant-[A-Za-z0-9_-]{20,}\b/g },
  { name: 'GitHub token', regex: /\bgh[pousr]_[A-Za-z0-9_]{20,}\b/g },
  { name: 'AWS Access Key ID', regex: /\bAKIA[0-9A-Z]{16}\b/g },
  { name: 'Slack token', regex: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g },
  { name: 'Private key block', regex: /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/g },
  {
    name: 'Hardcoded credential assignment',
    regex: /\b(?:api[_-]?key|apikey|secret[_-]?key|password|auth[_-]?token)\s*[:=]\s*['"]?([A-Za-z0-9_\-\.]{16,})['"]?/gi,
    isPlaceholder: (match) =>
      /\$\{[^}]+\}|YOUR_|EXAMPLE|PLACEHOLDER|CHANGEME|<[^>]+>|xxxx/i.test(match),
  },
];

const CONFLICT_PAIRS = [
  {
    topic: 'Package manager',
    aLabel: 'npm',
    aRegex: /\b(?:always\s+use|use|prefer|run)\s+npm\b/i,
    bLabel: 'pnpm/yarn/bun',
    bRegex: /\b(?:always\s+use|use|prefer|run)\s+(?:pnpm|yarn|bun)\b/i,
  },
  {
    topic: 'Semicolons',
    aLabel: 'require semicolons',
    aRegex: /\b(?:always\s+use|require|include)\s+semicolons\b/i,
    bLabel: 'omit semicolons',
    bRegex: /\b(?:no|never\s+use|omit|avoid)\s+semicolons\b/i,
  },
  {
    topic: 'Quote style',
    aLabel: 'single quotes',
    aRegex: /\b(?:use|prefer)\s+single\s+quotes\b/i,
    bLabel: 'double quotes',
    bRegex: /\b(?:use|prefer)\s+double\s+quotes\b/i,
  },
  {
    topic: 'Indentation',
    aLabel: 'tabs',
    aRegex: /\b(?:use|indent\s+with)\s+tabs\b/i,
    bLabel: 'spaces',
    bRegex: /\b(?:use|indent\s+with)\s+(?:\d+\s+)?spaces\b/i,
  },
  {
    topic: 'ORM / SQL',
    aLabel: 'avoid raw SQL',
    aRegex: /\b(?:no|never\s+use|avoid)\s+raw\s+sql\b/i,
    bLabel: 'use raw SQL',
    bRegex: /\b(?:always\s+use|prefer|write)\s+raw\s+sql\b/i,
  },
  {
    topic: 'Module system',
    aLabel: 'ESM (import/export)',
    aRegex: /\b(?:use\s+esm|prefer\s+es\s*modules|always\s+use\s+import)\b/i,
    bLabel: 'CommonJS (require)',
    bRegex: /\b(?:use\s+commonjs|prefer\s+require)\b/i,
  },
];

/**
 * Estimate token count using ~4 chars per token heuristic.
 *
 * @param {string} text
 * @returns {number}
 */
export function estimateTokens(text) {
  if (!text) return 0;
  return Math.ceil(text.length / 4);
}

/**
 * Recursively find target agent instruction files in a repository.
 *
 * @param {string} workspaceDir
 * @returns {string[]} Absolute paths sorted deterministically
 */
export function findAuditTargets(workspaceDir) {
  const results = [];
  const targetSet = new Set(AUDIT_TARGET_FILES);

  function walk(dir) {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (!IGNORED_DIRS.has(entry.name)) {
          walk(join(dir, entry.name));
        }
      } else if (entry.isFile() && targetSet.has(entry.name)) {
        results.push(join(dir, entry.name));
      }
    }
  }

  if (existsSync(workspaceDir)) {
    walk(workspaceDir);
  }

  return results.sort();
}

/**
 * Scan file content for potential plaintext secrets.
 *
 * @param {string} content
 * @param {string} relPath
 * @returns {Array<{ file: string, line: number, type: string, preview: string }>}
 */
export function scanSecrets(content, relPath) {
  const findings = [];
  const lines = content.split(/\r?\n/);

  lines.forEach((lineText, idx) => {
    for (const pattern of SECRET_PATTERNS) {
      pattern.regex.lastIndex = 0;
      let match;
      while ((match = pattern.regex.exec(lineText)) !== null) {
        const raw = match[0];
        if (pattern.isPlaceholder && pattern.isPlaceholder(raw)) {
          continue;
        }
        const masked = raw.length > 10 ? `${raw.slice(0, 6)}…${raw.slice(-3)}` : '***';
        findings.push({
          file: relPath,
          line: idx + 1,
          type: pattern.name,
          preview: masked,
        });
      }
    }
  });

  return findings;
}

/**
 * Detect conflicting instructions within and across scanned files.
 *
 * @param {Array<{ relPath: string, content: string }>} fileEntries
 * @returns {Array<{ topic: string, sideA: string, sideB: string, filesA: string[], filesB: string[] }>}
 */
export function detectConflicts(fileEntries) {
  const conflicts = [];

  for (const pair of CONFLICT_PAIRS) {
    const filesA = [];
    const filesB = [];

    for (const entry of fileEntries) {
      if (pair.aRegex.test(entry.content)) filesA.push(entry.relPath);
      if (pair.bRegex.test(entry.content)) filesB.push(entry.relPath);
    }

    if (filesA.length > 0 && filesB.length > 0) {
      conflicts.push({
        topic: pair.topic,
        sideA: pair.aLabel,
        sideB: pair.bLabel,
        filesA,
        filesB,
      });
    }
  }

  return conflicts;
}

/**
 * Audit a workspace for agent config bloat, secrets, and conflicting instructions.
 *
 * @param {{
 *   workspaceDir?: string,
 *   maxBytes?:     number,
 *   maxTokens?:    number,
 *   colors?:       Record<string, string>,
 * }} opts
 */
export function auditWorkspace({
  workspaceDir = process.cwd(),
  maxBytes = DEFAULT_MAX_BYTES,
  maxTokens = DEFAULT_MAX_TOKENS,
  colors: c = {},
} = {}) {
  const targets = findAuditTargets(workspaceDir);

  process.stdout.write(
    `${c.bold ?? ''}${c.cyan ?? ''}⟳ Auditing agent context files${c.reset ?? ''} in ${c.dim ?? ''}${workspaceDir}${c.reset ?? ''}\n`
  );

  if (targets.length === 0) {
    process.stdout.write(
      `\n${c.yellow ?? ''}No AGENTS.md, CLAUDE.md, or .cursorrules files found.${c.reset ?? ''}\n` +
      `Run ${c.cyan ?? ''}locker init${c.reset ?? ''} to bootstrap a lean dynamic pointer.\n`
    );
    return {
      files: [],
      totalBytes: 0,
      totalTokens: 0,
      bloatedFiles: [],
      secretsFound: [],
      conflictsFound: [],
      duplicateLegacyFiles: false,
    };
  }

  const files = [];
  const fileEntries = [];
  const secretsFound = [];
  let totalBytes = 0;
  let totalTokens = 0;

  for (const absPath of targets) {
    const relPath = relative(workspaceDir, absPath).replace(/\\/g, '/') || absPath;
    const content = readFileSync(absPath, 'utf8');
    const bytes = statSync(absPath).size;
    const lines = content ? content.split(/\r?\n/).length : 0;
    const tokens = estimateTokens(content);
    const bloated = bytes > maxBytes || tokens > maxTokens;

    totalBytes += bytes;
    totalTokens += tokens;

    files.push({ relPath, absPath, bytes, lines, tokens, bloated });
    fileEntries.push({ relPath, content });
    secretsFound.push(...scanSecrets(content, relPath));
  }

  const bloatedFiles = files.filter((f) => f.bloated);
  const conflictsFound = detectConflicts(fileEntries);
  const duplicateLegacyFiles = files.length > 1;

  // Print per-file report
  process.stdout.write('\n');
  for (const f of files) {
    const badge = f.bloated
      ? `${c.red ?? ''}${c.bold ?? ''}BLOATED${c.reset ?? ''}`
      : `${c.green ?? ''}OK${c.reset ?? ''}`;
    process.stdout.write(
      `  ${badge}  ${c.bold ?? ''}${f.relPath}${c.reset ?? ''} — ` +
      `${f.tokens} est. tokens (${f.bytes} bytes, ${f.lines} lines)\n`
    );
  }

  process.stdout.write(
    `\n${c.bold ?? ''}Summary:${c.reset ?? ''} ${files.length} file(s), ` +
    `${totalTokens} est. tokens (${totalBytes} bytes total)\n`
  );

  if (bloatedFiles.length > 0) {
    process.stdout.write(
      `${c.yellow ?? ''}⚠ Token bloat:${c.reset ?? ''} ${bloatedFiles.length} file(s) exceed ` +
      `the lean target (${maxBytes} bytes / ${maxTokens} tokens). ` +
      `Run ${c.cyan ?? ''}locker init${c.reset ?? ''} to replace static prose with a <1 KB recall_context pointer.\n`
    );
  }

  if (duplicateLegacyFiles) {
    process.stdout.write(
      `${c.yellow ?? ''}⚠ Multiple instruction files:${c.reset ?? ''} Found ${files.map((f) => f.relPath).join(', ')}. ` +
      `Consolidate on a single lean AGENTS.md pointer to prevent drift.\n`
    );
  }

  if (secretsFound.length > 0) {
    process.stdout.write(
      `\n${c.red ?? ''}${c.bold ?? ''}✗ Potential secrets detected (${secretsFound.length}):${c.reset ?? ''}\n`
    );
    for (const s of secretsFound) {
      process.stdout.write(`  - ${s.file}:${s.line} [${s.type}] (${s.preview})\n`);
    }
  } else {
    process.stdout.write(`${c.green ?? ''}✓ Secrets:${c.reset ?? ''} none detected\n`);
  }

  if (conflictsFound.length > 0) {
    process.stdout.write(
      `\n${c.red ?? ''}${c.bold ?? ''}✗ Conflicting instructions detected (${conflictsFound.length}):${c.reset ?? ''}\n`
    );
    for (const conflict of conflictsFound) {
      process.stdout.write(
        `  - ${conflict.topic}: "${conflict.sideA}" (${conflict.filesA.join(', ')}) vs ` +
        `"${conflict.sideB}" (${conflict.filesB.join(', ')})\n`
      );
    }
  } else {
    process.stdout.write(`${c.green ?? ''}✓ Conflicts:${c.reset ?? ''} none detected\n`);
  }

  return {
    files,
    totalBytes,
    totalTokens,
    bloatedFiles,
    secretsFound,
    conflictsFound,
    duplicateLegacyFiles,
  };
}
