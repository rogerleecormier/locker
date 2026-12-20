import type { CloudflareEnv } from "~/types/cloudflare";
import { handleWorkosWebhook } from "~/server/workos";

export default {
  POST: async (request: Request, { env }: { env: CloudflareEnv }) => {
    return handleWorkosWebhook(request, env);
  },
};
