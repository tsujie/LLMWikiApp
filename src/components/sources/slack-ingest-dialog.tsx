import { useState, useCallback, useEffect } from "react"
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Plus, X, Eye, EyeOff, Loader2 } from "lucide-react"
import { useWikiStore } from "@/stores/wiki-store"
import { runSlackIngest, type SlackIngestConfig, type SlackSource, type IngestProgress } from "@/lib/slack/ingest"

// ── Types ─────────────────────────────────────────────────────────

interface SourceRow {
  id: string
  name: string
}

interface SlackIngestDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
}

// ── Component ─────────────────────────────────────────────────────

export function SlackIngestDialog({ open: isOpen, onOpenChange }: SlackIngestDialogProps) {
  // Channels
  const [channelToken, setChannelToken] = useState("")
  const [showChannelToken, setShowChannelToken] = useState(false)
  const [channels, setChannels] = useState<SourceRow[]>([{ id: "", name: "" }])

  // DMs
  const [dmToken, setDmToken] = useState("")
  const [showDmToken, setShowDmToken] = useState(false)
  const [dms, setDms] = useState<SourceRow[]>([{ id: "", name: "" }])

  // Settings
  const [batchSize, setBatchSize] = useState(30)

  // Progress
  const [ingesting, setIngesting] = useState(false)
  const [progressLog, setProgressLog] = useState<string[]>([])
  const [summary, setSummary] = useState<string | null>(null)

  const project = useWikiStore((s) => s.project)

  // Reset progress state when dialog reopens
  useEffect(() => {
    if (isOpen) {
      setProgressLog([])
      setSummary(null)
    }
  }, [isOpen])

  // ── Source row helpers ────────────────────────────────────────

  const updateChannel = useCallback((index: number, field: "id" | "name", value: string) => {
    setChannels((prev) => prev.map((ch, i) => i === index ? { ...ch, [field]: value } : ch))
  }, [])

  const addChannel = useCallback(() => {
    setChannels((prev) => [...prev, { id: "", name: "" }])
  }, [])

  const removeChannel = useCallback((index: number) => {
    setChannels((prev) => prev.length > 1 ? prev.filter((_, i) => i !== index) : prev)
  }, [])

  const updateDm = useCallback((index: number, field: "id" | "name", value: string) => {
    setDms((prev) => prev.map((dm, i) => i === index ? { ...dm, [field]: value } : dm))
  }, [])

  const addDm = useCallback(() => {
    setDms((prev) => [...prev, { id: "", name: "" }])
  }, [])

  const removeDm = useCallback((index: number) => {
    setDms((prev) => prev.length > 1 ? prev.filter((_, i) => i !== index) : prev)
  }, [])

  // ── Validation ───────────────────────────────────────────────

  const validChannels = channels.filter((ch) => ch.id.trim())
  const validDms = dms.filter((dm) => dm.id.trim())
  const hasChannelSources = validChannels.length > 0 && channelToken.trim()
  const hasDmSources = validDms.length > 0 && dmToken.trim()
  const canIngest = (hasChannelSources || hasDmSources) && !ingesting
  const clampedBatchSize = Math.max(1, Math.min(200, batchSize || 30))

  // ── Ingest handler ───────────────────────────────────────────

  async function handleIngest() {
    if (!project || !canIngest) return

    setIngesting(true)
    setProgressLog([])
    setSummary(null)

    const config: SlackIngestConfig = {
      channelToken: channelToken.trim(),
      dmToken: dmToken.trim(),
      channels: validChannels.map((ch): SlackSource => ({
        id: ch.id.trim(),
        name: ch.name.trim() || ch.id.trim(),
        type: "channel",
      })),
      dms: validDms.map((dm): SlackSource => ({
        id: dm.id.trim(),
        name: dm.name.trim() || dm.id.trim(),
        type: "dm",
      })),
      batchSize: clampedBatchSize,
    }

    const onProgress = (p: IngestProgress) => {
      const prefix = p.source ? `[${p.source}] ` : ""
      setProgressLog((prev) => [...prev, `${prefix}${p.detail}`])
    }

    try {
      const result = await runSlackIngest(
        project.path,
        project.id,
        config,
        onProgress,
      )
      setSummary(
        `Done: ${result.totalSources} sources, ${result.totalBatches} batch files, ${result.totalMessages} messages`,
      )
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      setProgressLog((prev) => [...prev, `Error: ${msg}`])
      setSummary(`Ingest failed: ${msg}`)
    } finally {
      setIngesting(false)
    }
  }

  // ── Render ───────────────────────────────────────────────────

  return (
    <Dialog open={isOpen} onOpenChange={ingesting ? undefined : onOpenChange}>
      <DialogContent className="max-w-lg max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Import from Slack</DialogTitle>
        </DialogHeader>

        <div className="flex flex-col gap-5 py-2">
          {/* ── Channels section ─────────────────────────────── */}
          <section>
            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Channels
            </h3>
            <div className="flex flex-col gap-2">
              <Label htmlFor="channel-token">Token</Label>
              <div className="flex gap-1">
                <Input
                  id="channel-token"
                  type={showChannelToken ? "text" : "password"}
                  value={channelToken}
                  onChange={(e) => setChannelToken(e.target.value)}
                  placeholder="xoxb-..."
                  className="flex-1"
                />
                <Button
                  variant="ghost"
                  size="icon"
                  onClick={() => setShowChannelToken((v) => !v)}
                  type="button"
                  tabIndex={-1}
                >
                  {showChannelToken ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </Button>
              </div>
            </div>

            <div className="mt-3 flex flex-col gap-2">
              {channels.map((ch, i) => (
                <div key={i} className="flex items-center gap-2">
                  <Input
                    value={ch.id}
                    onChange={(e) => updateChannel(i, "id", e.target.value)}
                    placeholder="Channel ID (e.g. C012AB3CD)"
                    className="flex-1"
                  />
                  <Input
                    value={ch.name}
                    onChange={(e) => updateChannel(i, "name", e.target.value)}
                    placeholder="Name (optional)"
                    className="w-32"
                  />
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => removeChannel(i)}
                    disabled={channels.length <= 1}
                    type="button"
                    tabIndex={-1}
                  >
                    <X className="h-3.5 w-3.5" />
                  </Button>
                </div>
              ))}
              <Button variant="outline" size="sm" onClick={addChannel} type="button" className="self-start">
                <Plus className="mr-1 h-3.5 w-3.5" />
                Add Channel
              </Button>
            </div>
          </section>

          {/* ── DMs section ──────────────────────────────────── */}
          <section>
            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Direct Messages
            </h3>
            <div className="flex flex-col gap-2">
              <Label htmlFor="dm-token">Token</Label>
              <div className="flex gap-1">
                <Input
                  id="dm-token"
                  type={showDmToken ? "text" : "password"}
                  value={dmToken}
                  onChange={(e) => setDmToken(e.target.value)}
                  placeholder="xoxb-..."
                  className="flex-1"
                />
                <Button
                  variant="ghost"
                  size="icon"
                  onClick={() => setShowDmToken((v) => !v)}
                  type="button"
                  tabIndex={-1}
                >
                  {showDmToken ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </Button>
              </div>
            </div>

            <div className="mt-3 flex flex-col gap-2">
              {dms.map((dm, i) => (
                <div key={i} className="flex items-center gap-2">
                  <Input
                    value={dm.id}
                    onChange={(e) => updateDm(i, "id", e.target.value)}
                    placeholder="DM ID (e.g. D056IJ7KL)"
                    className="flex-1"
                  />
                  <Input
                    value={dm.name}
                    onChange={(e) => updateDm(i, "name", e.target.value)}
                    placeholder="Name (optional)"
                    className="w-32"
                  />
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => removeDm(i)}
                    disabled={dms.length <= 1}
                    type="button"
                    tabIndex={-1}
                  >
                    <X className="h-3.5 w-3.5" />
                  </Button>
                </div>
              ))}
              <Button variant="outline" size="sm" onClick={addDm} type="button" className="self-start">
                <Plus className="mr-1 h-3.5 w-3.5" />
                Add DM
              </Button>
            </div>
          </section>

          {/* ── Settings ─────────────────────────────────────── */}
          <section>
            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Settings
            </h3>
            <div className="flex items-center gap-2">
              <Label htmlFor="batch-size" className="shrink-0">Batch size</Label>
              <Input
                id="batch-size"
                type="number"
                min={1}
                max={200}
                value={batchSize}
                onChange={(e) => setBatchSize(Number(e.target.value))}
                className="w-20"
              />
              <span className="text-xs text-muted-foreground">messages per batch</span>
            </div>
          </section>

          {/* ── Progress log ─────────────────────────────────── */}
          {progressLog.length > 0 && (
            <section>
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Progress
              </h3>
              <div className="max-h-40 overflow-y-auto rounded border bg-muted/30 p-2 text-xs font-mono">
                {progressLog.map((line, i) => (
                  <div key={i} className={line.startsWith("Error") || line.includes("failed") ? "text-destructive" : ""}>
                    {line}
                  </div>
                ))}
              </div>
            </section>
          )}

          {summary && (
            <p className="text-sm font-medium text-foreground">{summary}</p>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={ingesting}>
            Close
          </Button>
          <Button onClick={handleIngest} disabled={!canIngest}>
            {ingesting && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
            {ingesting ? "Ingesting..." : "Start Ingest"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
