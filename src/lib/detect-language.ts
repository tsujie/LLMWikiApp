/**
 * Detect the primary language of a text string based on majority
 * script/word analysis. A language must represent a significant
 * proportion of the text to win — a single foreign word in an
 * otherwise English document won't flip the result.
 *
 * Strategy:
 *   1. Count characters per non-Latin script. If a script accounts
 *      for ≥30% of all alphabetic characters, it wins.
 *   2. For Latin-script text, count word-level matches for each
 *      candidate language. The language with the most matching words
 *      wins, but only if it exceeds a minimum proportion threshold.
 *   3. Default to English.
 */
export function detectLanguage(text: string): string {
  if (!text.trim()) return "English"

  // ── Phase 1: Script-level character counting ──────────────────

  let asciiLetters = 0
  let latinExtended = 0 // accented Latin chars (0x80–0x024F)
  const scriptCounts: Record<string, number> = {}

  for (const ch of text) {
    const cp = ch.codePointAt(0)
    if (!cp) continue

    // ASCII letters
    if ((cp >= 0x41 && cp <= 0x5A) || (cp >= 0x61 && cp <= 0x7A)) {
      asciiLetters++
      continue
    }

    // Latin Extended (accented chars used by European languages)
    if (cp >= 0x80 && cp <= 0x024F) {
      latinExtended++
      continue
    }

    // Non-Latin scripts
    const script = getScript(cp)
    if (script) {
      scriptCounts[script] = (scriptCounts[script] ?? 0) + 1
    }
  }

  const totalAlpha = asciiLetters + latinExtended +
    Object.values(scriptCounts).reduce((a, b) => a + b, 0)

  if (totalAlpha === 0) return "English"

  // Special case: Japanese uses BOTH Hiragana/Katakana and Kanji.
  // If we see any Japanese kana alongside Kanji, merge them.
  const jpCount = (scriptCounts.Japanese ?? 0)
  const cjkCount = (scriptCounts.Chinese ?? 0)
  if (jpCount > 0 && cjkCount > 0) {
    scriptCounts.Japanese = jpCount + cjkCount
    delete scriptCounts.Chinese
  }

  // Find the dominant non-Latin script
  let maxScript = ""
  let maxScriptCount = 0
  for (const [script, count] of Object.entries(scriptCounts)) {
    if (count > maxScriptCount) {
      maxScript = script
      maxScriptCount = count
    }
  }

  // Non-Latin script wins if it's ≥30% of all alphabetic characters
  // AND has at least 2 characters (avoid single-char false positives)
  if (maxScript && maxScriptCount >= 2 && maxScriptCount / totalAlpha >= 0.3) {
    return maxScript
  }

  // ── Phase 2: Latin-script word-level detection ────────────────

  const latinLang = detectLatinLanguage(text)
  if (latinLang) return latinLang

  return "English"
}

