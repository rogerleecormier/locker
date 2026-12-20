# AGENTS.md — Locker Dynamic Context Pointer

This repository uses **Locker** as its single source of truth for stack rules, architecture decisions, and conventions. Do not duplicate static rules here.

## Required Agent Protocol
Before planning or editing code, call the Locker MCP tool `recall_context` (`optimize: true`) scoped to your current task.
- Query by task keywords (e.g., `"auth"`, `"database"`, `"testing"`).
- Scope: omit `projectKey` for personal/default scope, or pass your workspace key.
- Never commit plaintext secrets or API keys; use Locker credential tools.

*Bootstrapped by `locker init` for Claude Code, Cursor, Copilot, Codex, and Antigravity.*
