import { and, eq, gt, lt, or, type SQL } from "drizzle-orm";
import type { SQLiteColumn } from "drizzle-orm/sqlite-core";

/**
 * Cloudflare D1 enforces a maximum of 100 bound parameters per SQL statement.
 * We cap every IN(...) list and multi-row INSERT at 90 bound parameters.
 */
export const D1_IN_CHUNK_SIZE = 90;
export const D1_EXPORT_BATCH_SIZE = 500;

export function chunkArray<T>(items: T[], size: number = D1_IN_CHUNK_SIZE): T[][] {
  if (items.length === 0) return [];
  const safeSize = Math.max(1, Math.min(size, D1_IN_CHUNK_SIZE));
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += safeSize) {
    chunks.push(items.slice(i, i + safeSize));
  }
  return chunks;
}

/**
 * Execute a SELECT ... WHERE col IN (...) safely across any number of IDs
 * without ever exceeding D1's 100-bound-parameter limit.
 */
export async function chunkedInSelect<T>(
  ids: string[],
  queryChunk: (chunk: string[]) => Promise<T[]>,
  chunkSize: number = D1_IN_CHUNK_SIZE,
): Promise<T[]> {
  if (ids.length === 0) return [];
  const unique = [...new Set(ids)];
  const results: T[] = [];
  for (const chunk of chunkArray(unique, chunkSize)) {
    const rows = await queryChunk(chunk);
    results.push(...rows);
  }
  return results;
}

/**
 * Execute a multi-row INSERT in chunks whose total bound parameters
 * (`rows.length * columnsPerRow`) never exceed `D1_IN_CHUNK_SIZE` (90).
 */
export async function chunkedBatchInsert<T>(
  rows: T[],
  columnsPerRow: number,
  insertChunk: (chunk: T[]) => Promise<void>,
): Promise<void> {
  if (rows.length === 0) return;
  const maxRows = Math.max(1, Math.floor(D1_IN_CHUNK_SIZE / Math.max(1, columnsPerRow)));
  for (let i = 0; i < rows.length; i += maxRows) {
    await insertChunk(rows.slice(i, i + maxRows));
  }
}

// ── Keyset Pagination Cursors ────────────────────────────────────────────────

export type KeysetCursor = {
  ts: number;
  id: string;
};

export function encodeKeysetCursor(cursor: KeysetCursor): string {
  const json = JSON.stringify({ ts: cursor.ts, id: cursor.id });
  const bytes = new TextEncoder().encode(json);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function decodeKeysetCursor(token: string | null | undefined): KeysetCursor | null {
  if (!token) return null;
  try {
    const b64 = token.replace(/-/g, "+").replace(/_/g, "/");
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const parsed = JSON.parse(new TextDecoder().decode(bytes)) as Partial<KeysetCursor>;
    if (typeof parsed.ts === "number" && Number.isFinite(parsed.ts) && typeof parsed.id === "string" && parsed.id.length > 0) {
      return { ts: parsed.ts, id: parsed.id };
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Composite descending keyset predicate:
 * `(timestamp < cursor.ts) OR (timestamp = cursor.ts AND id < cursor.id)`
 */
export function keysetDescPredicate(
  tsCol: SQLiteColumn,
  idCol: SQLiteColumn,
  cursor: KeysetCursor,
): SQL {
  return or(
    lt(tsCol, cursor.ts),
    and(eq(tsCol, cursor.ts), lt(idCol, cursor.id)),
  ) as SQL;
}

/**
 * Simple ascending ID keyset predicate: `id > afterId`
 * Used for deterministic full-table keyset exports (`WHERE id > ? ORDER BY id LIMIT ?`).
 */
export function keysetAscIdPredicate(idCol: SQLiteColumn, afterId: string): SQL {
  return gt(idCol, afterId);
}
