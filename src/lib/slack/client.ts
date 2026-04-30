/**
 * Slack API client for fetching messages via @tauri-apps/plugin-http.
 *
 * Handles cursor-based pagination, rate-limit retries, user cache,
 * and thread reply fetching. All HTTP goes through Tauri's plugin
 * so CORS isn't an issue.
 */

import { getHttpFetch } from "@/lib/tauri-fetch"
import { convertMrkdwn } from "./formatter"

const SLACK_API = "https://slack.com/api"
const PAGE_LIMIT = 200
const MAX_RETRIES = 3

// ── Types ─────────────────────────────────────────────────────────

export interface SlackMessage {
  ts: string
  user: string
  userId: string
  text: string
  replies: SlackReply[]
}

export interface SlackReply {
  ts: string
  user: string
  text: string
}

// ── Low-level API call ────────────────────────────────────────────

async function slackApi<T>(
  token: string,
  method: string,
  params: Record<string, string>,
): Promise<T> {
  const httpFetch = await getHttpFetch()

  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    const url = new URL(`${SLACK_API}/${method}`)
    for (const [k, v] of Object.entries(params)) {
      if (v) url.searchParams.set(k, v)
    }

    const resp = await httpFetch(url.toString(), {
      headers: { Authorization: `Bearer ${token}` },
    })

    const data = (await resp.json()) as Record<string, unknown>

    if (data.ok) return data as T

    const error = (data.error as string) ?? "unknown_error"

    // Rate limited — wait and retry
    if (error === "ratelimited" && attempt < MAX_RETRIES) {
      const retryAfter = Number(resp.headers.get("Retry-After") ?? "3")
      await sleep(retryAfter * 1000)
      continue
    }

    throw new Error(error)
  }

  throw new Error("max retries exceeded")
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms))
}

// ── User cache ────────────────────────────────────────────────────

interface UsersListResponse {
  ok: boolean
  members: Array<{
    id: string
    name?: string
    profile?: {
      display_name?: string
      real_name?: string
    }
  }>
  response_metadata?: { next_cursor?: string }
}

/**
 * Fetch all workspace users and build an ID → display name map.
 * Uses cursor-based pagination (200 per page).
 */
export async function fetchUserCache(
  token: string,
): Promise<Map<string, string>> {
  const cache = new Map<string, string>()
  let cursor = ""

  do {
    const resp = await slackApi<UsersListResponse>(token, "users.list", {
      limit: String(PAGE_LIMIT),
      cursor,
    })

    for (const member of resp.members ?? []) {
      const name =
        member.profile?.display_name ||
        member.profile?.real_name ||
        member.name ||
        member.id
      cache.set(member.id, name)
    }

    cursor = resp.response_metadata?.next_cursor ?? ""
  } while (cursor)

  return cache
}

// ── Message fetching ──────────────────────────────────────────────

interface HistoryResponse {
  ok: boolean
  messages: Array<{
    ts: string
    user?: string
    text?: string
    subtype?: string
    thread_ts?: string
    reply_count?: number
  }>
  response_metadata?: { next_cursor?: string }
}

interface RepliesResponse {
  ok: boolean
  messages: Array<{
    ts: string
    user?: string
    text?: string
  }>
}

const SKIP_SUBTYPES = new Set([
  "channel_join",
  "channel_leave",
  "channel_topic",
  "channel_purpose",
])

/**
 * Fetch messages from a Slack conversation (channel, DM, or group DM).
 *
 * Handles pagination, filters system messages, groups thread replies,
 * and converts mrkdwn to markdown. Returns messages oldest-first.
 */
export async function fetchMessages(
  token: string,
  channelId: string,
  userCache: Map<string, string>,
  oldest: string = "0",
): Promise<SlackMessage[]> {
  // 1. Paginate through conversations.history
  const raw: HistoryResponse["messages"] = []
  let cursor = ""

  do {
    const params: Record<string, string> = {
      channel: channelId,
      limit: String(PAGE_LIMIT),
      oldest,
    }
    if (cursor) params.cursor = cursor

    const resp = await slackApi<HistoryResponse>(
      token,
      "conversations.history",
      params,
    )

    for (const msg of resp.messages ?? []) {
      if (msg.subtype && SKIP_SUBTYPES.has(msg.subtype)) continue
      const text = (msg.text ?? "").trim()
      if (!text && !msg.reply_count) continue
      raw.push(msg)
    }

    cursor = resp.response_metadata?.next_cursor ?? ""
  } while (cursor)

  // 2. Sort chronologically (oldest first)
  raw.sort((a, b) => Number(a.ts) - Number(b.ts))

  // 3. Process: resolve users, fetch threads, convert mrkdwn
  const processed: SlackMessage[] = []
  const seenThreads = new Set<string>()

  for (const msg of raw) {
    // Skip thread replies (they'll be fetched with parent)
    if (msg.thread_ts && msg.thread_ts !== msg.ts) continue

    const userId = msg.user ?? ""
    const userName = userCache.get(userId) ?? userId
    const text = convertMrkdwn(msg.text ?? "", userCache)

    const entry: SlackMessage = {
      ts: msg.ts,
      user: userName,
      userId,
      text,
      replies: [],
    }

    // Fetch thread replies
    if (msg.reply_count && msg.reply_count > 0 && !seenThreads.has(msg.ts)) {
      seenThreads.add(msg.ts)
      try {
        const threadResp = await slackApi<RepliesResponse>(
          token,
          "conversations.replies",
          { channel: channelId, ts: msg.ts, limit: String(PAGE_LIMIT) },
        )
        // Skip first message (it's the parent)
        for (const reply of (threadResp.messages ?? []).slice(1)) {
          const replyUserId = reply.user ?? ""
          const replyName = userCache.get(replyUserId) ?? replyUserId
          const replyText = convertMrkdwn(reply.text ?? "", userCache)
          if (replyText.trim()) {
            entry.replies.push({
              ts: reply.ts,
              user: replyName,
              text: replyText,
            })
          }
        }
      } catch {
        // Thread fetch failed — include parent only
      }
    }

    if (text.trim() || entry.replies.length > 0) {
      processed.push(entry)
    }
  }

  return processed
}
