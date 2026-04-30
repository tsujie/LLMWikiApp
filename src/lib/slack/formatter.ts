/**
 * Slack mrkdwn → standard markdown converter.
 *
 * Converts Slack's mrkdwn formatting to standard markdown so batch
 * files are readable and the ingest LLM sees clean input.
 */

/**
 * Convert Slack mrkdwn text to standard markdown.
 *
 * Handles bold, italic, strikethrough, links, user mentions,
 * channel mentions, special mentions, and HTML entity decoding.
 */
export function convertMrkdwn(
  text: string,
  userCache?: Map<string, string>,
  channelCache?: Map<string, string>,
): string {
  let result = text

  // Decode HTML entities first
  result = decodeHtmlEntities(result)

  // Links: <url|label> → [label](url) and <url> → url
  result = result.replace(
    /<(https?:\/\/[^|>]+)\|([^>]+)>/g,
    "[$2]($1)",
  )
  result = result.replace(/<(https?:\/\/[^>]+)>/g, "$1")

  // User mentions: <@UXXXX> → @DisplayName
  result = result.replace(/<@(U[A-Z0-9]+)>/g, (_match, uid: string) => {
    return `@${userCache?.get(uid) ?? uid}`
  })

  // Channel mentions: <#CXXXX|name> or <#CXXXX>
  result = result.replace(
    /<#(C[A-Z0-9]+)(?:\|([^>]+))?>/g,
    (_match, cid: string, name?: string) => {
      const resolved = name ?? channelCache?.get(cid) ?? cid
      return `#${resolved}`
    },
  )

  // Special mentions
  result = result.replace(/<!here>/g, "@here")
  result = result.replace(/<!channel>/g, "@channel")
  result = result.replace(/<!everyone>/g, "@everyone")

  // Bold: *text* → **text** (avoid code blocks)
  result = result.replace(/(?<![`*])\*([^*\n]+)\*(?![`*])/g, "**$1**")

  // Italic: _text_ → *text*
  result = result.replace(/(?<![`_])_([^_\n]+)_(?![`_])/g, "*$1*")

  // Strikethrough: ~text~ → ~~text~~
  result = result.replace(/(?<![`~])~([^~\n]+)~(?![`~])/g, "~~$1~~")

  return result
}

/** Decode common HTML entities that Slack sends. */
function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ")
}
