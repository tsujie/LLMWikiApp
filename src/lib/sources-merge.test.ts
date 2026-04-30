/**
 * Regression suite for the sources-merge helpers used during ingest.
 *
 * Why this exists: the stage-2 prompt tells the LLM to emit
 * `sources: ["[[<current>]]"]` on every FILE block, but doesn't feed the
 * existing page's body in. Without this merge step, each re-ingest
 * would clobber the sources array to a single entry, and the
 * source-delete flow would later treat the page as single-sourced →
 * delete it → lose content contributed by the earlier source.
 *
 * Every failure mode below, if it regressed, would surface as
 * silent data loss on the user's next source-delete.
 */
import { describe, it, expect } from "vitest"
import {
  parseSources,
  writeSources,
  mergeSourcesLists,
  mergeSourcesIntoContent,
  appendNewContent,
} from "./sources-merge"

const WRAP = (fm: string, body = "body\n") => `---\n${fm}\n---\n${body}`

// ── parseSources ────────────────────────────────────────────────────

describe("parseSources — inline `sources: [...]` with wikilinks", () => {
  it("extracts a single-entry wikilink array", () => {
    expect(parseSources(WRAP('sources: ["[[a.md]]"]'))).toEqual(["a.md"])
  })

  it("extracts a multi-entry wikilink array", () => {
    expect(parseSources(WRAP('sources: ["[[a.md]]", "[[b.md]]"]'))).toEqual(["a.md", "b.md"])
  })

  it("handles single quotes around wikilinks", () => {
    expect(parseSources(WRAP("sources: ['[[a.md]]', '[[b.md]]']"))).toEqual(["a.md", "b.md"])
  })

  it("handles legacy bare (unquoted, no wikilink) entries", () => {
    expect(parseSources(WRAP("sources: [a.md, b.md]"))).toEqual(["a.md", "b.md"])
  })

  it("handles legacy quoted entries without wikilinks", () => {
    expect(parseSources(WRAP('sources: ["a.md", "b.md"]'))).toEqual(["a.md", "b.md"])
  })

  it("handles no-space-after-comma", () => {
    expect(parseSources(WRAP('sources: ["[[a.md]]","[[b.md]]"]'))).toEqual(["a.md", "b.md"])
  })

  it("returns empty array for empty brackets", () => {
    expect(parseSources(WRAP("sources: []"))).toEqual([])
  })

  it("returns empty array when frontmatter has no sources field", () => {
    expect(parseSources(WRAP("title: X"))).toEqual([])
  })

  it("returns empty array when no frontmatter at all", () => {
    expect(parseSources("# heading\n\nbody")).toEqual([])
  })

  it("handles CJK-named source files in wikilinks", () => {
    expect(parseSources(WRAP('sources: ["[[测试.md]]", "[[test.md]]"]'))).toEqual([
      "测试.md",
      "test.md",
    ])
  })
})

describe("parseSources — multi-line YAML list form", () => {
  it("extracts a multi-line list with wikilinks", () => {
    const content = WRAP(
      ["sources:", '  - "[[a.md]]"', '  - "[[b.md]]"'].join("\n"),
    )
    expect(parseSources(content)).toEqual(["a.md", "b.md"])
  })

  it("handles legacy multi-line entries without wikilinks", () => {
    const content = WRAP(
      ["sources:", "  - a.md", "  - b.md"].join("\n"),
    )
    expect(parseSources(content)).toEqual(["a.md", "b.md"])
  })

  it("handles quoted multi-line entries", () => {
    const content = WRAP(
      ["sources:", '  - "a.md"', "  - 'b.md'"].join("\n"),
    )
    expect(parseSources(content)).toEqual(["a.md", "b.md"])
  })
})

// ── writeSources ────────────────────────────────────────────────────

