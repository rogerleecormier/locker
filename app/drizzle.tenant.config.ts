import { defineConfig } from "drizzle-kit";

export default defineConfig({
  schema: "./src/db/tenantSchema.ts",
  out: "./drizzle/migrations/tenant",
  dialect: "sqlite",
  driver: "d1-http",
  dbCredentials: {
    accountId: process.env.CLOUDFLARE_ACCOUNT_ID ?? "",
    databaseId: process.env.CLOUDFLARE_TENANT_DATABASE_ID ?? "",
    token: process.env.CLOUDFLARE_D1_TOKEN ?? "",
  },
});
