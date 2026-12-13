import { defineConfig } from "drizzle-kit";

export default defineConfig({
  schema: "./src/db/controlSchema.ts",
  out: "./drizzle/migrations/control",
  dialect: "sqlite",
  driver: "d1-http",
  dbCredentials: {
    accountId: process.env.CLOUDFLARE_ACCOUNT_ID ?? "",
    databaseId: process.env.CLOUDFLARE_CONTROL_DATABASE_ID ?? process.env.CLOUDFLARE_DATABASE_ID ?? "",
    token: process.env.CLOUDFLARE_D1_TOKEN ?? "",
  },
});
