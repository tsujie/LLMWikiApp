/**
 * Merge a page's YAML frontmatter `sources:` array with what the LLM
 * just emitted, so re-ingesting a page that already has a history from
 * another source doesn't silently clobber that history.
 *
 * Why this exists: the stage-2 prompt instructs the LLM to emit
 * `sources: ["${sourceFileName}"]` — with JUST the current source — on
 * every FILE block. The stage-2 prompt also doesn't feed existing page
 * bodies into the context, so the LLM can't see the old sources. If
 * the ingest write were naive, each re-ingest would overwrite the
 * sources array with a single-element list, and the downstream
 * source-delete logic would later treat the page as single-sourced and
 * delete it — losing content contributed by the earlier source.
 *
 * The fix: before writing, read the existing file (if any), parse its
 * sources, union with the freshly emitted sources, rewrite the frontmatter.
 */

/**
 * Strip `[[` / `]]` wikilink wrappers from a name, if present.
 * `"[[foo]]"` → `"foo"`, `"foo"` → `"foo"`.
 */
function stripWikilink(s: string): string {
  const m = s.match(/^\[\[(.+?)\]\]$/)
  return m ? m[1] : s
}

/**
 * Strip `.md` extension from a name if present.
 * `"foo.md"` → `"foo"`, `"foo"` → `"foo"`.
 */
function stripMdExtension(s: string): string {
  return s.replace(/\.md$/i, "")
}

/**
 * Extract `sources: [...]` from the YAML frontmatter of a wiki page.
 * Returns `[]` when no sources line is found or parsing fails.
 *
 * Handles both new format (`sources: ["[[a.md]]", "[[b.md]]"]`) and legacy
 * forms without wikilinks. Wikilink wrappers and quotes are stripped.
 * The .md extension is preserved so callers receive filenames
 * (e.g. `"Brigido-batch-001.md"`).
 */
