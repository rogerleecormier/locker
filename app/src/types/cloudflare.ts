export type ContradictionAuditMessage = {
  type?: "contradiction_audit";
  userId: string;
  newFact: string;
  embedding: number[];
  projectKey?: string | null;
};

export type WebhookExtractMessage = {
  type: "webhook_extract";
  source: "github" | "linear";
  eventType: "pr.merged" | "ticket.done";
  externalId: string;
  title: string;
  rawContent: string;
  userId: string;
  projectKey?: string | null;
};

export type PrGatekeeperMessage = {
  type: "pr_gatekeeper";
  userId: string;
  projectKey?: string | null;
  diffSummary: string;
};

export type ArchiveMessage =
  | ContradictionAuditMessage
  | WebhookExtractMessage
  | PrGatekeeperMessage;

export type SlackSummaryMessage = {
  userId: string;
  slackUserId: string;
  channelId: string;
  threadTs: string;
  messages: Array<{ user?: string; text?: string; ts: string; thread_ts?: string }>;
  triggerEmoji?: string;
};

export type CloudflareEnv = {
  DB: D1Database;
  DB_REPLICA?: D1Database;
  CONTROL_DB?: D1Database;
  D1_SHARD_01?: Fetcher;
  [shardBinding: `D1_SHARD_${string}`]: Fetcher | undefined;
  SESSION_KV: KVNamespace;
  VECTOR_INDEX: VectorizeIndex;
  AI: Ai;
  ASSETS: Fetcher;
  ENCRYPTION_KEY: string;
  BETTER_AUTH_SECRET: string;
  BETTER_AUTH_URL: string;
  EXPORT_SIGNING_KEY: string;
  ADMIN_USER_ID: string;
  CLAUDE_CLIENT_ID: string;
  CLAUDE_CLIENT_SECRET: string;
  ARCHIVE_QUEUE: Queue<ArchiveMessage>;
  SLACK_SUMMARIZER_QUEUE?: Queue<SlackSummaryMessage>;
  SE_EMAIL?: any;
  STRIPE_SECRET_KEY?: string;
  STRIPE_WEBHOOK_SECRET?: string;
  STRIPE_PRICE_TEAM_MONTHLY?: string;
  STRIPE_PRICE_TEAM_ANNUAL?: string;
  STRIPE_PRICE_SCALE_MONTHLY?: string;
  STRIPE_PRICE_SCALE_ANNUAL?: string;
  ENTERPRISE_BYOC_LICENSE?: string;
  PADDLE_WEBHOOK_SECRET?: string;
  PADDLE_CHECKOUT_URL?: string;
  GITHUB_WEBHOOK_SECRET?: string;
  LINEAR_WEBHOOK_SECRET?: string;
  SLACK_WEBHOOK_SECRET?: string;
  WORKOS_API_KEY?: string;
  WORKOS_CLIENT_ID?: string;
  WORKOS_WEBHOOK_SECRET?: string;
  DEMO_EMAIL?: string;
  DEMO_PASSWORD?: string;
  OWNER_EMAIL?: string;
  CF_API_TOKEN?: string;
  CF_ACCOUNT_ID?: string;
  RATE_LIMITER?: {
    limit: (options: { key: string }) => Promise<{ success: boolean }>;
  };
};

declare module "@tanstack/router-core" {
  interface Register {
    server: {
      requestContext: {
        cloudflare: {
          env: CloudflareEnv;
          ctx: ExecutionContext;
        };
      };
    };
  }
}
