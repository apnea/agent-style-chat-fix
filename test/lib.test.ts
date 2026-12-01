import { describe, expect, test } from "bun:test"
import { mechanicalFix, parseMechanicalLevel, parsePluginOptions, signature } from "../src/lib"

describe("mechanicalFix", () => {
  const formal = "This is the state of the art — it doesn't waste tokens. In order to test, we ran it locally."
  const minimalHit = "This is the state of the art."

  test("all level fixes dashes, contractions, cliches, and filler", () => {
    expect(mechanicalFix(formal, "all")).toBe(
      "This is the current leading, it does not waste tokens. To test, we ran it locally.",
    )
  })

  test("minimal level fixes only cliches and filler", () => {
    const out = mechanicalFix(formal, "minimal")
    expect(out).toContain("current leading")
    expect(out).toContain("doesn't")
    expect(out).toContain("—")
  })

  test("false level is a no-op", () => {
    expect(mechanicalFix(formal, false)).toBe(formal)
  })

  test("minimal still fixes filler with sentence-initial capitalization", () => {
    expect(mechanicalFix("Fine. In order to test, run it.", "minimal")).toBe("Fine. To test, run it.")
  })

  test("default level is minimal (relaxed)", () => {
    expect(mechanicalFix(minimalHit)).toBe("This is the current leading.")
    expect(mechanicalFix("It doesn't matter.")).toBe("It doesn't matter.")
  })
})

describe("signature", () => {
  test("identical when only wording changes", () => {
    const a = "Use tool `foo` twice; see https://x.y and 3 files."
    const b = "Call `foo` 2 times total; at https://x.y there are 3 files."
    // numbers differ (two vs 2 -> both "2"? "twice" is not a digit) so keep digits equal
    const b2 = "Call `foo` twice; at https://x.y there are 3 files."
    expect(signature(b2)).toBe(signature(a))
    expect(signature(b)).not.toBe(signature(a))
  })

  test("rejects changed numbers, links, or code spans", () => {
    const a = "Ran `agent-style` on v2.4.3, see https://x.y"
    expect(signature(a.replace("2.4.3", "2.4.4"))).not.toBe(signature(a))
    expect(signature(a.replace("https://x.y", "https://z.w"))).not.toBe(signature(a))
    expect(signature(a.replace("`agent-style`", "`other`"))).not.toBe(signature(a))
  })
})

describe("parsePluginOptions", () => {
  const config = {
    plugins: [
      "some-other-plugin",
      { package: "./.opencode/agent-style-chat-fix", options: { rewrite: true, maxRounds: 3 } },
    ],
  }

  test("finds options by package marker", () => {
    expect(parsePluginOptions(config, "agent-style-chat-fix")).toEqual({ rewrite: true, maxRounds: 3 })
  })

  test("returns empty for missing or string entries", () => {
    expect(parsePluginOptions({ plugins: ["agent-style-chat-fix"] }, "agent-style-chat-fix")).toEqual({})
    expect(parsePluginOptions({}, "agent-style-chat-fix")).toEqual({})
    expect(parsePluginOptions(null, "agent-style-chat-fix")).toEqual({})
  })
})

describe("parseMechanicalLevel", () => {
  test("maps known values and defaults to minimal", () => {
    expect(parseMechanicalLevel(false)).toBe(false)
    expect(parseMechanicalLevel("minimal")).toBe("minimal")
    expect(parseMechanicalLevel("all")).toBe("all")
    expect(parseMechanicalLevel(undefined)).toBe("minimal")
    expect(parseMechanicalLevel("bogus")).toBe("minimal")
  })
})