function getScript(cp: number): string | null {
  // CJK Unified Ideographs (Chinese/Japanese Kanji)
  if ((cp >= 0x4E00 && cp <= 0x9FFF) || (cp >= 0x3400 && cp <= 0x4DBF) ||
      (cp >= 0x20000 && cp <= 0x2A6DF) || (cp >= 0xF900 && cp <= 0xFAFF)) {
    return "Chinese"
  }
  // Japanese Hiragana + Katakana
  if ((cp >= 0x3040 && cp <= 0x309F) || (cp >= 0x30A0 && cp <= 0x30FF) ||
      (cp >= 0x31F0 && cp <= 0x31FF) || (cp >= 0xFF65 && cp <= 0xFF9F)) {
    return "Japanese"
  }
  // Korean Hangul
  if ((cp >= 0xAC00 && cp <= 0xD7AF) || (cp >= 0x1100 && cp <= 0x11FF) ||
      (cp >= 0x3130 && cp <= 0x318F)) {
    return "Korean"
  }
  // Arabic
  if ((cp >= 0x0600 && cp <= 0x06FF) || (cp >= 0x0750 && cp <= 0x077F) ||
      (cp >= 0x08A0 && cp <= 0x08FF) || (cp >= 0xFB50 && cp <= 0xFDFF) ||
      (cp >= 0xFE70 && cp <= 0xFEFF)) {
    return "Arabic"
  }
  // Hebrew
  if ((cp >= 0x0590 && cp <= 0x05FF) || (cp >= 0xFB1D && cp <= 0xFB4F)) {
    return "Hebrew"
  }
  // Thai
  if (cp >= 0x0E00 && cp <= 0x0E7F) {
    return "Thai"
  }
  // Devanagari (Hindi)
  if (cp >= 0x0900 && cp <= 0x097F) {
    return "Hindi"
  }
  // Bengali
  if (cp >= 0x0980 && cp <= 0x09FF) {
    return "Bengali"
  }
  // Tamil
  if (cp >= 0x0B80 && cp <= 0x0BFF) {
    return "Tamil"
  }
  // Telugu
  if (cp >= 0x0C00 && cp <= 0x0C7F) {
    return "Telugu"
  }
  // Kannada
  if (cp >= 0x0C80 && cp <= 0x0CFF) {
    return "Kannada"
  }
  // Malayalam
  if (cp >= 0x0D00 && cp <= 0x0D7F) {
    return "Malayalam"
  }
  // Gujarati
  if (cp >= 0x0A80 && cp <= 0x0AFF) {
    return "Gujarati"
  }
  // Gurmukhi (Punjabi)
  if (cp >= 0x0A00 && cp <= 0x0A7F) {
    return "Punjabi"
  }
  // Myanmar (Burmese)
  if (cp >= 0x1000 && cp <= 0x109F) {
    return "Burmese"
  }
  // Khmer (Cambodian)
  if (cp >= 0x1780 && cp <= 0x17FF) {
    return "Khmer"
  }
  // Lao
  if (cp >= 0x0E80 && cp <= 0x0EFF) {
    return "Lao"
  }
  // Georgian
  if ((cp >= 0x10A0 && cp <= 0x10FF) || (cp >= 0x2D00 && cp <= 0x2D2F)) {
    return "Georgian"
  }
  // Armenian
  if (cp >= 0x0530 && cp <= 0x058F) {
    return "Armenian"
  }
  // Ethiopic (Amharic)
  if (cp >= 0x1200 && cp <= 0x137F) {
    return "Amharic"
  }
  // Tibetan
  if (cp >= 0x0F00 && cp <= 0x0FFF) {
    return "Tibetan"
  }
  // Sinhala
  if (cp >= 0x0D80 && cp <= 0x0DFF) {
    return "Sinhala"
  }
  // Cyrillic (Russian, Ukrainian, Bulgarian, etc.)
  if ((cp >= 0x0400 && cp <= 0x04FF) || (cp >= 0x0500 && cp <= 0x052F)) {
    return "Russian"
  }
  // Greek
  if ((cp >= 0x0370 && cp <= 0x03FF) || (cp >= 0x1F00 && cp <= 0x1FFF)) {
    return "Greek"
  }

  return null
}

// ── Latin-script language detection ─────────────────────────────
//
// Each candidate language has a set of indicator words. We count how
// many words in the text match each language's set, then pick the
// language with the highest count — but only if it exceeds a minimum
// proportion of total words (to avoid a single foreign word flipping
// the result).

interface LatinCandidate {
  name: string
  /** Words that are strong indicators for this language. */
  words: Set<string>
  /** If present, at least one of these chars must appear in the text
   *  for this language to be considered (diacritics gate). */
  requiredChars?: RegExp
  /** Minimum proportion of total words that must match (default 0.05 = 5%). */
  minProportion?: number
}

