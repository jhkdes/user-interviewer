import { describe, expect, it } from "vitest";
import { findOccurrences, redactedTextAt, reviewProperNouns, unreplacedPeople } from "../review";

/** What `noun`'s first occurrence in `original` became in `redacted`. */
function at(original: string, redacted: string, noun: string): string {
  const [[start, end]] = findOccurrences(original, noun);
  return redactedTextAt(original, redacted, start, end);
}

describe("findOccurrences", () => {
  it("matches whole words, ignoring case", () => {
    expect(findOccurrences("Jay said jay, not Jaylen.", "Jay")).toEqual([
      [0, 3],
      [9, 12],
    ]);
  });

  it("handles names that start or end with punctuation", () => {
    expect(findOccurrences("We use C++ and .NET daily.", "C++")).toEqual([[7, 10]]);
    expect(findOccurrences("We use C++ and .NET daily.", ".NET")).toEqual([[15, 19]]);
  });
});

describe("redactedTextAt", () => {
  it("finds the replacement, leaving out the punctuation both sides share", () => {
    expect(at("I work at Acme.", "I work at [Company].", "Acme")).toBe("[Company]");
    expect(at("Hi Jay, how are you?", "Hi [Participant], how are you?", "Jay")).toBe(
      "[Participant]",
    );
  });

  it("returns the noun itself when it wasn't replaced", () => {
    expect(at("Hi Jay, thanks.", "Hi Jay, thanks.", "Jay")).toBe("Jay");
    expect(at("Hi Jay, thanks.", "Hello Jay, thanks!", "Jay")).toBe("Jay");
  });

  it("maps a multi-word name replaced as one", () => {
    expect(at("I'm Jay Kim.", "I'm [Participant].", "Jay Kim")).toBe("[Participant]");
  });

  it("shows a partly replaced name as it now reads", () => {
    expect(at("I'm Jay Kim.", "I'm [Participant] Kim.", "Jay Kim")).toBe("[Participant] Kim");
  });

  it("returns empty when the name was deleted", () => {
    expect(at("Thanks Jay.", "Thanks.", "Jay")).toBe("");
  });
});

describe("reviewProperNouns", () => {
  const original = ["Hi Jay, welcome.", "I'm Jay. I work at Acme on Slack.", "Nothing here."];

  it("lists each noun with what every occurrence became", () => {
    const redacted = [
      "Hi Jay, welcome.",
      "I'm [Participant]. I work at [Company] on Slack.",
      "Nothing here.",
    ];
    const reviews = reviewProperNouns(
      [
        { text: "Slack", kind: "product" },
        { text: "Acme", kind: "company" },
        { text: "Jay", kind: "person" },
      ],
      original,
      redacted,
    );

    expect(reviews).toEqual([
      {
        text: "Jay",
        kind: "person",
        occurrences: 2,
        outcomes: [
          { shownAs: "Jay", replaced: false, count: 1 },
          { shownAs: "[Participant]", replaced: true, count: 1 },
        ],
      },
      {
        text: "Acme",
        kind: "company",
        occurrences: 1,
        outcomes: [{ shownAs: "[Company]", replaced: true, count: 1 }],
      },
      {
        text: "Slack",
        kind: "product",
        occurrences: 1,
        outcomes: [{ shownAs: "Slack", replaced: false, count: 1 }],
      },
    ]);
    expect(unreplacedPeople(reviews)).toEqual(["Jay"]);
  });

  it("skips turns left out as null and drops nouns that don't appear", () => {
    const reviews = reviewProperNouns(
      [
        { text: "Acme", kind: "company" },
        { text: "Globex", kind: "company" },
      ],
      [null, original[1], null],
      ["x", "I work at Acme.", "y"],
    );
    expect(reviews.map((r) => r.text)).toEqual(["Acme"]);
  });

  it("has no outcomes when the turns can't be paired", () => {
    const [review] = reviewProperNouns([{ text: "Acme", kind: "company" }], original, ["one turn"]);
    expect(review).toMatchObject({ occurrences: 1, outcomes: null });
    expect(
      reviewProperNouns([{ text: "Acme", kind: "company" }], original, null)[0].outcomes,
    ).toBeNull();
  });

  it("doesn't count a fully replaced person as unreplaced", () => {
    const reviews = reviewProperNouns(
      [{ text: "Jay", kind: "person" }],
      ["Hi Jay."],
      ["Hi [Participant]."],
    );
    expect(unreplacedPeople(reviews)).toEqual([]);
  });
});
