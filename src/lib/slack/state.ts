/**
 * Slack ingest state persistence.
 *
 * Stores incremental fetch state (latest timestamp per source) and
 * chunk processing progress in `raw/sources/slack/.slack-state.json`
 * so subsequent runs skip already-processed messages.
 */

import { readFile, writeFile } from "@/commands/fs"

const STATE_FILENAME = ".slack-state.json"

export interface SourceState {
  sourceType: string
  displayName: string
  latestTs: string
  totalIngested: number
  lastIngestDate: string
}

type SlackState = Record<string, SourceState>

function statePath(slackDir: string): string {
  return `${slackDir}/${STATE_FILENAME}`
}

export async function loadState(slackDir: string): Promise<SlackState> {
  try {
    const raw = await readFile(statePath(slackDir))
    return JSON.parse(raw) as SlackState
  } catch {
    return {}
  }
}

async function saveState(slackDir: string, state: SlackState): Promise<void> {
  await writeFile(statePath(slackDir), JSON.stringify(state, null, 2))
}

export async function updateSourceState(
  slackDir: string,
  sourceId: string,
  sourceType: string,
  displayName: string,
  latestTs: string,
  messageCount: number,
): Promise<void> {
  const state = await loadState(slackDir)
  const existing = state[sourceId]
  const prevTotal = existing?.totalIngested ?? 0

  state[sourceId] = {
    sourceType,
    displayName,
    latestTs,
    totalIngested: prevTotal + messageCount,
    lastIngestDate: new Date().toISOString(),
  }

  await saveState(slackDir, state)
}