describe("writeSources", () => {
  it("replaces an existing inline sources array with wikilink format", () => {
    const before = WRAP('title: X\nsources: ["[[a.md]]"]')
    const after = writeSources(before, ["a.md", "b.md"])
    expect(parseSources(after)).toEqual(["a.md", "b.md"])
    expect(after).toContain('sources: ["[[a.md]]", "[[b.md]]"]')
    // Other frontmatter fields preserved.
    expect(after).toContain("title: X")
  })

  it("replaces a legacy (non-wikilink) inline sources array", () => {
    const before = WRAP('title: X\nsources: ["a.md"]')
    const after = writeSources(before, ["a.md", "b.md"])
    expect(parseSources(after)).toEqual(["a.md", "b.md"])
    expect(after).toContain('sources: ["[[a.md]]", "[[b.md]]"]')
  })

  it("preserves field order (sources stays in its original position)", () => {
    const before = WRAP('title: X\nsources: ["[[a.md]]"]\ntags: []')
    const after = writeSources(before, ["a.md", "b.md"])
    const fmLines = after
      .match(/^---\n([\s\S]*?)\n---/)![1]
      .split("\n")
      .map((l) => l.split(":")[0].trim())
    expect(fmLines).toEqual(["title", "sources", "tags"])
  })

  it("inserts a sources field when none exists", () => {
    const before = WRAP("title: X\ntags: []")
    const after = writeSources(before, ["a.md"])
    expect(parseSources(after)).toEqual(["a.md"])
    expect(after).toContain('sources: ["[[a.md]]"]')
    expect(after).toContain("title: X")
    expect(after).toContain("tags: []")
  })

  it("collapses multi-line YAML list form into inline wikilink form", () => {
    const before = WRAP(
      ["title: X", "sources:", "  - a.md", "  - b.md"].join("\n"),
    )
    const after = writeSources(before, ["a.md", "b.md", "c.md"])
    expect(parseSources(after)).toEqual(["a.md", "b.md", "c.md"])
    expect(after).toContain('sources: ["[[a.md]]", "[[b.md]]", "[[c.md]]"]')
    // Multi-line artefacts removed.
    expect(after).not.toMatch(/^\s+-\s+a\.md/m)
  })

  it("returns content unchanged when there is no frontmatter", () => {
    const before = "# heading\n\nbody"
    expect(writeSources(before, ["a.md"])).toBe(before)
  })

  it("preserves the body of the document", () => {
    const before = WRAP(
      'title: X\nsources: ["[[a.md]]"]',
      "# Title\n\nLots of prose here.\nAnd more prose.",
    )
    const after = writeSources(before, ["a.md", "b.md"])
    expect(after).toContain("# Title")
    expect(after).toContain("Lots of prose here.")
    expect(after).toContain("And more prose.")
  })
})

// ── mergeSourcesLists ───────────────────────────────────────────────

describe("mergeSourcesLists", () => {
  it("unions disjoint lists in order", () => {
    expect(mergeSourcesLists(["a.md"], ["b.md"])).toEqual(["a.md", "b.md"])
  })

  it("dedupes exact duplicates", () => {
    expect(mergeSourcesLists(["a.md"], ["a.md"])).toEqual(["a.md"])
  })

  it("dedupes case-insensitively, keeping the existing casing", () => {
    expect(mergeSourcesLists(["Test.md"], ["test.md"])).toEqual(["Test.md"])
  })

  it("preserves order of existing entries", () => {
    expect(mergeSourcesLists(["b.md", "a.md"], ["c.md"])).toEqual([
      "b.md",
      "a.md",
      "c.md",
    ])
  })

  it("is a no-op for empty+empty", () => {
    expect(mergeSourcesLists([], [])).toEqual([])
  })

  it("preserves existing when incoming is empty", () => {
    expect(mergeSourcesLists(["a.md", "b.md"], [])).toEqual(["a.md", "b.md"])
  })

  it("preserves incoming when existing is empty", () => {
    expect(mergeSourcesLists([], ["a.md", "b.md"])).toEqual(["a.md", "b.md"])
  })
})

// ── mergeSourcesIntoContent — the real ingest entry point ──────────

