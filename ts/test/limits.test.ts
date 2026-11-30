import { expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { claudeLimits, claudeWindows, codexLimits, codexLimitsFromLog, untilText } from "../src/core/limits"

test("Codex : dernier relevé du journal, fenêtres 5 h et semaine", () => {
  const ev = (p: number, s: number) => JSON.stringify({ timestamp: "2026-11-30T12:00:00Z", type: "event_msg", payload: { type: "token_count", rate_limits: { primary: { used_percent: p, window_minutes: 300, resets_at: 1796060011 }, secondary: { used_percent: s, window_minutes: 10080, resets_at: 1796465374 } } } })
  const r = codexLimitsFromLog([ev(1, 2), "pas du json", ev(40, 63), '{"autre":1}'].join("\n"))!
  expect(r.windows).toEqual([{ label: "5 h", percent: 40, resetsAt: 1796060011000 }, { label: "semaine", percent: 63, resetsAt: 1796465374000 }])
  expect(codexLimitsFromLog('{"payload":{"rate_limits":null}}')).toBeNull()
  const dir = mkdtempSync(join(tmpdir(), "eclipse-codex-"))
  try {
    expect(codexLimits(dir).windows).toEqual([])
    mkdirSync(join(dir, "sessions", "2026", "11", "30"), { recursive: true })
    writeFileSync(join(dir, "sessions", "2026", "11", "30", "rollout-a.jsonl"), ev(5, 9) + "\n")
    expect(codexLimits(dir).windows.map((w) => w.percent)).toEqual([5, 9])
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test("Claude : fenêtres lues dans la réponse d'Anthropic, valeurs bornées", () => {
  const w = claudeWindows({ five_hour: { utilization: 10, resets_at: "2026-11-30T18:00:00Z" }, seven_day: { utilization: 163 }, seven_day_opus: null, extra: 1 })
  expect(w.map((x) => [x.label, x.percent])).toEqual([["5 h", 10], ["semaine", 100]])
  expect(w[0].resetsAt).toBe(Date.parse("2026-11-30T18:00:00Z"))
})

test("Claude : sans connexion, aucun appel réseau", async () => {
  const old = process.env.CLAUDE_CONFIG_DIR
  const dir = mkdtempSync(join(tmpdir(), "eclipse-claude-"))
  process.env.CLAUDE_CONFIG_DIR = dir
  let called = false
  try {
    const r = await claudeLimits((async () => { called = true; return new Response("{}") }) as any)
    expect(r.windows).toEqual([])
    expect(called).toBe(false)
    // jeton présent : envoyé seulement à api.anthropic.com, jamais dans la note
    writeFileSync(join(dir, ".credentials.json"), JSON.stringify({ claudeAiOauth: { accessToken: "jeton-de-test", expiresAt: Date.now() + 1e6 } }))
    let url = ""
    const r2 = await claudeLimits((async (u: string) => { url = u; return new Response("{}", { status: 401 }) }) as any)
    expect(url).toBe("https://api.anthropic.com/api/oauth/usage")
    expect(JSON.stringify(r2)).not.toContain("jeton-de-test")
  } finally {
    if (old === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = old
    rmSync(dir, { recursive: true, force: true })
  }
})

test("durée avant remise à zéro", () => {
  const now = 1_000_000_000_000
  expect(untilText(now + 125 * 60_000, now)).toBe("dans 2 h 05")
  expect(untilText(now + (2 * 1440 + 3 * 60) * 60_000, now)).toBe("dans 2 j 3 h")
  expect(untilText(now + 7 * 60_000, now)).toBe("dans 7 min")
})
