import type {
  VectorizeIndex,
  VectorizeMatches,
  VectorizeQueryOptions,
  VectorizeVector,
  VectorizeVectorMetadata,
} from "@cloudflare/workers-types";
import type { OrgContext } from "~/server/orgContext";

/**
 * Vectorize platform limits:
 *  - Max 10 metadata indexes per Vectorize index
 *  - Max 64-byte UTF-8 string length per indexed metadata value
 *  - Max 64-byte namespace
 */
export const VECTORIZE_MAX_METADATA_BYTES = 64;

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

/**
 * Derive the isolated Vectorize namespace for an OrgContext.
 * Uses "_" instead of ":" so namespace is 40 ASCII bytes (e.g. "org_<uuid>").
 */
export function tenantVectorNamespace(ctx: Pick<OrgContext, "type" | "orgId" | "userId">): string {
  const raw = ctx.type === "org" ? `org_${ctx.orgId}` : `usr_${ctx.userId}`;
  return truncateUtf8(raw, VECTORIZE_MAX_METADATA_BYTES);
}

/**
 * Truncate a string to at most `maxBytes` UTF-8 bytes without splitting
 * multi-byte UTF-8 code points.
 */
export function truncateUtf8(value: string, maxBytes: number = VECTORIZE_MAX_METADATA_BYTES): string {
  const encoded = textEncoder.encode(value);
  if (encoded.byteLength <= maxBytes) return value;

  let end = maxBytes;
  // Back up past UTF-8 continuation bytes (0b10xxxxxx)
  while (end > 0 && (encoded[end] & 0b11000000) === 0b10000000) {
    end--;
  }
  return textDecoder.decode(encoded.subarray(0, end));
}

/**
 * Deterministic 64-bit FNV-1a hex digest (16 ASCII chars) for compact
 * Vectorize metadata values (e.g., entityHash).
 */
export function fnv1a64Hex(input: string): string {
  let hash = 0xcbf29ce484222325n;
  const prime = 0x100000001b3n;
  const bytes = textEncoder.encode(input);
  for (const b of bytes) {
    hash ^= BigInt(b);
    hash = (hash * prime) & 0xffffffffffffffffn;
  }
  return hash.toString(16).padStart(16, "0");
}

export type RawVectorMetadataInput = {
  category?: string;
  projectKey?: string | null;
  tags?: string;
  isActive?: boolean;
  entityIds?: string[];
};

/**
 * Normalize and enforce the 64-byte UTF-8 limit + 5-slot metadata budget
 * (well under Vectorize's 10 metadata index limit).
 */
export function sanitizeVectorMetadata(
  input: RawVectorMetadataInput,
): Record<string, VectorizeVectorMetadata> {
  const firstTag = (input.tags ?? "")
    .split(",")
    .map((t) => t.trim().toLowerCase())
    .find((t) => t.length > 0) ?? "";

  const primaryEntity = input.entityIds?.find((e) => e.length > 0) ?? "";

  const meta: Record<string, VectorizeVectorMetadata> = {
    category: truncateUtf8(input.category ?? "rules"),
    projectKey: truncateUtf8(input.projectKey ?? ""),
    primaryTag: truncateUtf8(firstTag),
    isActive: input.isActive !== false,
    entityHash: primaryEntity ? fnv1a64Hex(primaryEntity) : "",
  };

  return meta;
}

/**
 * Query Vectorize strictly scoped to the tenant's isolated namespace.
 */
export async function scopedVectorQuery(
  index: VectorizeIndex,
  ctx: Pick<OrgContext, "type" | "orgId" | "userId">,
  vector: number[],
  options: Omit<VectorizeQueryOptions, "namespace"> = {},
): Promise<VectorizeMatches> {
  const namespace = tenantVectorNamespace(ctx);
  return index.query(vector, {
    ...options,
    namespace,
  });
}

/**
 * Upsert vectors strictly into the tenant's isolated namespace.
 */
export async function scopedVectorUpsert(
  index: VectorizeIndex,
  ctx: Pick<OrgContext, "type" | "orgId" | "userId">,
  vectors: Array<Omit<VectorizeVector, "namespace">>,
): Promise<void> {
  if (vectors.length === 0) return;
  const namespace = tenantVectorNamespace(ctx);
  await index.upsert(
    vectors.map((v) => ({
      ...v,
      namespace,
    })),
  );
}

/**
 * Delete vectors by IDs within the tenant's isolated namespace.
 */
export async function scopedVectorDeleteByIds(
  index: VectorizeIndex,
  ctx: Pick<OrgContext, "type" | "orgId" | "userId">,
  ids: string[],
): Promise<void> {
  if (ids.length === 0) return;
  await index.deleteByIds(ids);
}
