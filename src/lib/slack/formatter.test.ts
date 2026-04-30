import { describe, it, expect } from "vitest"
import { convertMrkdwn } from "./formatter"

describe("convertMrkdwn", () => {
  it("converts bold", () => {
    expect(convertMrkdwn("*hello*")).toBe("**hello**")
  })

  it("converts italic", () => {
    expect(convertMrkdwn("_hello_")).toBe("*hello*")
  })

  it("converts strikethrough", () => {
    expect(convertMrkdwn("~hello~")).toBe("~~hello~~")
  })

  it("converts labeled links", () => {
    expect(convertMrkdwn("<https://example.com|Example>")).toBe(
      "[Example](https://example.com)",
    )
  })

  it("converts bare links", () => {
    expect(convertMrkdwn("<https://example.com>")).toBe("https://example.com")
  })

  it("resolves user mentions from cache", () => {
    const cache = new Map([["U123ABC", "Alice"]])
    expect(convertMrkdwn("<@U123ABC>", cache)).toBe("@Alice")
  })

  it("falls back to user ID when not in cache", () => {
    expect(convertMrkdwn("<@U999ZZZ>")).toBe("@U999ZZZ")
  })

  it("resolves channel mentions with inline name", () => {
    expect(convertMrkdwn("<#C123ABC|general>")).toBe("#general")
  })

  it("resolves channel mentions from cache", () => {
    const channelCache = new Map([["C123ABC", "general"]])
    expect(convertMrkdwn("<#C123ABC>", undefined, channelCache)).toBe("#general")
  })

  it("converts special mentions", () => {
    expect(convertMrkdwn("<!here>")).toBe("@here")
    expect(convertMrkdwn("<!channel>")).toBe("@channel")
    expect(convertMrkdwn("<!everyone>")).toBe("@everyone")
  })

  it("decodes HTML entities", () => {
    expect(convertMrkdwn("a &amp; b &lt; c &gt; d")).toBe("a & b < c > d")
  })

  it("handles combined formatting", () => {
    const input = "*bold* and _italic_ and ~strike~ and <https://x.com|link>"
    const expected = "**bold** and *italic* and ~~strike~~ and [link](https://x.com)"
    expect(convertMrkdwn(input)).toBe(expected)
  })

  it("does not convert bold inside backticks", () => {
    expect(convertMrkdwn("`*code*`")).toBe("`*code*`")
  })

  it("passes through plain text unchanged", () => {
    expect(convertMrkdwn("hello world")).toBe("hello world")
  })
})