export function parseSources(content: string): string[] {
  const fmMatch = content.match(/^---\n([\s\S]*?)\n---/)
  const fm = fmMatch ? fmMatch[1] : content

  // Multi-line YAML list form
  const multi = fm.match(/^sources:\s*\n((?:[ \t]+-\s+.+\n?)+)/m)
  if (multi) {
    const out: string[] = []
    for (const line of multi[1].split("\n")) {
      const m = line.match(/^\s+-\s+["']?(.+?)["']?\s*$/)
      if (m && m[1]) out.push(stripWikilink(m[1].trim()))
    }
    return out
  }

  // Inline form: `sources: ["[[a.md]]", "[[b.md]]"]` or legacy `sources: ["a.md"]` or `sources: []`.
  const inline = fm.match(/^sources:\s*(\[.*\])\s*$/m)
  if (!inline) return []
  const raw = inline[1]
  // Strip the outer [ ]
  const inner = raw.slice(1, -1).trim()
  if (inner === "") return []
  // Split on commas that are NOT inside [[ ]]
  const items: string[] = []
  let depth = 0
  let current = ""
  for (const ch of inner) {
    if (ch === "[") depth++
    else if (ch === "]") depth--
    if (ch === "," && depth === 0) {
      items.push(current)
      current = ""
    } else {
      current += ch
    }
  }
  if (current.trim()) items.push(current)
  return items
    .map((s) => stripWikilink(s.trim().replace(/^["']|["']$/g, "")))
    .filter((s) => s.length > 0)
}

/**
 * Rewrite the `sources:` field of a markdown page's frontmatter to the
 * provided array. Preserves every other frontmatter line. If no
 * `sources:` line exists (LLM forgot it), one is inserted just before
 * the closing `---`. If no frontmatter exists at all, returns the
 * content unchanged — we don't manufacture frontmatter for pages the
 * LLM didn't frontmatter-prefix, since that almost certainly means
 * the emission was already malformed and the caller should surface it.
 */
export function writeSources(content: string, sources: string[]): string {
  const fmMatch = content.match(/^(---\n)([\s\S]*?)(\n---)/)
  if (!fmMatch) return content

  const [, openDelim, fmBody, closeDelim] = fmMatch
  const serialized = sources.map((s) => `"[[${s}]]"`).join(", ")
  const newLine = `sources: [${serialized}]`

  // Prefer replacing an existing inline `sources:` line in-place so
  // field ordering within the frontmatter stays the same as the LLM
  // emitted it — users don't see fields shuffle around on every
  // re-ingest.
  if (/^sources:\s*\[.*\]\s*$/m.test(fmBody)) {
    const rewritten = fmBody.replace(/^sources:\s*\[.*\]\s*$/m, newLine)
    return `${openDelim}${rewritten}${closeDelim}${content.slice(fmMatch[0].length)}`
  }

  // Replace a multi-line YAML list form with an inline form too —
  // consistent shape across pages makes downstream parsing simpler.
  if (/^sources:\s*\n((?:[ \t]+-\s+.+\n?)+)/m.test(fmBody)) {
    const rewritten = fmBody.replace(
      /^sources:\s*\n((?:[ \t]+-\s+.+\n?)+)/m,
      newLine,
    )
    return `${openDelim}${rewritten}${closeDelim}${content.slice(fmMatch[0].length)}`
  }

  // No sources field at all — append one at the end of the frontmatter.
  const rewritten = `${fmBody}\n${newLine}`
  return `${openDelim}${rewritten}${closeDelim}${content.slice(fmMatch[0].length)}`
}

/**
 * Merge two source lists, case-insensitively deduped. Order of existing
 * entries is preserved; new entries not already present are appended
 * in the order they appear in `incoming`.
 *
 * Case handling: if both lists contain the same name but with different
 * casing (e.g. "Test.md" and "test.md"), the first-seen form wins.
 * This keeps the user's original filename casing stable on disk.
 */
export function mergeSourcesLists(
  existing: readonly string[],
  incoming: readonly string[],
): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const s of [...existing, ...incoming]) {
    const key = s.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(s)
  }
  return out
}

/**
 * The main entry point used from ingest: given the content the LLM
 * just emitted for a page (`newContent`), and whatever is currently on
 * disk at that path (`existingContent`, or null if the page is new),
 * return content whose `sources:` field is the union of both.
 *
 * For new pages: returns newContent unchanged.
 * For existing pages with no frontmatter: returns newContent unchanged
 *   (don't corrupt unconventional files).
 * For existing pages with frontmatter: merges sources, rewrites.
 */
export function mergeSourcesIntoContent(
  newContent: string,
  existingContent: string | null,
): string {
  if (!existingContent) return newContent
  const oldSources = parseSources(existingContent)
  if (oldSources.length === 0) return newContent
  const newSources = parseSources(newContent)
  const merged = mergeSourcesLists(oldSources, newSources)
  // Avoid writing a no-op change: if nothing actually needs merging,
  // hand back the original newContent verbatim so hashes / caches stay
  // stable.
  if (
    merged.length === newSources.length &&
    merged.every((s, i) => s === newSources[i])
  ) {
    return newContent
  }
  return writeSources(newContent, merged)
}

// ── Related field merge ───────────────────────────────────────────

/**
 * Extract `related: [...]` from YAML frontmatter. Returns bare slugs.
 * Handles inline `related: [foo, bar]` and multi-line YAML list forms.
 */
export function parseRelated(content: string): string[] {
  const fmMatch = content.match(/^---\n([\s\S]*?)\n---/)
  const fm = fmMatch ? fmMatch[1] : content

  // Multi-line: related:\n  - foo\n  - bar
  const multi = fm.match(/^related:\s*\n((?:[ \t]+-\s+.+\n?)+)/m)
  if (multi) {
    const out: string[] = []
    for (const line of multi[1].split("\n")) {
      const m = line.match(/^\s+-\s+["']?(.+?)["']?\s*$/)
      if (m && m[1]) out.push(stripMdExtension(stripWikilink(m[1].trim())))
    }
    return out
  }

  // Inline: related: [foo, bar-baz] or related: ["[[foo]]", "[[bar]]"]
  const inline = fm.match(/^related:\s*(\[.*\])\s*$/m)
  if (!inline) return []
  const raw = inline[1]
  const inner = raw.slice(1, -1).trim()
  if (inner === "") return []
  // Split on commas that are NOT inside [[ ]]
  const items: string[] = []
  let depth = 0
  let current = ""
  for (const ch of inner) {
    if (ch === "[") depth++
    else if (ch === "]") depth--
    if (ch === "," && depth === 0) {
      items.push(current)
      current = ""
    } else {
      current += ch
    }
  }
  if (current.trim()) items.push(current)
  return items
    .map((s) => stripMdExtension(stripWikilink(s.trim().replace(/^["']|["']$/g, ""))))
    .filter((s) => s.length > 0)
}

/**
 * Rewrite the `related:` field in frontmatter. Uses wikilink format
 * `related: ["[[foo]]", "[[bar-baz]]"]` — same style as sources.
 * Names are written without .md extension.
 */
export function writeRelated(content: string, related: string[]): string {
  const fmMatch = content.match(/^(---\n)([\s\S]*?)(\n---)/)
  if (!fmMatch) return content

  // Deduplicate using normalized slugs before writing — catches
  // duplicates already present in the list (e.g. "testexample" and "test-example"
  // both parsed from existing frontmatter).
  const seen = new Set<string>()
  const deduped: string[] = []
  for (const s of related) {
    const key = s.toLowerCase().replace(/[-_\s.]+/g, "").replace(/\.md$/i, "")
    if (seen.has(key)) continue
    seen.add(key)
    deduped.push(s)
  }

  const [, openDelim, fmBody, closeDelim] = fmMatch
  const serialized = deduped.map((s) => `"[[${stripMdExtension(s)}]]"`).join(", ")
  const newLine = `related: [${serialized}]`

  // Replace existing inline related field
  if (/^related:\s*\[.*\]\s*$/m.test(fmBody)) {
    const rewritten = fmBody.replace(/^related:\s*\[.*\]\s*$/m, newLine)
    return `${openDelim}${rewritten}${closeDelim}${content.slice(fmMatch[0].length)}`
  }

  // Replace multi-line form
  if (/^related:\s*\n((?:[ \t]+-\s+.+\n?)+)/m.test(fmBody)) {
    const rewritten = fmBody.replace(
      /^related:\s*\n((?:[ \t]+-\s+.+\n?)+)/m,
      newLine,
    )
    return `${openDelim}${rewritten}${closeDelim}${content.slice(fmMatch[0].length)}`
  }

  // No related field — insert before closing ---
  const rewritten = `${fmBody}\n${newLine}`
  return `${openDelim}${rewritten}${closeDelim}${content.slice(fmMatch[0].length)}`
}

/**
 * Merge two related lists using normalized slug comparison to detect
 * duplicates. e.g. "test-example", "testexample", "Test_Example" are all treated as
 * the same entry. The first-seen form wins.
 */
function mergeRelatedLists(
  existing: readonly string[],
  incoming: readonly string[],
): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const s of [...existing, ...incoming]) {
    const key = s.toLowerCase().replace(/[-_\s.]+/g, "").replace(/\.md$/i, "")
    if (seen.has(key)) continue
    seen.add(key)
    out.push(s)
  }
  return out
}

/**
 * Merge sources AND related fields from newContent into existingContent.
 * Sources use case-insensitive dedup. Related uses normalized-slug dedup
 * so "test-example" and "testexample" are recognized as the same page.
 */
export function mergeSourcesAndRelatedIntoContent(
  newContent: string,
  existingContent: string | null,
): string {
  if (!existingContent) return newContent

  // Start with sources merge
  let result = mergeSourcesIntoContent(newContent, existingContent)

  // Now merge related
  const oldRelated = parseRelated(existingContent)
  const newRelated = parseRelated(newContent)
  if (oldRelated.length === 0 && newRelated.length === 0) return result

  const mergedRelated = mergeRelatedLists(oldRelated, newRelated)

  // Check if related actually changed vs what's in result
  const currentRelated = parseRelated(result)
  if (
    mergedRelated.length === currentRelated.length &&
    mergedRelated.every((s, i) => s === currentRelated[i])
  ) {
    return result
  }

  return writeRelated(result, mergedRelated)
}

// ── Append-mode helpers ───────────────────────────────────────────

/**
 * Split a markdown document into its frontmatter block (including
 * delimiters) and body text.
 */
function splitFrontmatterAndBody(content: string): {
  frontmatter: string
  body: string
} {
  const m = content.match(/^(---\n[\s\S]*?\n---)\n?/)
  if (!m) return { frontmatter: "", body: content }
  return {
    frontmatter: m[1],
    body: content.slice(m[0].length),
  }
}

/**
 * Build a set of normalized lines from a body string for dedup
 * comparison. Headings and blank lines are excluded — they're
 * structural, not knowledge.
 */
function buildLineSet(body: string): Set<string> {
  const set = new Set<string>()
  for (const line of body.split("\n")) {
    const trimmed = line.trim()
    if (!trimmed) continue
    if (trimmed.startsWith("#")) continue
    set.add(trimmed.toLowerCase())
  }
  return set
}

/**
 * Append-mode merge for content pages. Keeps the existing page body
 * intact and appends only genuinely new lines from the LLM's output,
 * under an H2 heading with source + date attribution.
 *
 * - Sources frontmatter is merged (same as rewrite mode).
 * - Existing frontmatter fields (title, tags, related, etc.) are
 *   preserved from the on-disk version.
 * - If every line in the new body already exists, only the sources
 *   field is updated (no body append).
 *
 * For new pages (existingContent is null), returns newContent as-is.
 */
export function appendNewContent(
  newContent: string,
  existingContent: string | null,
  sourceFileName: string,
): string {
  // New page — write as-is
  if (!existingContent) return newContent

  const { body: existingBody } = splitFrontmatterAndBody(existingContent)

  // No existing body — treat as new page
  if (!existingBody.trim()) return newContent

  // 1. Merge sources into the EXISTING content's frontmatter
  const oldSources = parseSources(existingContent)
  const newSources = parseSources(newContent)
  const merged = mergeSourcesLists(oldSources, newSources)
  const withMergedSources = writeSources(existingContent, merged)

  // 2. Deduplicate: find lines in new body not present in existing
  const { body: newBody } = splitFrontmatterAndBody(newContent)
  const existingLines = buildLineSet(existingBody)

  const uniqueLines: string[] = []
  for (const line of newBody.split("\n")) {
    const trimmed = line.trim()
    // Keep blank lines between unique content
    if (!trimmed) {
      if (uniqueLines.length > 0 && uniqueLines[uniqueLines.length - 1].trim()) {
        uniqueLines.push(line)
      }
      continue
    }
    // Skip headings — structural, not knowledge
    if (trimmed.startsWith("#")) continue
    // Skip if already present
    if (existingLines.has(trimmed.toLowerCase())) continue
    uniqueLines.push(line)
  }

  // Trim trailing blank lines
  while (uniqueLines.length > 0 && !uniqueLines[uniqueLines.length - 1].trim()) {
    uniqueLines.pop()
  }

  // 3. If nothing new, just return with merged sources
  if (uniqueLines.length === 0) return withMergedSources

  // 4. Append under an attribution heading
  const date = new Date().toISOString().slice(0, 10)
  const attribution = `## Update ${date} (from [[${sourceFileName}]])`
  const appendBlock = `\n\n${attribution}\n\n${uniqueLines.join("\n")}\n`

  return withMergedSources.trimEnd() + appendBlock
}

/**
 * Remap related names in a page's frontmatter to their canonical forms
 * using a nameMap (normalizedSlug → canonical stem). If the LLM emits
 * `related: ["[[test-example]]"]` but the existing page on disk is `testexample.md`,
 * the nameMap maps `"testexample"` → `"testexample"`, so `"test-example"` (which
 * normalizes to `"testexample"`) gets remapped to `"testexample"`.
 *
 * Names not found in the map are left as-is (new pages that don't
 * exist yet).
 */
export function remapRelatedNames(
  content: string,
  nameMap: Map<string, string>,
): string {
  const related = parseRelated(content)
  if (related.length === 0) return content

  let changed = false
  const remapped = related.map((name) => {
    const normalized = name.toLowerCase().replace(/[-_\s.]+/g, "").replace(/\.md$/i, "")
    const canonical = nameMap.get(normalized)
    if (canonical && canonical !== name) {
      changed = true
      return canonical
    }
    return name
  })

  if (!changed) return content
  return writeRelated(content, remapped)
}