const LATIN_CANDIDATES: LatinCandidate[] = [
  // Vietnamese — detected by unique diacritics, not word matching
  {
    name: "Vietnamese",
    words: new Set(),
    requiredChars: /[ảạắằẳẵặấầẩẫậđẻẽẹếềểễệỉĩịỏọốồổỗộơớờởỡợủũụưứừửữựỷỹỵ]/,
    minProportion: 0, // any VN-exclusive diacritic is enough
  },
  // Polish — detected by unique diacritics
  {
    name: "Polish",
    words: new Set(),
    requiredChars: /[ąćęłńśźż]/,
    minProportion: 0,
  },
  // Czech/Slovak
  {
    name: "Czech",
    words: new Set(),
    requiredChars: /[ěšžřďťňů]/,
    minProportion: 0,
  },
  // Hungarian
  {
    name: "Hungarian",
    words: new Set(),
    requiredChars: /[őű]/,
    minProportion: 0,
  },
  // Turkish
  {
    name: "Turkish",
    words: new Set(["bir", "ve", "için", "ile", "bu", "değil", "ama", "olan", "gibi"]),
    requiredChars: /[ğış]/,
    minProportion: 0.08,
  },
  // Romanian
  {
    name: "Romanian",
    words: new Set(["și", "este", "sau", "care", "pentru", "sunt", "acest", "avea"]),
    requiredChars: /[ăâîșț]/,
    minProportion: 0.08,
  },
  // German
  {
    name: "German",
    words: new Set(["und", "der", "die", "das", "ist", "nicht", "ein", "eine", "auch", "sich", "mit", "auf", "für", "werden", "haben"]),
    minProportion: 0.08,
  },
  // French
  {
    name: "French",
    words: new Set(["le", "la", "les", "des", "est", "une", "dans", "pour", "avec", "sont", "nous", "vous", "cette", "mais", "aussi"]),
    minProportion: 0.08,
  },
  // Portuguese — before Spanish (stricter diacritic gate)
  {
    name: "Portuguese",
    words: new Set(["o", "os", "as", "do", "da", "dos", "das", "não", "uma", "um", "são", "como", "mais", "também", "pode", "que", "é"]),
    requiredChars: /[ãõç]/,
    minProportion: 0.06,
  },
  // Spanish
  {
    name: "Spanish",
    words: new Set(["los", "las", "del", "por", "una", "como", "pero", "más", "esta", "todo", "puede", "sobre", "tiene"]),
    requiredChars: /[áéíóúñ¿¡]/,
    minProportion: 0.06,
  },
  // Italian
  {
    name: "Italian",
    words: new Set(["il", "della", "gli", "che", "è", "sono", "anche", "questo", "quella", "molto", "perché", "quando"]),
    minProportion: 0.08,
  },
  // Dutch
  {
    name: "Dutch",
    words: new Set(["het", "een", "van", "dat", "niet", "zijn", "ook", "maar", "voor", "nog", "wel", "naar"]),
    minProportion: 0.08,
  },
  // Swedish
  {
    name: "Swedish",
    words: new Set(["och", "att", "det", "är", "för", "med", "som", "har", "inte", "kan"]),
    requiredChars: /[åäö]/,
    minProportion: 0.08,
  },
  // Norwegian
  {
    name: "Norwegian",
    words: new Set(["og", "er", "det", "for", "med", "på", "som", "har", "ikke", "kan"]),
    requiredChars: /[åæø]/,
    minProportion: 0.08,
  },
  // Danish
  {
    name: "Danish",
    words: new Set(["og", "er", "det", "til", "med", "af", "som", "har", "ikke", "kan"]),
    requiredChars: /[åæø]/,
    minProportion: 0.08,
  },
  // Finnish
  {
    name: "Finnish",
    words: new Set(["ja", "on", "ei", "se", "että", "tai", "kun", "niin", "ovat", "myös"]),
    requiredChars: /[äö]/,
    minProportion: 0.08,
  },
  // Indonesian
  {
    name: "Indonesian",
    words: new Set(["yang", "dari", "untuk", "dengan", "adalah", "dalam", "akan", "tidak", "sudah", "bisa"]),
    minProportion: 0.08,
  },
  // Swahili
  {
    name: "Swahili",
    words: new Set(["na", "ya", "wa", "ni", "kwa", "katika", "hii", "hiyo", "sana", "lakini"]),
    minProportion: 0.08,
  },
]

function detectLatinLanguage(text: string): string | null {
  const lower = text.toLowerCase()

  // Split into words (basic word boundary split)
  const words = lower.match(/\p{L}+/gu) ?? []
  const totalWords = words.length
  if (totalWords === 0) return null

  // For diacritic-only languages (Vietnamese, Polish, Czech, Hungarian),
  // check presence first — these have unique enough chars that a
  // proportion check on words isn't needed.
  for (const candidate of LATIN_CANDIDATES) {
    if (candidate.words.size === 0 && candidate.requiredChars) {
      if (candidate.requiredChars.test(lower)) {
        return candidate.name
      }
    }
  }

  // Count word matches per candidate
  let bestLang: string | null = null
  let bestCount = 0
  let bestProportion = 0

  for (const candidate of LATIN_CANDIDATES) {
    if (candidate.words.size === 0) continue

    // Diacritics gate: if required, text must contain at least one
    if (candidate.requiredChars && !candidate.requiredChars.test(lower)) continue

    let matchCount = 0
    for (const word of words) {
      if (candidate.words.has(word)) matchCount++
    }

    if (matchCount === 0) continue

    const proportion = matchCount / totalWords
    const minProp = candidate.minProportion ?? 0.05

    // Must exceed minimum proportion AND beat the current best
    if (proportion >= minProp && matchCount > bestCount) {
      bestLang = candidate.name
      bestCount = matchCount
      bestProportion = proportion
    }
  }

  // Final sanity check: the winning language must have matched at
  // least 2 words to avoid single-word false positives
  if (bestLang && bestCount >= 2 && bestProportion >= 0.05) {
    return bestLang
  }

  return null
}
