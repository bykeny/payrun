import { describe, expect, it } from "vitest";
import { canonicalizeJson, hashIdempotentPayload } from "./idempotency";

describe("idempotency hashing", () => {
  it("produces identical hashes regardless of object key order", () => {
    const a = hashIdempotentPayload({ version: 3, comment: "ok" });
    const b = hashIdempotentPayload({ comment: "ok", version: 3 });

    expect(a).toBe(b);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
  });

  it("ignores undefined object keys during canonicalization", () => {
    expect(canonicalizeJson({ a: 1, b: undefined })).toBe('{"a":1}');
  });

  it("produces distinct hashes for different payloads", () => {
    const h1 = hashIdempotentPayload({ version: 3, comment: null });
    const h2 = hashIdempotentPayload({ version: 4, comment: null });
    const h3 = hashIdempotentPayload({ version: 3, comment: "different" });

    expect(h1).not.toBe(h2);
    expect(h1).not.toBe(h3);
    expect(h2).not.toBe(h3);
  });
});
