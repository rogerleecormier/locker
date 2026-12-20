import { createFileRoute, useRouter, Link } from "@tanstack/react-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState, useEffect, useCallback, useRef } from "react";
import {
  createOnboardingClientVault,
  connectOnboardingRepo,
  runRepoRuleAudit,
  enableOnboardingGatekeeper,
  type AuditInputFile,
  type RepoAuditReport,
} from "~/server/onboardingAudit";
import { reviewMemoryRecommendation } from "~/server/memoryFunctions";
import { Button } from "~/components/ui/button";
import { Badge } from "~/components/ui/badge";
import { Label, Input, Textarea } from "~/components/ui/input";
import { useToast } from "~/components/ui/toast";
import { LockerLogo } from "~/components/LockerLogo";

export const Route = createFileRoute("/onboarding")({
  component: OnboardingWizard,
});

const STORAGE_KEY = "locker_onboarding_complete";

const STEPS = [
  { id: 1, label: "Client Vault" },
  { id: 2, label: "Connect Repo" },
  { id: 3, label: "Rule Audit" },
  { id: 4, label: "Gatekeeper & Sync" },
] as const;

type VaultInfo = {
  orgId: string;
  orgName: string;
  projectKey: string;
  isolatedD1: boolean;
  dekProvisioned: boolean;
};

// ── Step progress bar ────────────────────────────────────────────────────────

function StepBar({ step }: { step: number }) {
  return (
    <div className="flex items-center gap-0 mb-8">
      {STEPS.map((s, i) => {
        const done = step > s.id;
        const active = step === s.id;
        return (
          <div key={s.id} className="flex items-center flex-1 min-w-0">
            <div className="flex flex-col items-center gap-1.5 shrink-0">
              <div
                className={`w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold border-2 transition-all ${
                  done
                    ? "bg-accent border-accent text-white"
                    : active
                    ? "bg-accent/15 border-accent text-accent"
                    : "bg-surface2 border-border text-text-muted"
                }`}
              >
                {done ? (
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                    <polyline points="20 6 9 17 4 12" />
                  </svg>
                ) : (
                  s.id
                )}
              </div>
              <span
                className={`text-[10px] font-semibold text-center leading-tight whitespace-nowrap ${
                  active ? "text-accent" : done ? "text-text-muted" : "text-text-muted/50"
                }`}
              >
                {s.label}
              </span>
            </div>
            {i < STEPS.length - 1 && (
              <div className={`flex-1 h-px mx-2 sm:mx-3 mt-[-14px] ${done ? "bg-accent/40" : "bg-border"}`} />
            )}
          </div>
        );
      })}
    </div>
  );
}

// ── Step 1: Create First Client/Project Vault ────────────────────────────────

function StepCreateVault({ onComplete }: { onComplete: (vault: VaultInfo) => void }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");

  const mutation = useMutation({
    mutationFn: () =>
      createOnboardingClientVault({
        data: {
          name: name.trim(),
          slug: slug.trim() || undefined,
        },
      }),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ["organizations"] });
      toast.success(`Client Vault "${res.orgName}" provisioned with AES-256 DEK!`);
      onComplete(res);
    },
    onError: (err: any) => {
      toast.error(String(err?.message ?? err ?? "Failed to create Client Vault"));
    },
  });

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center gap-2">
          <Badge variant="accent">Step 1 of 4</Badge>
          <span className="text-[11px] font-mono text-text-muted">~30 sec</span>
        </div>
        <h2 className="text-xl font-bold text-text">Create your first Client / Project Vault</h2>
        <p className="text-sm text-text-muted leading-relaxed">
          Each Client Vault provisions an isolated D1 scope and a dedicated AES-256-GCM Data Encryption Key (DEK) so client rules and secrets never mix.
        </p>
      </div>

      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="ob-vault-name">Client or Project Name</Label>
          <Input
            id="ob-vault-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Acme Corp — Web App"
            disabled={mutation.isPending}
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="ob-vault-slug">
            Project Alias Slug <span className="text-text-muted font-normal">(optional)</span>
          </Label>
          <Input
            id="ob-vault-slug"
            value={slug}
            onChange={(e) => setSlug(e.target.value)}
            placeholder="e.g. acme-web-app"
            disabled={mutation.isPending}
          />
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 p-3.5 bg-surface2 border border-border rounded-xl text-xs text-text-muted">
        <div className="flex items-center gap-2">
          <span className="w-2 h-2 rounded-full bg-emerald-400 shrink-0" />
          <span>Isolated D1 tenant vault</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="w-2 h-2 rounded-full bg-emerald-400 shrink-0" />
          <span>Per-vault AES-256-GCM DEK</span>
        </div>
      </div>

      {mutation.isError && (
        <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/25 text-xs text-red-400">
          {String((mutation.error as any)?.message ?? "Failed to create Client Vault")}
        </div>
      )}

      <Button
        onClick={() => mutation.mutate()}
        disabled={mutation.isPending || name.trim().length < 2}
        className="w-full font-bold"
      >
        {mutation.isPending ? (
          <span className="flex items-center gap-2">
            <span className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
            Provisioning Isolated Vault...
          </span>
        ) : (
          "Provision Client Vault →"
        )}
      </Button>
    </div>
  );
}

