/**
 * Slack ingest orchestration.
 *
 * Fetches messages from configured Slack sources, splits them into
 * batches, writes each batch as a markdown file under
 * `raw/sources/slack/`, and enqueues them into the existing ingest
 * pipeline.
 */

import { writeFile, createDirectory, fileExists } from "@/commands/fs"
import { normalizePath } from "@/lib/path-utils"
import { enqueueBatch } from "@/lib/ingest-queue"
import { fetchMessages, fetchUserCache, type SlackMessage } from "./client"
import { loadState, updateSourceState } from "./state"

// ── Types ─────────────────────────────────────────────────────────

export interface SlackSource {
  id: string
  name: string
  type: "channel" | "dm"
}

export interface SlackIngestConfig {
  channelToken: string
  dmToken: string
  channels: SlackSource[]
  dms: SlackSource[]
  batchSize: number
}

export interface IngestProgress {
  source: string
  stage: "fetching" | "writing" | "enqueuing" | "done" | "error"
  detail: string
}

// ── Helpers ───────────────────────────────────────────────────────

function chunkMessages(
  messages: SlackMessage[],
  size: number,
): SlackMessage[][] {
  const chunks: SlackMessage[][] = []
  for (let i = 0; i < messages.length; i += size) {
    chunks.push(messages.slice(i, i + size))
  }
  return chunks
}

function formatBatch(
  messages: SlackMessage[],
): string {
  const lines: string[] = []
  for (const msg of messages) {
    lines.push(`[${msg.user}]: ${msg.text}`)
    for (const reply of msg.replies) {
      lines.push(`  [reply] [${reply.user}]: ${reply.text}`)
    }
  }
  return lines.join("\n")
}

function sanitizeName(name: string): string {
  return name
    .replace(/^#/, "")
    .replace(/[^a-zA-Z0-9_\-\u4e00-\u9fff]/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    || "unnamed"
}

function padNumber(n: number, width: number): string {
  return String(n).padStart(width, "0")
}

// ── Main ingest ───────────────────────────────────────────────────

/**
 * Run the full Slack ingest pipeline for all configured sources.
 *
 * For each source:
 * 1. Fetch messages (incremental via saved state)
 * 2. Split into batches
 * 3. Write batch markdown files to raw/sources/slack/
 * 4. Enqueue all batch files into the ingest pipeline
 *
 * Calls `onProgress` for each step so the dialog can show status.
 */
export async function runSlackIngest(
  projectPath: string,
  projectId: string,
  config: SlackIngestConfig,
  onProgress: (p: IngestProgress) => void,
): Promise<{ totalSources: number; totalBatches: number; totalMessages: number }> {
  const pp = normalizePath(projectPath)
  const slackDir = `${pp}/raw/sources/slack`

  // Ensure slack directory exists
  if (!(await fileExists(slackDir))) {
    await createDirectory(slackDir)
  }

  const allSources: Array<{ source: SlackSource; token: string }> = [
    ...config.channels.map((s) => ({ source: s, token: config.channelToken })),
    ...config.dms.map((s) => ({ source: s, token: config.dmToken })),
  ]

  // Deduplicate by source ID
  const seen = new Set<string>()
  const dedupedSources = allSources.filter(({ source }) => {
    if (seen.has(source.id)) return false
    seen.add(source.id)
    return true
  })

  // Build user caches per unique token
  const userCaches = new Map<string, Map<string, string>>()
  const uniqueTokens = new Set(dedupedSources.map((s) => s.token))

  for (const token of uniqueTokens) {
    if (!token) continue
    onProgress({ source: "", stage: "fetching", detail: "Loading user directory..." })
    try {
      const cache = await fetchUserCache(token)
      userCaches.set(token, cache)
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      onProgress({ source: "", stage: "error", detail: `Failed to load users: ${msg}` })
      // Continue with empty cache — user IDs will show as-is
      userCaches.set(token, new Map())
    }
  }

  const state = await loadState(slackDir)
  const date = new Date().toISOString().slice(0, 10)
  const batchFiles: Array<{ sourcePath: string; folderContext: string }> = []
  let totalMessages = 0
  let totalBatches = 0

  for (const { source, token } of dedupedSources) {
    if (!token) {
      onProgress({
        source: source.name || source.id,
        stage: "error",
        detail: "No token configured",
      })
      continue
    }

    const displayName = source.name || source.id
    const safeName = sanitizeName(displayName)
    const userCache = userCaches.get(token) ?? new Map()
    const sourceState = state[source.id]
    const oldest = sourceState?.latestTs ?? "0"

    // 1. Fetch
    onProgress({ source: displayName, stage: "fetching", detail: "Fetching messages..." })

    let messages: SlackMessage[]
    try {
      messages = await fetchMessages(token, source.id, userCache, oldest)
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      onProgress({ source: displayName, stage: "error", detail: `Fetch failed: ${msg}` })
      continue
    }

    if (messages.length === 0) {
      onProgress({ source: displayName, stage: "done", detail: "No new messages" })
      continue
    }

    totalMessages += messages.length
    onProgress({
      source: displayName,
      stage: "fetching",
      detail: `${messages.length} messages fetched`,
    })

    // 2. Batch and write files
    const chunks = chunkMessages(messages, config.batchSize)
    const padWidth = String(chunks.length).length

    onProgress({
      source: displayName,
      stage: "writing",
      detail: `Writing ${chunks.length} batch files...`,
    })

    for (let i = 0; i < chunks.length; i++) {
      const chunk = chunks[i]
      const batchNum = i + 1
      const fileName = `${safeName}-batch-${padNumber(batchNum, Math.max(padWidth, 3))}.md`
      const filePath = `${slackDir}/${fileName}`
      const typeTag = source.type === "dm" ? "dm" : "channel"
      const titlePrefix = source.type === "dm" ? "" : "#"

      const frontmatter = [
        "---",
        "type: source",
        `title: "Slack: ${titlePrefix}${displayName} (batch ${batchNum})"`,
        `created: ${date}`,
        `updated: ${date}`,
        `sources: ["[[${fileName}]]"]`,
        `tags: [slack, ${typeTag}]`,
        "related: []",
        "---",
        "",
        `# Slack: ${titlePrefix}${displayName} (batch ${batchNum})`,
        "",
      ].join("\n")

      const body = formatBatch(chunk)
      await writeFile(filePath, frontmatter + body + "\n")

      // Track for enqueue — path relative to project
      batchFiles.push({
        sourcePath: `raw/sources/slack/${fileName}`,
        folderContext: `slack > ${displayName}`,
      })
      totalBatches++
    }

    // 3. Update incremental state
    const latestTs = messages[messages.length - 1].ts
    await updateSourceState(
      slackDir,
      source.id,
      source.type,
      displayName,
      latestTs,
      messages.length,
    )

    onProgress({
      source: displayName,
      stage: "done",
      detail: `${messages.length} messages → ${chunks.length} batches`,
    })
  }

  // 4. Enqueue all batch files into the ingest pipeline
  if (batchFiles.length > 0) {
    onProgress({ source: "", stage: "enqueuing", detail: `Enqueuing ${batchFiles.length} files...` })
    await enqueueBatch(projectId, batchFiles)
  }

  return { totalSources: dedupedSources.length, totalBatches, totalMessages }
}
