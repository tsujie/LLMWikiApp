import { describe, it, expect } from "vitest"
import { normalizeSlug } from "./path-utils"

describe("normalizeSlug", () => {
  it("strips .md extension", () => {
    expect(normalizeSlug("hello.md")).toBe("hello")
  })

  it("lowercases", () => {
    expect(normalizeSlug("TestExample.md")).toBe("testexample")
  })

  it("removes hyphens", () => {
    expect(normalizeSlug("test-example.md")).toBe("testexample")
  })

  it("removes underscores", () => {
    expect(normalizeSlug("test_example.md")).toBe("testexample")
  })

  it("removes spaces", () => {
    expect(normalizeSlug("test example.md")).toBe("testexample")
  })

  it("removes dots (non-extension)", () => {
    expect(normalizeSlug("test.example.md")).toBe("testexample")
  })

  it("collapses multiple separators", () => {
    expect(normalizeSlug("test--example__test.md")).toBe("testexampletest")
  })

  it("treats all variants as equal", () => {
    const variants = [
      "test-example.md",
      "testexample.md",
      "Test_Example.md",
      "test example.md",
      "test.example.md",
      "TEST-EXAMPLE.md",
      "Test--Example.md",
    ]
    const normalized = variants.map(normalizeSlug)
    expect(new Set(normalized).size).toBe(1)
    expect(normalized[0]).toBe("testexample")
  })

  it("handles CJK filenames", () => {
    expect(normalizeSlug("注意力机制.md")).toBe("注意力机制")
  })

  it("handles mixed CJK and Latin", () => {
    expect(normalizeSlug("attention-注意力.md")).toBe("attention注意力")
  })

  it("handles filename without .md extension", () => {
    expect(normalizeSlug("test-example")).toBe("testexample")
  })
})
