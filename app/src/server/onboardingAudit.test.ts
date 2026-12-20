import { describe, it, expect } from "vitest";
import {
  parseRuleFileEntries,
  analyzeTokenBloat,
  detectRuleConflictsDeterministic,
} from "./onboardingAudit";
import { containsSensitiveData, classifySensitiveData } from "./dlp";

describe("onboardingAudit", () => {
  it("parses markdown and .cursorrules into discrete atomic rules", () => {
    const content = [
      "# Project Rules",
      "- Always use pnpm for workspace scripts.",
      "- Never use moment.js in worker bundles.",
      "---",
      "Use Drizzle ORM with Cloudflare D1.",
    ].join("\n");

    const rules = parseRuleFileEntries("AGENTS.md", content);
    expect(rules).toHaveLength(3);
    expect(rules[0]).toContain("Always use pnpm for workspace scripts.");
    expect(rules[1]).toContain("Never use moment.js in worker bundles.");
    expect(rules[2]).toContain("Use Drizzle ORM with Cloudflare D1.");
  });

  it("flags files exceeding 1024 bytes as bloated and estimates token savings", () => {
    const bloatedContent = "- Use strict TypeScript rules.\n".repeat(60);
    const leanContent = "- Use pnpm.\n";

    const report = analyzeTokenBloat([
      { filename: "AGENTS.md", content: bloatedContent, ruleCount: 1 },
      { filename: ".cursorrules", content: leanContent, ruleCount: 1 },
    ]);

    expect(report.bloatedFileCount).toBe(1);
    expect(report.files[0].isBloated).toBe(true);
    expect(report.files[1].isBloated).toBe(false);
    expect(report.savedTokens).toBeGreaterThan(0);
  });

  it("detects mock API keys via DLP quarantine scanner", () => {
    const line = `Staging key: api_key = "${["sk", "live", "mockOnboardingSecretKey998877665544"].join("_")}"`;
    expect(containsSensitiveData(line)).toBe(true);
    const triggers = classifySensitiveData(line);
    expect(triggers.length).toBeGreaterThan(0);
  });

  it("detects contradicting rules across AGENTS.md and .cursorrules", () => {
    const conflicts = detectRuleConflictsDeterministic([
      {
        memoryId: "m1",
        filename: "AGENTS.md",
        fact: "Never use moment.js in frontend or worker bundles.",
      },
      {
        memoryId: "m2",
        filename: ".cursorrules",
        fact: "Always use moment.js for date formatting across components.",
      },
      {
        memoryId: "m3",
        filename: "AGENTS.md",
        fact: "Always use pnpm for package management.",
      },
      {
        memoryId: "m4",
        filename: ".cursorrules",
        fact: "Use npm install when adding new dependencies.",
      },
    ]);

    expect(conflicts.length).toBeGreaterThanOrEqual(2);
    expect(conflicts.some((c) => c.reason.toLowerCase().includes("moment.js"))).toBe(true);
    expect(conflicts.some((c) => c.reason.toLowerCase().includes("package manager"))).toBe(true);
  });
});
