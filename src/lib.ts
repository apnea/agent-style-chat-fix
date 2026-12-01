// Pure helpers for agent-style-chat-fix. No plugin imports here, so tests run
// without installing OpenCode.

export type MechanicalLevel = "all" | "minimal" | false

// Register tells that are unambiguous in any register: cliches and filler
// phrases. Safe to auto-fix everywhere.
const MINIMAL: Array<[RegExp, string]> = [
  [/\bstate-of-the-art\b/gi, "current leading"],
  [/\bstate of the art\b/gi, "current leading"],
  [/(^|[.!?]\s+)In order to\b/g, "$1To"],
  [/\bin order to\b/g, "to"],
  [/(^|[.!?]\s+)Due to the fact that\b/g, "$1Because"],
  [/\bdue to the fact that\b/gi, "because"],
]

// Document-grade additions: em/en dashes as casual punctuation and
// contractions. Correct for formal technical prose (the agent-style ruleset),
// too strict for casual chat register.
const FORMAL: Array<[RegExp, string]> = [
  [/ — /g, ", "],
  [/ – /g, ", "],
  [/\bit's\b/g, "it is"],
  [/\bdoesn't\b/g, "does not"],
  [/\bcan't\b/g, "cannot"],
  [/\bwon't\b/g, "will not"],
  [/\bisn't\b/g, "is not"],
  [/\baren't\b/g, "are not"],
  [/\bdon't\b/g, "do not"],
  [/\bdidn't\b/g, "did not"],
  [/\bwasn't\b/g, "was not"],
  [/\bweren't\b/g, "were not"],
  [/\bcouldn't\b/g, "could not"],
  [/\bshouldn't\b/g, "should not"],
  [/\bwouldn't\b/g, "would not"],
  [/\bhasn't\b/g, "has not"],
  [/\bhaven't\b/g, "have not"],
]

export function mechanicalFix(text: string, level: MechanicalLevel = "minimal"): string {
  if (level === false) return text
  const rules = level === "minimal" ? MINIMAL : [...MINIMAL, ...FORMAL]
  let out = text
  for (const [pattern, replacement] of rules) out = out.replace(pattern, replacement)
  return out
}

// Deterministic safety gate for model rewrites: numbers, links, and code
// spans must be identical, otherwise the rewrite is rejected.
export function signature(text: string): string {
  const sorted = (matches: string[]) => JSON.stringify(matches.sort())
  return JSON.stringify({
    numbers: sorted(text.match(/\d+(?:\.\d+)?/g) ?? []),
    links: sorted(text.match(/https?:\/\/\S+|\[\[[^\]]+\]\]/g) ?? []),
    code: sorted(text.match(/`[^`]+`/g) ?? []),
  })
}

// v2.4.3 parses plugin options from opencode.json but never delivers them to
// ctx.options (plugin host hardcodes options: {}), so the plugin reads the
// config itself. Extracts this plugin's options from a parsed config.
export function parsePluginOptions(config: any, marker: string): Record<string, any> {
  const entry = (config?.plugins ?? []).find(
    (p: any) => typeof p === "object" && String(p?.package ?? "").includes(marker),
  )
  return entry?.options ?? {}
}

export function parseMechanicalLevel(value: unknown): MechanicalLevel {
  if (value === false) return false
  if (value === "minimal") return "minimal"
  if (value === "all") return "all"
  return "minimal"
}
