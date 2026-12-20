# locker-sync

> Anti-bloat workspace bootstrapper and MCP context manager for your [Locker](https://locker.rcormier.dev) vault.

---

## Why Anti-Bloat?

Claude Code v2.1.277+, Cursor, GitHub Copilot, OpenAI Codex, and Google Antigravity all read `AGENTS.md` natively. Large, static instruction files degrade agent accuracy and inflate token costs.

Instead of duplicating static prose into every IDE config file, `locker-sync` bootstraps:
1. A **lean (<1 KB) `AGENTS.md` pointer** instructing agents to call Locker's `recall_context` MCP tool on demand for task-scoped, approved rules.
2. **MCP client configs**: `.mcp.json` (Claude Code / Cursor) and `.agents/mcp_config.json` (Google Antigravity using `serverUrl`), merged non-destructively with any existing servers.
3. **CI/CD Gatekeeper**: `.github/workflows/locker-pr-gatekeeper.yml` in warn-only mode by default.

---

## Quick Start

```bash
# Bootstrap lean AGENTS.md, .mcp.json, .agents/mcp_config.json, and PR gatekeeper
npx locker-sync init --project my-project-key

# Preview what init will write without touching disk
npx locker-sync init --dry-run

# Audit existing AGENTS.md, CLAUDE.md, and .cursorrules for bloat, secrets, and conflicts
npx locker-sync audit
```

---

## Commands

### `locker init` (Primary)

```
locker init [options]

Options:
  -p, --project <key>  Project workspace key (default: active org/workspace scope)
  --host <url>         Locker API base URL (default: https://locker.rcormier.dev)
  --dry-run            Print planned files without writing to disk
```

### `locker audit`

Scans `AGENTS.md`, `CLAUDE.md`, and `.cursorrules` across the repository for token bloat (>1024 bytes / >256 est. tokens), potential plaintext secrets, and conflicting instructions.

```
locker audit [options]

Options:
  --max-bytes <n>   Maximum bytes before flagging bloat (default: 1024)
  --max-tokens <n>  Maximum estimated tokens before flagging bloat (default: 256)
  --strict          Exit with code 1 if bloat, secrets, or conflicts are found
```

### `locker status` & `locker auth`

```bash
# Save your Locker API token to ~/.locker/config.json
npx locker-sync auth login

# Check credential authorization and local config files
npx locker-sync status
```

Token resolution order for authenticated commands (`status`, `sync`):
1. `--token` flag
2. `LOCKER_API_TOKEN` environment variable
3. `~/.locker/config.json`
4. Interactive readline prompt

### `locker sync` (Legacy)

Kept for backward compatibility when static rule files are still required:

| Flag value    | File written                      | Target IDE / Agent          |
|---------------|-----------------------------------|-----------------------------|
| `cursor`      | `.cursorrules`                    | Cursor Editor               |
| `claude`      | `CLAUDE.md`                       | Claude Code CLI / Extension |
| `copilot`     | `.github/copilot-instructions.md` | GitHub Copilot Chat         |
| `gemini`      | `GEMINI.md`                       | Gemini Code Assist          |
| `agents`      | `AGENTS.md`                       | OpenAI Codex / General      |
| `antigravity` | `.agents/rules/rules.md`          | Google Antigravity          |

```bash
npx locker-sync sync --format cursor --project my-project-key
npx locker-sync sync --format claude --dry-run
```

---

## Environment Variables

| Variable           | Description                       |
|--------------------|-----------------------------------|
| `LOCKER_API_TOKEN` | Your Locker API token (`lkr_...`) |
| `LOCKER_HOST`      | Override default host (optional)  |

---

## License

ISC
