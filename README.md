# agent-style-chat-fix

An [OpenCode](https://opencode.ai) plugin (v2 plugin API) that audits the
agent's chat replies with the [agent-style](https://github.com/yzhao062/agent-style)
review CLI and posts a style-corrected version into the conversation.

## Requirements

- OpenCode v2.4.x
- The `agent-style` npm package (declared as a dependency; the plugin also
  works with a global `agent-style` on PATH, or a custom binary via options)

## Install

In your project or global `opencode.json`:

```jsonc
{
  "plugins": ["agent-style-chat-fix"]
}
```

With options:

```jsonc
{
  "plugins": [
    {
      "package": "agent-style-chat-fix",
      "options": {
        "rewrite": true,
        "mechanicalFixes": "minimal",
        "minLength": 200,
        "maxRounds": 2
      }
    }
  ]
}
```

## How it works

1. The experimental `idle` hook fires when the agent's turn ends.
2. The reply text is written to a temp file and audited by `agent-style review
   --audit-only` (local binary, no model tokens).
3. Round 1 applies deterministic mechanical fixes (cliches and filler
   phrases by default; dashes and contractions too at `mechanicalFixes:
   "all"`).
4. Round 2, if `rewrite` is on: a stateless model call rewrites against the
   findings. The rewrite is accepted only if numbers, links, and code spans
   are unchanged and the re-audit count is strictly lower than the round-1
   result.
5. The best version seen is posted as a synthetic message labeled
   `agent-style-chat-fix`. If no round improves on the original, nothing is
   posted.

Every round must strictly reduce the violation count or the loop stops; the
reply's own model is used for rewrites unless `options.model` is set.

## Options

| Option | Default | Meaning |
| --- | --- | --- |
| `rewrite` | `false` | model rewrite rounds after the mechanical pass |
| `model` | reply's model | `{providerID, id}` used for rewrites |
| `mechanicalFixes` | `"minimal"` | `"all"`, `"minimal"`, or `false` |
| `minLength` | `200` | skip replies shorter than this (chars) |
| `maxRounds` | `2` | fix rounds per reply (1 = mechanical only) |
| `auditBin` | auto | explicit audit binary path |

## Cost

Checking is free (local binary). A correction posts a synthetic message,
which wakes the session: one extra model turn per corrected reply. With
`rewrite` on, add up to `maxRounds - 1` rewrite calls per correction. Rewrite
token usage is logged when the provider reports it.

## Logging

The plugin writes decisions to `agent-style-chat-fix.log` next to its source:
skip reasons, violation counts per round, rewrite tokens, and rejects. Tail
it to watch the plugin in action.

## Known issues

- The `experimental.idle` hook is experimental and may change in OpenCode.
- OpenCode v2.4.3 parses plugin options from `opencode.json` but never
  delivers them to `ctx.options` (plugin host hardcodes `options: {}`,
  `packages/core/src/plugin/host.ts`), so this plugin reads its options from
  the config file directly. `ctx.options` takes precedence once upstream
  wires it.
- The original reply stays visible; the correction follows it. OpenCode v2.4.3
  has no supported way to rewrite assistant text before display.