describe("mergeSourcesIntoContent — happy paths", () => {
  it("returns newContent unchanged when page is new (no existingContent)", () => {
    const newContent = WRAP('sources: ["[[test2.md]]"]')
    expect(mergeSourcesIntoContent(newContent, null)).toBe(newContent)
  })

  it("merges sources when the page already exists with a different source", () => {
    const existing = WRAP('sources: ["[[test1.md]]"]', "old body")
    const incoming = WRAP('sources: ["[[test2.md]]"]', "fresh body from re-ingest")
    const merged = mergeSourcesIntoContent(incoming, existing)
    expect(parseSources(merged)).toEqual(["test1.md", "test2.md"])
    // Body is the NEW body — this function only rewrites the sources
    // field, it doesn't preserve old content.
    expect(merged).toContain("fresh body from re-ingest")
    expect(merged).not.toContain("old body")
  })

  it("idempotent: merging the same current source is a no-op on sources", () => {
    const existing = WRAP('sources: ["[[test1.md]]", "[[test2.md]]"]')
    const incoming = WRAP('sources: ["[[test1.md]]"]')
    const merged = mergeSourcesIntoContent(incoming, existing)
    expect(parseSources(merged)).toEqual(["test1.md", "test2.md"])
  })

  it("short-circuits (returns newContent verbatim) when old is a subset of new", () => {
    const existing = WRAP('sources: ["[[a.md]]"]')
    const incoming = WRAP('sources: ["[[a.md]]"]', "body content")
    const merged = mergeSourcesIntoContent(incoming, existing)
    // Same reference — no writeSources call happened.
    expect(merged).toBe(incoming)
  })

  it("handles case-insensitive source filenames (keeps original casing)", () => {
    const existing = WRAP('sources: ["[[Test1.md]]"]')
    const incoming = WRAP('sources: ["[[test1.md]]"]')
    const merged = mergeSourcesIntoContent(incoming, existing)
    expect(parseSources(merged)).toEqual(["Test1.md"])
  })

  it("appends the new source to an already multi-source page", () => {
    const existing = WRAP('sources: ["[[a.md]]", "[[b.md]]"]')
    const incoming = WRAP('sources: ["[[c.md]]"]')
    const merged = mergeSourcesIntoContent(incoming, existing)
    expect(parseSources(merged)).toEqual(["a.md", "b.md", "c.md"])
  })
})

describe("mergeSourcesIntoContent — degenerate inputs", () => {
  it("is a no-op when existingContent has no sources field at all", () => {
    const existing = WRAP("title: X")
    const incoming = WRAP('sources: ["[[test2.md]]"]')
    expect(mergeSourcesIntoContent(incoming, existing)).toBe(incoming)
  })

  it("is a no-op when existingContent is empty string", () => {
    const incoming = WRAP('sources: ["[[test2.md]]"]')
    expect(mergeSourcesIntoContent(incoming, "")).toBe(incoming)
  })

  it("tolerates newContent missing a sources field (LLM slipup)", () => {
    const existing = WRAP('sources: ["[[test1.md]]"]')
    const incomingNoSources = WRAP("title: X")
    const merged = mergeSourcesIntoContent(incomingNoSources, existing)
    expect(parseSources(merged)).toEqual(["test1.md"])
  })

  it("tolerates existingContent with no frontmatter at all", () => {
    const existing = "# legacy non-frontmatter page"
    const incoming = WRAP('sources: ["[[test2.md]]"]')
    expect(mergeSourcesIntoContent(incoming, existing)).toBe(incoming)
  })
})

// ── The end-to-end scenario that motivated this module ────────────

describe("Regression: the data-loss path in the user's diagnosis", () => {
  it("two ingests against the same page result in union, not last-wins", () => {
    const afterFirstIngest = mergeSourcesIntoContent(
      WRAP('title: Attention\nsources: ["[[test1.md]]"]', "content from test1"),
      null,
    )
    expect(parseSources(afterFirstIngest)).toEqual(["test1.md"])

    const afterSecondIngest = mergeSourcesIntoContent(
      WRAP('title: Attention\nsources: ["[[test2.md]]"]', "content from test2"),
      afterFirstIngest,
    )
    expect(parseSources(afterSecondIngest)).toEqual(["test1.md", "test2.md"])

    const remainingSourcesAfterDeletingTest2 = parseSources(afterSecondIngest)
      .filter((s) => s.toLowerCase() !== "test2.md")
    expect(remainingSourcesAfterDeletingTest2).toEqual(["test1.md"])
  })

  it("three-way re-ingest: each ingest contributes its own source to the union", () => {
    let page = mergeSourcesIntoContent(
      WRAP('sources: ["[[a.md]]"]', "body v1"),
      null,
    )
    page = mergeSourcesIntoContent(
      WRAP('sources: ["[[b.md]]"]', "body v2"),
      page,
    )
    page = mergeSourcesIntoContent(
      WRAP('sources: ["[[c.md]]"]', "body v3"),
      page,
    )
    expect(parseSources(page)).toEqual(["a.md", "b.md", "c.md"])
    expect(page).toContain("body v3")
    expect(page).not.toContain("body v1")
    expect(page).not.toContain("body v2")
  })
})

