import { describe, it, expect } from "vitest"
import { detectLanguage } from "./detect-language"

describe("detectLanguage", () => {
  describe("defaults", () => {
    it("returns English for empty string", () => {
      expect(detectLanguage("")).toBe("English")
    })

    it("returns English for pure ASCII without language clues", () => {
      expect(detectLanguage("abc xyz 123")).toBe("English")
    })
  })

  describe("non-Latin scripts", () => {
    it("detects Chinese (CJK Unified Ideographs)", () => {
      expect(detectLanguage("注意力机制是什么")).toBe("Chinese")
    })

    it("detects Japanese (Hiragana)", () => {
      expect(detectLanguage("これはテストです")).toBe("Japanese")
    })

    it("detects Korean (Hangul)", () => {
      expect(detectLanguage("안녕하세요")).toBe("Korean")
    })

    it("detects Arabic", () => {
      expect(detectLanguage("مرحبا بالعالم")).toBe("Arabic")
    })

    it("detects Thai", () => {
      expect(detectLanguage("สวัสดีครับ")).toBe("Thai")
    })

    it("detects Hindi (Devanagari)", () => {
      expect(detectLanguage("नमस्ते दुनिया")).toBe("Hindi")
    })

    it("detects Russian (Cyrillic)", () => {
      expect(detectLanguage("привет мир")).toBe("Russian")
    })

    it("detects Greek", () => {
      expect(detectLanguage("Γειά σου κόσμε")).toBe("Greek")
    })

    it("requires at least 2 non-Latin chars to commit", () => {
      // Single CJK char alone falls through to Latin detection, then English
      expect(detectLanguage("x中")).toBe("English")
    })

    it("picks the dominant script when mixed", () => {
      // Mostly Chinese with a few English words
      expect(detectLanguage("机器学习 machine learning 深度学习 神经网络")).toBe("Chinese")
    })
  })

  describe("Latin-script languages", () => {
    it("detects Vietnamese via hook mark (ử, ả)", () => {
      expect(detectLanguage("Xử lý nước thải")).toBe("Vietnamese")
    })

    it("detects Vietnamese via tone-combination marks (ệ, ớ)", () => {
      expect(detectLanguage("Việt Nam là một quốc gia xinh đẹp")).toBe("Vietnamese")
    })

    it("detects French via word patterns (no shared diacritics)", () => {
      expect(detectLanguage("le chat noir et les chiens blancs, un homme et une femme")).toBe("French")
    })

    it("detects French via its own diacritics (é, è, ê, à)", () => {
      // Regression guard: these chars must NOT be misclassified as Vietnamese.
      expect(detectLanguage("le chat est là, les étudiants préfèrent le café")).toBe("French")
    })

    it("detects German via word patterns", () => {
      expect(detectLanguage("der Hund und die Katze sind nicht das Problem")).toBe("German")
    })

    it("detects Spanish via word patterns", () => {
      expect(detectLanguage("el niño y los libros del colegio que son para todos")).toBe("Spanish")
    })

    it("detects Polish via diacritics", () => {
      expect(detectLanguage("dzień dobry świat")).toBe("Polish")
    })

    it("detects Portuguese with ã / ç (regression: no longer misclassified as VN)", () => {
      expect(detectLanguage("o coração do Brasil é um lugar de paz e que encanta")).toBe("Portuguese")
    })
  })

  describe("edge cases", () => {
    it("ignores plain ASCII digits and punctuation", () => {
      expect(detectLanguage("123 !@#$")).toBe("English")
    })

    it("handles very long pure-ASCII strings", () => {
      expect(detectLanguage("a".repeat(10000))).toBe("English")
    })
  })

  describe("majority-based detection (no single-word false positives)", () => {
    it("English text with one Chinese word stays English", () => {
      expect(detectLanguage("The quick brown fox jumps over the lazy dog 中")).toBe("English")
    })

    it("English text with a few Chinese words stays English", () => {
      expect(detectLanguage(
        "I went to the store and bought some milk and bread and eggs 你好",
      )).toBe("English")
    })

    it("Chinese text with a few English words stays Chinese", () => {
      expect(detectLanguage(
        "注意力机制是深度学习中的核心概念 attention 在自然语言处理中广泛应用",
      )).toBe("Chinese")
    })

    it("English Slack chat with Spanish place names stays English", () => {
      expect(detectLanguage(
        "I was thinking I could drop off the white S5, in El Segundo later or tomorrow after stand up. You can give me the black one.",
      )).toBe("English")
    })

    it("English tech conversation is not misdetected as Spanish", () => {
      expect(detectLanguage(
        "hmm, still crash at eigen code. then you should create ticket for that. If the app is put to background, then resumed, the assets are cleared. I fixed it but was not able to test it.",
      )).toBe("English")
    })

    it("English text with 'queue' and 'el' is not Spanish", () => {
      expect(detectLanguage(
        "Add the item to the queue and el component will handle the rest of the processing pipeline",
      )).toBe("English")
    })

    it("mostly Spanish text is detected as Spanish", () => {
      expect(detectLanguage(
        "El niño fue a la escuela y compró los libros del profesor para estudiar más sobre la historia",
      )).toBe("Spanish")
    })

    it("mostly French text is detected as French", () => {
      expect(detectLanguage(
        "Le président a annoncé les nouvelles mesures pour les citoyens dans une conférence de presse",
      )).toBe("French")
    })

    it("mostly German text is detected as German", () => {
      expect(detectLanguage(
        "Der Hund und die Katze sind nicht das Problem, aber das ist eine andere Geschichte",
      )).toBe("German")
    })
  })
})
