import { describe, it, expect } from "vitest";
import {
  D1_IN_CHUNK_SIZE,
  chunkArray,
  chunkedInSelect,
  chunkedBatchInsert,
  encodeKeysetCursor,
  decodeKeysetCursor,
} from "~/server/d1Utils";

describe("d1Utils — Chunking (<100 bound params) & Keyset Cursors", () => {
  it("chunks large ID lists into <= 90 bound parameters per query", async () => {
    const ids = Array.from({ length: 250 }, (_, i) => `id-${i}`);
    const chunkSizes: number[] = [];

    const results = await chunkedInSelect(ids, async (chunk) => {
      chunkSizes.push(chunk.length);
      return chunk.map((id) => ({ id }));
    });

    expect(results).toHaveLength(250);
    expect(chunkSizes).toEqual([90, 90, 70]);
    for (const size of chunkSizes) {
      expect(size).toBeLessThanOrEqual(D1_IN_CHUNK_SIZE);
      expect(size).toBeLessThan(100);
    }
  });

  it("deduplicates IDs before chunking", async () => {
    const ids = ["a", "b", "a", "c", "b"];
    const results = await chunkedInSelect(ids, async (chunk) => chunk);
    expect(results).toEqual(["a", "b", "c"]);
  });

  it("chunks multi-row inserts so rows * columnsPerRow stays under 90 bound params", async () => {
    const rows = Array.from({ length: 50 }, (_, i) => ({ a: i, b: i, c: i, d: i, e: i }));
    const batchCounts: number[] = [];

    await chunkedBatchInsert(rows, 5, async (chunk) => {
      expect(chunk.length * 5).toBeLessThanOrEqual(D1_IN_CHUNK_SIZE);
      batchCounts.push(chunk.length);
    });

    expect(batchCounts).toEqual([18, 18, 14]);
  });

  it("clamps chunkArray size to D1_IN_CHUNK_SIZE", () => {
    const items = Array.from({ length: 200 }, (_, i) => i);
    const chunks = chunkArray(items, 500);
    expect(chunks.map((c) => c.length)).toEqual([90, 90, 20]);
  });

  it("round-trips composite (timestamp, id) keyset cursors and rejects invalid tokens", () => {
    const cursor = { ts: 1734096000123, id: "01941234-abcd-7000-8000-000000000001" };
    const encoded = encodeKeysetCursor(cursor);
    expect(decodeKeysetCursor(encoded)).toEqual(cursor);
    expect(decodeKeysetCursor(null)).toBeNull();
    expect(decodeKeysetCursor("")).toBeNull();
    expect(decodeKeysetCursor("not-valid-base64!!!")).toBeNull();
  });
});