// ── appendNewContent ──────────────────────────────────────────────

describe("appendNewContent — new page (no existing)", () => {
  it("returns newContent as-is when existingContent is null", () => {
    const newContent = WRAP('sources: ["[[a.md]]"]', "# Title\n\nNew body.\n")
    expect(appendNewContent(newContent, null, "a.md")).toBe(newContent)
  })
})

describe("appendNewContent — appends only new lines", () => {
  it("appends unique lines under an attribution heading", () => {
    const existing = WRAP(
      'sources: ["[[a.md]]"]',
      "# Attention\n\nAttention is a mechanism.\n",
    )
    const incoming = WRAP(
      'sources: ["[[b.md]]"]',
      "# Attention\n\nAttention is a mechanism.\nMulti-head attention splits queries.\n",
    )
    const result = appendNewContent(incoming, existing, "b.md")

    // Existing body preserved
    expect(result).toContain("Attention is a mechanism.")
    // New line appended
    expect(result).toContain("Multi-head attention splits queries.")
    // Attribution heading present
    expect(result).toMatch(/## Update \d{4}-\d{2}-\d{2} \(from \[\[b\.md\]\]\)/)
    // Sources merged
    expect(parseSources(result)).toEqual(["a.md", "b.md"])
  })

  it("skips entirely duplicate content (only updates sources)", () => {
    const existing = WRAP(
      'sources: ["[[a.md]]"]',
      "# Attention\n\nAttention is a mechanism.\n",
    )
    const incoming = WRAP(
      'sources: ["[[b.md]]"]',
      "# Attention\n\nAttention is a mechanism.\n",
    )
    const result = appendNewContent(incoming, existing, "b.md")

    // No attribution heading — nothing new to append
    expect(result).not.toContain("## Update")
    // Sources still merged
    expect(parseSources(result)).toEqual(["a.md", "b.md"])
    // Body unchanged
    expect(result).toContain("Attention is a mechanism.")
  })

  it("deduplicates case-insensitively", () => {
    const existing = WRAP(
      'sources: ["[[a.md]]"]',
      "# Title\n\nRoPE encodes position.\n",
    )
    const incoming = WRAP(
      'sources: ["[[b.md]]"]',
      "# Title\n\nrope encodes position.\nRoPE uses rotation matrices.\n",
    )
    const result = appendNewContent(incoming, existing, "b.md")

    // The case-different duplicate is NOT appended
    expect(result).not.toContain("rope encodes position.")
    // The genuinely new line IS appended
    expect(result).toContain("RoPE uses rotation matrices.")
  })

  it("preserves existing frontmatter fields (title, tags, etc.)", () => {
    const existing = WRAP(
      'title: My Entity\ntags: [ai]\nsources: ["[[a.md]]"]',
      "# My Entity\n\nExisting content.\n",
    )
    const incoming = WRAP(
      'title: My Entity Rewritten\ntags: [ml]\nsources: ["[[b.md]]"]',
      "# My Entity\n\nExisting content.\nBrand new info.\n",
    )
    const result = appendNewContent(incoming, existing, "b.md")

    // Existing frontmatter preserved (not replaced by LLM's version)
    expect(result).toContain("title: My Entity")
    expect(result).toContain("tags: [ai]")
    // New content appended
    expect(result).toContain("Brand new info.")
  })
})
