import { Plugin } from "@opencode/plugin"
import { execFile } from "node:child_process"
import { existsSync } from "node:fs"
import { appendFile, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { mechanicalFix, parseMechanicalLevel, parsePluginOptions, signature, type MechanicalLevel } from "./lib.js"

const MARKER = "agent-style-chat-fix"
const LOG_FILE = join(import.meta.dir, "..", `${MARKER}.log`)
const AUDIT_ARGS = ["review", "--audit-only"]

function log(line: string) {
  appendFile(LOG_FILE, `${new Date().toISOString()} ${line}\n`).catch(() => {})
}

// Resolve the audit binary: explicit option, then the agent-style bin shipped
// with this package's dependencies, then whatever is on PATH.
function resolveBin(explicit: unknown): string {
  if (typeof explicit === "string" && explicit.length > 0) return explicit
  let dir = import.meta.dir
  for (let i = 0; i < 6; i++) {
    const candidate = join(dir, "node_modules", ".bin", "agent-style")
    if (existsSync(candidate)) return candidate
    const parent = join(dir, "..")
    if (parent === dir) break
    dir = parent
  }
  return "agent-style"
}

function audit(bin: string, text: string): Promise<any | null> {
  return new Promise((resolve) => {
    mkdtemp(join(tmpdir(), "agent-style-"))
      .then(async (dir) => {
        const file = join(dir, "reply.md")
        await writeFile(file, text + "\n")
        execFile(bin, [...AUDIT_ARGS, file], { timeout: 30_000 }, async (err, stdout) => {
          await rm(dir, { recursive: true, force: true }).catch(() => {})
          if (err) return resolve(null)
          try {
            resolve(JSON.parse(stdout.toString()))
          } catch {
            resolve(null)
          }
        })
      })
      .catch(() => resolve(null))
  })
}

export default Plugin.define({
  id: MARKER,
  async setup(ctx) {
    // v2.4.3 parses plugin options from opencode.json but never delivers them
    // to ctx.options (plugin host hardcodes options: {}), so read the config
    // directly. ctx.options still wins when upstream wires it.
    let fileOptions: Record<string, any> = {}
    try {
      const raw = JSON.parse(await readFile(join(ctx.location.directory, "opencode.json"), "utf8"))
      fileOptions = parsePluginOptions(raw, MARKER)
    } catch {}
    const opts = { ...fileOptions, ...((ctx.options ?? {}) as Record<string, any>) }

    const minLength = typeof opts.minLength === "number" ? opts.minLength : 200
    const maxRounds = typeof opts.maxRounds === "number" ? Math.max(1, opts.maxRounds) : 2
    const rewrite = opts.rewrite === true
    const mechanicalLevel = parseMechanicalLevel(opts.mechanicalFixes)
    const bin = resolveBin(opts.auditBin)
    log(`loaded, options: ${JSON.stringify({ minLength, maxRounds, rewrite, mechanicalFixes: mechanicalLevel, auditBin: bin, model: opts.model ?? null })}`)

    await ctx.session.hook("experimental.idle", async (event) => {
      try {
        if (event.background?.length) return log(`skip: ${event.background.length} background task(s) pending`)

        const messages = (await ctx.session.context({ sessionID: event.sessionID })) as any[]
        // Skip the acknowledgment turn that follows our own correction.
        const tail = messages.slice(-2)
        if (tail.some((m) => m?.metadata?.source === MARKER)) return log("skip: acknowledgment turn after our own correction")

        const last = messages.findLast((m) => m.type === "assistant")
        if (!last) return log("skip: no assistant message found")
        const text = (last.content ?? [])
          .filter((part: any) => part.type === "text")
          .map((part: any) => part.text)
          .join("\n\n")
        if (text.length < minLength) return log(`skip: reply ${text.length} chars < minLength ${minLength}`)

        const first = await audit(bin, text)
        if (!first || first.total_violations === 0) return log(`clean reply (${text.length} chars), nothing to do`)
        log(`reply ${text.length} chars: ${first.total_violations} violation(s) found; up to ${maxRounds} round(s)`)

        // Fix rounds. Round 1 is the deterministic mechanical pass; later
        // rounds (if rewrite is on) use the model with refreshed findings.
        // Every round must strictly reduce the count or the loop stops, and
        // the best version seen is what gets posted.
        let best = text
        let bestCount = first.total_violations
        let method = ""
        const notes: string[] = []
        // Model.Ref is {id, providerID, variant?} on both sides; pass it through.
        const modelRef = opts.model ?? (last.model?.id ? last.model : undefined)

        for (let round = 1; round <= maxRounds; round++) {
          let candidate: string | undefined
          let label: string
          if (round === 1) {
            if (mechanicalLevel === false) {
              notes.push("round 1 skipped: mechanical fixes off")
              continue
            }
            candidate = mechanicalFix(best, mechanicalLevel)
            label = `mechanical fixes (round 1, ${mechanicalLevel})`
          } else {
            if (!rewrite) {
              notes.push(`round ${round} skipped: rewrite disabled`)
              continue
            }
            if (!modelRef) {
              notes.push(`round ${round} skipped: no model available`)
              continue
            }
            if (bestCount === 0) break
            try {
              const generated = await ctx.experimental.generate.text({
                model: modelRef,
                prompt: [
                  "Rewrite the following reply to fix the listed style violations.",
                  "Invariants: do not add or remove facts, numbers, links, or code; edit only what the findings flag; keep Markdown structure; keep length similar.",
                  "Return only the rewritten text, nothing else.",
                  "",
                  `Findings: ${JSON.stringify(first).slice(0, 4000)}`,
                  "",
                  "Text:",
                  best,
                ].join("\n"),
              })
              const out = (generated?.text ?? "").trim()
              const usage = (generated as any)?.tokens
              log(`round ${round} rewrite tokens: ${usage ? `${usage.input ?? "?"} in / ${usage.output ?? "?"} out` : "not reported"}`)
              if (!out) {
                notes.push(`round ${round} rewrite rejected: empty model output`)
                continue
              }
              if (signature(out) !== signature(best)) {
                notes.push(`round ${round} rewrite rejected: numbers/links/code changed`)
                continue
              }
              candidate = out
              label = `model rewrite (round ${round})`
            } catch (error) {
              notes.push(`round ${round} rewrite failed: ${String(error).slice(0, 160)}`)
              continue
            }
          }
          const r = await audit(bin, candidate)
          if (!r) {
            notes.push(`round ${round} audit failed`)
            continue
          }
          if (r.total_violations < bestCount) {
            best = candidate
            bestCount = r.total_violations
            method = label
            log(`round ${round} (${label}): count now ${bestCount}`)
            if (bestCount === 0) break
          } else {
            notes.push(`round ${round} (${label}) rejected: count ${r.total_violations} not below ${bestCount}`)
            continue
          }
        }

        if (bestCount >= first.total_violations) {
          log(`no improvement (${notes.join("; ") || "no rounds ran"})`)
          return
        }
        await ctx.session.synthetic({
          sessionID: event.sessionID,
          text: `Style-corrected reply (${method}; violations ${first.total_violations} -> ${bestCount}; ${MARKER}):\n\n${best}`,
          metadata: { source: MARKER },
        })
        log(`posted: ${method}; violations ${first.total_violations} -> ${bestCount}${notes.length ? `; notes: ${notes.join("; ")}` : ""}`)
      } catch (error) {
        log(`hook error: ${String(error).slice(0, 300)}`)
      }
    })
  },
})
