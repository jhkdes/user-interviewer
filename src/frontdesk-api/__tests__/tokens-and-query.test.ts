import { describe, expect, it } from "vitest";
import { parseIds, parseLimit, toSecond } from "../query";
import { decodeCursor, decodePageToken, encodeCursor, encodePageToken } from "../tokens";

const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");

describe("cursor and page tokens", () => {
  it("round-trip", () => {
    expect(decodeCursor(encodeCursor(0))).toBe(0);
    expect(decodeCursor(encodeCursor(42))).toBe(42);
    expect(decodePageToken(encodePageToken({ seq: 7, after: "P10" }))).toEqual({
      seq: 7,
      after: "P10",
    });
  });

  it("reject anything else, including one kind passed as the other", () => {
    for (const token of [
      "",
      "!!!",
      "a".repeat(600),
      b64({ v: 2, seq: 1 }),
      b64({ v: 1, seq: -1 }),
      b64({ v: 1, seq: 1.5 }),
      b64({ v: 1, seq: "1" }),
      b64([1]),
      b64({ v: 1, seq: 1, extra: true }),
      encodePageToken({ seq: 1, after: "P1" }),
    ]) {
      expect(decodeCursor(token), token).toBeNull();
    }
    for (const token of [
      encodeCursor(1),
      b64({ v: 1, seq: 1, after: "1" }),
      b64({ v: 1, seq: 1, after: "P0" }),
      b64({ v: 1, seq: 1, after: 3 }),
    ]) {
      expect(decodePageToken(token), token).toBeNull();
    }
  });
});

describe("parseLimit", () => {
  it("defaults, and accepts 1 to max", () => {
    expect(parseLimit(null, 25, 50)).toEqual({ ok: true, value: 25 });
    expect(parseLimit("1", 25, 50)).toEqual({ ok: true, value: 1 });
    expect(parseLimit("50", 25, 50)).toEqual({ ok: true, value: 50 });
    for (const raw of ["0", "51", "", "1.5", "-1", "1e2", " 5"]) {
      expect(parseLimit(raw, 25, 50).ok, raw).toBe(false);
    }
  });
});

describe("parseIds", () => {
  it("accepts up to 50 participant IDs, ignoring duplicates and spaces", () => {
    expect(parseIds("P1, P3,P1")).toEqual({ ok: true, value: ["P1", "P3"] });
    const fifty = Array.from({ length: 50 }, (_, i) => `P${i + 1}`);
    expect(parseIds([...fifty, "P1"].join(","))).toEqual({ ok: true, value: fifty });
    expect(parseIds([...fifty, "P51"].join(",")).ok).toBe(false);
    for (const raw of ["", ",", "P1,", "p1", "P01", "3", "P1;P2"])
      expect(parseIds(raw).ok, raw).toBe(false);
  });
});

describe("toSecond", () => {
  it("drops milliseconds", () => {
    expect(toSecond(new Date("2026-12-05T10:00:00.999Z"))).toBe("2026-12-05T10:00:00Z");
  });
});