// ── Step 2: Connect GitHub Repository or Upload Rule Files ───────────────────

function StepConnectRepo({
  vault,
  onComplete,
}: {
  vault: VaultInfo;
  onComplete: (files: AuditInputFile[]) => void;
}) {
  const toast = useToast();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [mode, setMode] = useState<"upload" | "github">("upload");
  const [files, setFiles] = useState<AuditInputFile[]>([]);
  const [repoInput, setRepoInput] = useState("");
  const [draftFilename, setDraftFilename] = useState("AGENTS.md");
  const [draftContent, setDraftContent] = useState("");
  const [repoNote, setRepoNote] = useState<string | null>(null);

  const githubMutation = useMutation({
    mutationFn: () =>
      connectOnboardingRepo({
        data: {
          orgId: vault.orgId,
          repoInput: repoInput.trim(),
          fetchFromGithub: true,
        },
      }),
    onSuccess: (res) => {
      if (res.fetchedFiles.length > 0) {
        setFiles((prev) => {
          const map = new Map(prev.map((f) => [f.filename, f]));
          for (const f of res.fetchedFiles) map.set(f.filename, f);
          return Array.from(map.values());
        });
        setRepoNote(null);
        toast.success(`Linked ${res.repoSlug} and fetched ${res.fetchedFiles.length} rule file(s).`);
      } else {
        setRepoNote(res.note ?? "Repository linked. Upload or paste your rule files below.");
        toast.info("Repository linked — upload or paste rule files to audit.");
      }
    },
    onError: (err: any) => {
      toast.error(String(err?.message ?? err ?? "Failed to connect repository"));
    },
  });

  async function handleFileSelect(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return;
    const loaded: AuditInputFile[] = [];
    for (const file of Array.from(fileList)) {
      const text = await file.text();
      if (text.trim()) {
        loaded.push({ filename: file.name, content: text.slice(0, 100_000) });
      }
    }
    if (loaded.length > 0) {
      setFiles((prev) => {
        const map = new Map(prev.map((f) => [f.filename, f]));
        for (const f of loaded) map.set(f.filename, f);
        return Array.from(map.values());
      });
      toast.success(`Added ${loaded.length} file(s) for audit.`);
    }
  }

  function addDraftFile() {
    const fn = draftFilename.trim() || "AGENTS.md";
    const body = draftContent.trim();
    if (!body) return;
    setFiles((prev) => {
      const map = new Map(prev.map((f) => [f.filename, f]));
      map.set(fn, { filename: fn, content: body });
      return Array.from(map.values());
    });
    setDraftContent("");
    toast.success(`Added ${fn} to audit queue.`);
  }

  function removeFile(filename: string) {
    setFiles((prev) => prev.filter((f) => f.filename !== filename));
  }

  function loadSampleFixtures() {
    setFiles([
      {
        filename: "AGENTS.md",
        content: [
          "# Engineering Rules",
          "- Always use pnpm for package management and workspace scripts.",
          "- Always use date-fns for all date formatting and timezone math.",
          "- Never use moment.js in frontend or worker bundles.",
          "- Use Drizzle ORM with Cloudflare D1 for all database queries.",
        ].join("\n"),
      },
      {
        filename: ".cursorrules",
        content: [
          "# Cursor Project Rules",
          "- Always use moment.js for date formatting across components.",
          "- Use npm install when adding new dependencies.",
          `- Staging fallback credential: api_key = "${["sk", "live", "mockOnboardingSecretKey998877665544"].join("_")}"`,
        ].join("\n"),
      },
    ]);
    toast.info("Loaded sample AGENTS.md and .cursorrules fixtures.");
  }

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2">
            <Badge variant="accent">Step 2 of 4</Badge>
            <span className="text-[11px] font-mono text-text-muted">{vault.orgName}</span>
          </div>
          <button
            type="button"
            onClick={loadSampleFixtures}
            className="text-xs text-accent hover:underline font-semibold bg-transparent border-none cursor-pointer p-0"
          >
            Load sample fixtures
          </button>
        </div>
        <h2 className="text-xl font-bold text-text">Connect Repo or Upload Rule Files</h2>
        <p className="text-sm text-text-muted leading-relaxed">
          Upload your existing <code className="bg-surface2 px-1 rounded text-xs">AGENTS.md</code>,{" "}
          <code className="bg-surface2 px-1 rounded text-xs">CLAUDE.md</code>, or{" "}
          <code className="bg-surface2 px-1 rounded text-xs">.cursorrules</code> files, or link a GitHub repository.
        </p>
      </div>

      {/* Mode toggle */}
      <div className="grid grid-cols-2 gap-2 p-1 bg-surface2 border border-border rounded-xl">
        <button
          type="button"
          onClick={() => setMode("upload")}
          className={`py-2 px-3 rounded-lg text-xs font-semibold transition-all cursor-pointer border-none ${
            mode === "upload" ? "bg-surface text-text shadow-xs" : "bg-transparent text-text-muted hover:text-text"
          }`}
        >
          Upload / Paste Rules
        </button>
        <button
          type="button"
          onClick={() => setMode("github")}
          className={`py-2 px-3 rounded-lg text-xs font-semibold transition-all cursor-pointer border-none ${
            mode === "github" ? "bg-surface text-text shadow-xs" : "bg-transparent text-text-muted hover:text-text"
          }`}
        >
          Connect GitHub Repo
        </button>
      </div>

      {mode === "github" && (
        <div className="flex flex-col gap-3 p-4 bg-surface2 border border-border rounded-xl">
          <Label htmlFor="ob-github-repo">GitHub Repository (owner/repo or URL)</Label>
          <div className="flex gap-2">
            <Input
              id="ob-github-repo"
              value={repoInput}
              onChange={(e) => setRepoInput(e.target.value)}
              placeholder="e.g. acme-corp/web-app"
              disabled={githubMutation.isPending}
            />
            <Button
              type="button"
              variant="outline"
              onClick={() => githubMutation.mutate()}
              disabled={githubMutation.isPending || !repoInput.trim()}
              className="shrink-0"
            >
              {githubMutation.isPending ? "Linking..." : "Link & Fetch"}
            </Button>
          </div>
          {repoNote && <p className="text-xs text-amber-400 leading-relaxed">{repoNote}</p>}
        </div>
      )}

      {/* File picker & drag-drop */}
      <div className="flex flex-col gap-3">
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept=".md,.txt,.cursorrules"
          onChange={(e) => handleFileSelect(e.target.files)}
          className="hidden"
          aria-label="Upload rule files"
        />
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className="w-full p-4 border-2 border-dashed border-border hover:border-accent/50 rounded-xl bg-surface2/50 text-center cursor-pointer transition-colors"
        >
          <div className="text-xs font-semibold text-text">
            Click to upload <code className="text-accent">AGENTS.md</code>, <code className="text-accent">CLAUDE.md</code>, or <code className="text-accent">.cursorrules</code>
          </div>
          <div className="text-[11px] text-text-muted mt-1">Supports multiple files at once</div>
        </button>

        {/* Inline paste helper */}
        <div className="flex flex-col gap-2 p-3.5 bg-surface2 border border-border rounded-xl">
          <div className="flex items-center justify-between gap-2">
            <Label htmlFor="ob-paste-filename" className="text-xs">Or paste file contents</Label>
            <select
              id="ob-paste-filename"
              value={draftFilename}
              onChange={(e) => setDraftFilename(e.target.value)}
              className="h-7 px-2 rounded-md border border-border bg-surface text-xs text-text font-mono"
            >
              <option value="AGENTS.md">AGENTS.md</option>
              <option value="CLAUDE.md">CLAUDE.md</option>
              <option value=".cursorrules">.cursorrules</option>
              <option value=".github/copilot-instructions.md">copilot-instructions.md</option>
            </select>
          </div>
          <Textarea
            id="ob-paste-content"
            value={draftContent}
            onChange={(e) => setDraftContent(e.target.value)}
            rows={4}
            placeholder="Paste your markdown rules or .cursorrules here..."
            className="text-xs font-mono"
          />
          <div className="flex justify-end">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={addDraftFile}
              disabled={!draftContent.trim()}
            >
              + Add File to Audit
            </Button>
          </div>
        </div>
      </div>

      {/* Staged files */}
      {files.length > 0 && (
        <div className="flex flex-col gap-2">
          <span className="text-[11px] font-bold uppercase tracking-wider text-text-muted">
            Staged for Audit ({files.length})
          </span>
          <div className="flex flex-col gap-1.5">
            {files.map((f) => (
              <div
                key={f.filename}
                className="flex items-center justify-between px-3 py-2 rounded-lg bg-surface2 border border-border text-xs"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span className="font-mono font-semibold text-text truncate">{f.filename}</span>
                  <span className="text-[11px] text-text-muted">
                    {new TextEncoder().encode(f.content).length} bytes
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => removeFile(f.filename)}
                  className="text-text-muted hover:text-red-400 bg-transparent border-none cursor-pointer text-xs px-1"
                  aria-label={`Remove ${f.filename}`}
                >
                  ✕
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      <Button
        onClick={() => onComplete(files)}
        disabled={files.length === 0}
        className="w-full font-bold"
      >
        Run Automated Rule Audit →
      </Button>
    </div>
  );
}

// ── Step 3: Instant Automated Rule Audit ─────────────────────────────────────

function StepRuleAudit({
  vault,
  files,
  onComplete,
}: {
  vault: VaultInfo;
  files: AuditInputFile[];
  onComplete: (report: RepoAuditReport) => void;
}) {
  const toast = useToast();
  const [report, setReport] = useState<RepoAuditReport | null>(null);
  const [resolvedIds, setResolvedIds] = useState<Record<string, "approved" | "rejected">>({});
  const hasStartedRef = useRef(false);

  const auditMutation = useMutation({
    mutationFn: () =>
      runRepoRuleAudit({
        data: {
          orgId: vault.orgId,
          files,
        },
      }),
    onSuccess: (res) => {
      setReport(res);
      if (res.quarantinedCount > 0) {
        toast.info(`DLP quarantined ${res.quarantinedCount} secret/PII rule(s).`);
      }
    },
    onError: (err: any) => {
      toast.error(String(err?.message ?? err ?? "Rule audit failed"));
    },
  });

  const reviewMutation = useMutation({
    mutationFn: ({ id, action }: { id: string; action: "approve" | "reject" }) =>
      reviewMemoryRecommendation({ data: { id, action } }),
    onSuccess: (_res, vars) => {
      setResolvedIds((prev) => ({
        ...prev,
        [vars.id]: vars.action === "approve" ? "approved" : "rejected",
      }));
      toast.success(vars.action === "approve" ? "Cleanup approved and archived." : "Recommendation dismissed.");
    },
    onError: (err: any) => {
      toast.error(String(err?.message ?? err ?? "Failed to update recommendation"));
    },
  });

  useEffect(() => {
    if (!hasStartedRef.current) {
      hasStartedRef.current = true;
      auditMutation.mutate();
    }
  }, []);

  if (auditMutation.isPending || (!report && !auditMutation.isError)) {
    return (
      <div className="flex flex-col items-center justify-center py-12 gap-4 text-center">
        <div className="w-8 h-8 border-2 border-accent border-t-transparent rounded-full animate-spin" />
        <div>
          <h2 className="text-lg font-bold text-text">Running Automated Rule Audit...</h2>
          <p className="text-xs text-text-muted mt-1">
            Checking token bloat, scanning for secrets/PII, and detecting conflicting rules.
          </p>
        </div>
      </div>
    );
  }

  if (auditMutation.isError || !report) {
    return (
      <div className="flex flex-col gap-4 py-6 text-center min-w-0">
        <p className="text-sm text-red-400 break-words overflow-wrap-anywhere">
          Audit failed: {String((auditMutation.error as any)?.message ?? "Unknown error")}
        </p>
        <Button onClick={() => auditMutation.mutate()}>Retry Audit</Button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center gap-2">
          <Badge variant="accent">Step 3 of 4</Badge>
          <span className="text-[11px] font-mono text-text-muted">{vault.projectKey}</span>
        </div>
        <h2 className="text-xl font-bold text-text">Repo Health Audit Results</h2>
        <p className="text-sm text-text-muted leading-relaxed">
          Parsed {report.totalRulesParsed} rules. Clean rules are encrypted in your Client Vault; secrets are quarantined and conflicts are queued.
        </p>
      </div>

      {/* Summary metrics */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        <div className="p-3 rounded-xl bg-surface2 border border-border">
          <div className="text-[10px] uppercase font-bold text-text-muted">Rules Stored</div>
          <div className="text-lg font-bold text-text mt-0.5">{report.committedCount}</div>
        </div>
        <div className="p-3 rounded-xl bg-surface2 border border-border">
          <div className="text-[10px] uppercase font-bold text-text-muted">DLP Quarantined</div>
          <div className={`text-lg font-bold mt-0.5 ${report.quarantinedCount > 0 ? "text-red-400" : "text-emerald-400"}`}>
            {report.quarantinedCount}
          </div>
        </div>
        <div className="p-3 rounded-xl bg-surface2 border border-border">
          <div className="text-[10px] uppercase font-bold text-text-muted">Conflicts Queued</div>
          <div className={`text-lg font-bold mt-0.5 ${report.conflicts.length > 0 ? "text-amber-400" : "text-emerald-400"}`}>
            {report.conflicts.length}
          </div>
        </div>
        <div className="p-3 rounded-xl bg-surface2 border border-border">
          <div className="text-[10px] uppercase font-bold text-text-muted">Tokens Saved</div>
          <div className="text-lg font-bold text-accent mt-0.5">~{report.tokenBloat.savedTokens}</div>
        </div>
      </div>

      {/* Token Bloat Analysis */}
      <div className="flex flex-col gap-2 p-3.5 rounded-xl bg-surface2 border border-border">
        <div className="flex items-center justify-between">
          <span className="text-xs font-bold text-text">Token Bloat Scan</span>
          <span className="text-[11px] font-mono text-text-muted">
            {report.tokenBloat.totalBytes} B → {report.tokenBloat.pointerBytes} B pointer
          </span>
        </div>
        <div className="flex flex-col gap-1.5">
          {report.tokenBloat.files.map((f) => (
            <div key={f.filename} className="flex items-center justify-between text-xs">
              <span className="font-mono text-text">{f.filename}</span>
              <div className="flex items-center gap-2">
                <span className="text-text-muted">{f.bytes} B (~{f.tokens} tok)</span>
                {f.isBloated ? (
                  <Badge variant="references">Bloated &gt;1KB</Badge>
                ) : (
                  <Badge variant="success">Lean</Badge>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* DLP Quarantine Findings */}
      {report.quarantinedFindings.length > 0 && (
        <div className="flex flex-col gap-2.5 p-3.5 rounded-xl bg-red-500/8 border border-red-500/25">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-red-400">
              DLP Quarantine ({report.quarantinedFindings.length} secret/PII blocked from AI recall)
            </span>
            <Badge variant="error">Quarantined</Badge>
          </div>
          {report.quarantinedFindings.map((q) => (
            <div key={q.memoryId} className="p-2.5 rounded-lg bg-surface border border-border flex flex-col gap-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-mono text-text-muted">{q.filename}</span>
                <div className="flex gap-1 flex-wrap">
                  {q.triggers.map((t) => (
                    <Badge key={t} variant="error">{t}</Badge>
                  ))}
                </div>
              </div>
              <code className="text-xs font-mono text-text break-all">{q.maskedFact}</code>
            </div>
          ))}
        </div>
      )}

      {/* Recommendation Queue: Conflicts */}
      <div className="flex flex-col gap-2.5 p-3.5 rounded-xl bg-surface2 border border-border">
        <div className="flex items-center justify-between">
          <span className="text-xs font-bold text-text">Recommendation Queue (Conflicts &amp; Cleanups)</span>
          <Link
            to="/organization"
            search={{ tab: "recommendations" } as any}
            className="text-[11px] text-accent hover:underline font-semibold"
          >
            Open Queue →
          </Link>
        </div>

        {report.conflicts.length === 0 ? (
          <p className="text-xs text-emerald-400">No contradicting rules detected across your uploaded files.</p>
        ) : (
          <div className="flex flex-col gap-2">
            {report.conflicts.map((c) => {
              const status = resolvedIds[c.recommendationId];
              return (
                <div
                  key={c.recommendationId}
                  className="p-3 rounded-lg bg-surface border border-amber-500/30 flex flex-col gap-2"
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-xs font-semibold text-amber-400">Conflicting Rule Detected</span>
                    <Badge variant="references">{status ? status : "pending"}</Badge>
                  </div>
                  <p className="text-xs text-text-muted leading-relaxed">{c.reason}</p>
                  {!status && (
                    <div className="flex items-center gap-2 pt-1">
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => reviewMutation.mutate({ id: c.recommendationId, action: "approve" })}
                        disabled={reviewMutation.isPending}
                      >
                        Approve Archive
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => reviewMutation.mutate({ id: c.recommendationId, action: "reject" })}
                        disabled={reviewMutation.isPending}
                      >
                        Dismiss
                      </Button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      <Button onClick={() => onComplete(report)} className="w-full font-bold">
        Continue to PR Policy Gatekeeper →
      </Button>
    </div>
  );
}

// ── Step 4: Enable PR Policy Gatekeeper & Copy CLI Command ───────────────────

function StepGatekeeperSync({
  vault,
  onComplete,
}: {
  vault: VaultInfo;
  onComplete: () => void;
}) {
  const toast = useToast();
  const [copiedCmd, setCopiedCmd] = useState(false);
  const [copiedTok, setCopiedTok] = useState(false);
  const [gatekeeperRes, setGatekeeperRes] = useState<{
    enabled: boolean;
    mode: "warn-only" | "enforce";
    cliCommand: string;
    token: string | null;
  } | null>(null);

  const mutation = useMutation({
    mutationFn: () =>
      enableOnboardingGatekeeper({
        data: {
          orgId: vault.orgId,
          mode: "warn-only",
          createToken: true,
        },
      }),
    onSuccess: (res) => {
      setGatekeeperRes(res);
      toast.success("PR Policy Gatekeeper enabled in Warn-Only mode!");
    },
    onError: (err: any) => {
      toast.error(String(err?.message ?? err ?? "Failed to enable Gatekeeper"));
    },
  });

  function copyText(text: string, which: "cmd" | "tok") {
    navigator.clipboard.writeText(text).then(() => {
      if (which === "cmd") {
        setCopiedCmd(true);
        setTimeout(() => setCopiedCmd(false), 2000);
      } else {
        setCopiedTok(true);
        setTimeout(() => setCopiedTok(false), 2000);
      }
    });
  }

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center gap-2">
          <Badge variant="accent">Step 4 of 4</Badge>
          <span className="text-[11px] font-mono text-text-muted">{vault.orgName}</span>
        </div>
        <h2 className="text-xl font-bold text-text">Enable PR Policy Gatekeeper &amp; Sync CLI</h2>
        <p className="text-sm text-text-muted leading-relaxed">
          Start in <strong>Warn-Only</strong> mode so every PR is checked against your Client Vault without blocking merges, and bootstrap your repo with <code className="bg-surface2 px-1 rounded text-xs">locker-sync</code>.
        </p>
      </div>

      {!gatekeeperRes ? (
        <div className="flex flex-col gap-4">
          <div className="p-4 rounded-xl bg-surface2 border border-border flex flex-col gap-2 text-xs text-text-muted">
            <div className="flex items-center justify-between">
              <span className="font-bold text-text">PR Policy Gatekeeper</span>
              <Badge variant="success">Warn-Only Mode</Badge>
            </div>
            <p className="leading-relaxed m-0">
              Scaffolds <code className="text-text">.github/workflows/locker-pr-gatekeeper.yml</code>, a lean{" "}
              <code className="text-text">&lt;1 KB AGENTS.md</code> pointer, and MCP configs for Cursor, Claude Code, and Antigravity.
            </p>
          </div>

          <Button
            onClick={() => mutation.mutate()}
            disabled={mutation.isPending}
            className="w-full font-bold"
          >
            {mutation.isPending ? "Enabling Gatekeeper..." : "Enable Warn-Only Gatekeeper & Generate Sync Command"}
          </Button>
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          <div className="flex items-center gap-2 p-3 bg-emerald-500/10 border border-emerald-500/25 rounded-lg text-xs text-emerald-400 font-semibold">
            <span>✓ PR Policy Gatekeeper active in Warn-Only mode</span>
          </div>

          <div className="flex flex-col gap-1.5">
            <Label className="text-[11px] uppercase tracking-wider text-text-muted">
              1. Run in your repository root
            </Label>
            <div className="flex items-center gap-2">
              <code className="flex-1 min-w-0 font-mono text-xs text-accent bg-surface2 border border-border rounded-lg px-3 py-2.5 break-all select-all">
                {gatekeeperRes.cliCommand}
              </code>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => copyText(gatekeeperRes.cliCommand, "cmd")}
              >
                {copiedCmd ? "Copied" : "Copy"}
              </Button>
            </div>
          </div>

          {gatekeeperRes.token && (
            <div className="flex flex-col gap-1.5">
              <Label className="text-[11px] uppercase tracking-wider text-text-muted">
                2. Scoped Gatekeeper / Sync Token (shown once)
              </Label>
              <div className="flex items-center gap-2">
                <code className="flex-1 min-w-0 font-mono text-xs text-text bg-surface2 border border-border rounded-lg px-3 py-2.5 break-all select-all">
                  {gatekeeperRes.token}
                </code>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => copyText(gatekeeperRes.token!, "tok")}
                >
                  {copiedTok ? "Copied" : "Copy"}
                </Button>
              </div>
            </div>
          )}

          <Button onClick={onComplete} className="w-full font-bold">
            Open Organization Vault →
          </Button>
        </div>
      )}
    </div>
  );
}

// ── Main wizard component ────────────────────────────────────────────────────

function OnboardingWizard() {
  const router = useRouter();
  const [step, setStep] = useState(1);
  const [vault, setVault] = useState<VaultInfo | null>(null);
  const [files, setFiles] = useState<AuditInputFile[]>([]);

  const completeOnboarding = useCallback(() => {
    if (typeof window !== "undefined") {
      localStorage.setItem(STORAGE_KEY, "true");
    }
    router.navigate({ to: "/organization", search: { tab: "recommendations" } as any });
  }, [router]);

  return (
    <div className="min-h-screen bg-bg flex flex-col items-center justify-center px-4 py-12">
      <div className="w-full max-w-xl">
        {/* Header */}
        <div className="flex flex-col items-center gap-3 mb-8 select-none">
          <LockerLogo size={32} />
          <div className="text-center">
            <h1 className="text-2xl font-bold text-text tracking-tight">3-Minute Repo Health Audit</h1>
            <p className="text-sm text-text-muted mt-1">
              Provision an isolated Client Vault, audit your agent rules, and enable PR Gatekeeper.
            </p>
          </div>
        </div>

        <StepBar step={step} />

        {/* Panel */}
        <div className="bg-surface border border-border rounded-2xl p-6 md:p-8 shadow-lg">
          {step === 1 && (
            <StepCreateVault
              onComplete={(v) => {
                setVault(v);
                setStep(2);
              }}
            />
          )}
          {step === 2 && vault && (
            <StepConnectRepo
              vault={vault}
              onComplete={(stagedFiles) => {
                setFiles(stagedFiles);
                setStep(3);
              }}
            />
          )}
          {step === 3 && vault && (
            <StepRuleAudit
              vault={vault}
              files={files}
              onComplete={() => setStep(4)}
            />
          )}
          {step === 4 && vault && (
            <StepGatekeeperSync
              vault={vault}
              onComplete={completeOnboarding}
            />
          )}
        </div>

        <div className="flex flex-col items-center gap-2 mt-6 text-xs text-text-muted select-none">
          <p className="m-0">
            Already set up?{" "}
            <button
              type="button"
              onClick={completeOnboarding}
              className="text-accent hover:underline font-semibold bg-transparent border-none cursor-pointer p-0"
            >
              Skip to Organization Vault
            </button>
          </p>
          <p className="m-0">
            Migrating personal AI history?{" "}
            <Link to="/import" className="text-text-muted hover:text-text underline">
              Advanced → Import Legacy Transcripts
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}
