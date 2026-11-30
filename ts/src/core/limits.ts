/**
 * Limites d'abonnement des agents : fenêtre de 5 heures et fenêtre hebdomadaire.
 *
 * - Codex : lu dans ses propres journaux (~/.codex/sessions/…/rollout-*.jsonl, événements token_count) ; aucune clé,
 *   aucun réseau. La valeur est celle de la dernière utilisation de Codex.
 * - Claude Code : demandé à Anthropic (api.anthropic.com/api/oauth/usage), comme le fait sa commande /usage, avec le
 *   jeton de connexion de Claude Code. Le jeton n'est envoyé qu'à api.anthropic.com et n'est jamais affiché,
 *   enregistré ni journalisé ; s'il a expiré, Eclipse le dit (relancer Claude Code le renouvelle).
 */
import { closeSync, existsSync, fstatSync, openSync, readdirSync, readFileSync, readSync, statSync } from "node:fs"
import { join } from "node:path"
import { home } from "./paths"

export interface LimitWindow {
  label: string // « 5 h », « semaine », « semaine (Opus) »…
  percent: number // part utilisée, 0 à 100
  resetsAt?: number // fin de la fenêtre (ms depuis 1970)
}

export interface AgentLimits {
  agent: "claude" | "codex"
  label: string
  windows: LimitWindow[]
  at?: number // moment de la mesure (ms)
  note?: string // pourquoi rien n'est affiché, ou précision sur la mesure
}

const pct = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.min(100, v)) : null)

function windowLabel(minutes: number): string {
  if (minutes === 300) return "5 h"
  if (minutes === 10080) return "semaine"
  if (minutes % 1440 === 0) return `${minutes / 1440} j`
  if (minutes % 60 === 0) return `${minutes / 60} h`
  return `${minutes} min`
}

/** Dernier relevé de limites trouvé dans un journal de Codex (ligne la plus récente qui en contient). */
export function codexLimitsFromLog(text: string): { windows: LimitWindow[]; at?: number } | null {
  const lines = text.split("\n")
  for (let i = lines.length - 1; i >= 0; i--) {
    const l = lines[i]
    if (!l.includes('"rate_limits"')) continue
    let j: any
    try { j = JSON.parse(l) } catch { continue }
    const rl = j?.payload?.rate_limits ?? j?.rate_limits ?? j?.msg?.rate_limits
    if (!rl || typeof rl !== "object") continue
    const windows: LimitWindow[] = []
    for (const w of [rl.primary, rl.secondary]) {
      const p = pct(w?.used_percent)
      if (p === null || typeof w?.window_minutes !== "number") continue
      windows.push({ label: windowLabel(w.window_minutes), percent: p, resetsAt: typeof w.resets_at === "number" ? w.resets_at * 1000 : undefined })
    }
    if (!windows.length) continue
    const at = Date.parse(j?.timestamp ?? "")
    return { windows, at: Number.isFinite(at) ? at : undefined }
  }
  return null
}

/**
 * Journaux de Codex des 14 derniers dossiers de jour, du plus récemment ÉCRIT au plus ancien (une session reprise
 * écrit dans le dossier du jour où elle a commencé), 60 au plus.
 */
function codexLogs(root: string): string[] {
  const desc = (d: string) => { try { return readdirSync(d).sort().reverse() } catch { return [] } }
  const days: string[] = []
  for (const y of desc(root)) for (const m of desc(join(root, y))) for (const d of desc(join(root, y, m))) if (days.length < 14) days.push(join(root, y, m, d))
  const files: { f: string; t: number }[] = []
  for (const dir of days) for (const f of desc(dir)) {
    if (!f.endsWith(".jsonl")) continue
    try { files.push({ f: join(dir, f), t: statSync(join(dir, f)).mtimeMs }) } catch {}
  }
  return files.sort((a, b) => b.t - a.t).slice(0, 60).map((x) => x.f)
}

/** Fin d'un fichier (4 Mo au plus), lue sans charger le reste. */
function tail(f: string, max = 4_000_000): string {
  const fd = openSync(f, "r")
  try {
    const size = fstatSync(fd).size
    const n = Math.min(size, max)
    const buf = Buffer.alloc(n)
    readSync(fd, buf, 0, n, size - n)
    const s = buf.toString("utf8")
    return n < size ? s.slice(s.indexOf("\n") + 1) : s // ligne coupée au début : ignorée
  } finally { closeSync(fd) }
}

export function codexLimits(codexHome = process.env.CODEX_HOME || join(home(), ".codex")): AgentLimits {
  const base: AgentLimits = { agent: "codex", label: "Codex", windows: [] }
  const root = join(codexHome, "sessions")
  if (!existsSync(root)) return { ...base, note: "aucune utilisation de Codex trouvée" }
  for (const f of codexLogs(root)) {
    let text: string
    try { text = tail(f) } catch { continue }
    const r = codexLimitsFromLog(text)
    if (r) return { ...base, windows: r.windows, at: r.at, note: "relevé à la dernière utilisation de Codex" }
  }
  return { ...base, note: "pas encore de relevé : utilisez Codex une fois" }
}

/** Réponse de api/oauth/usage -> fenêtres (utilization en %, resets_at en date ISO). */
export function claudeWindows(j: any): LimitWindow[] {
  const out: LimitWindow[] = []
  const add = (key: string, label: string) => {
    const w = j?.[key]
    const p = pct(w?.utilization)
    if (p === null) return
    const r = Date.parse(w?.resets_at ?? "")
    out.push({ label, percent: p, resetsAt: Number.isFinite(r) ? r : undefined })
  }
  add("five_hour", "5 h")
  add("seven_day", "semaine")
  add("seven_day_opus", "semaine (Opus)")
  add("seven_day_sonnet", "semaine (Sonnet)")
  return out
}

/** Jeton de connexion de Claude Code (abonnement) ; jamais renvoyé hors de ce module. */
function claudeToken(): { token?: string; expired?: boolean } {
  const dir = process.env.CLAUDE_CONFIG_DIR || join(home(), ".claude")
  try {
    const j = JSON.parse(readFileSync(join(dir, ".credentials.json"), "utf8"))
    const o = j?.claudeAiOauth
    if (typeof o?.accessToken !== "string" || !o.accessToken) return {}
    return { token: o.accessToken, expired: typeof o.expiresAt === "number" && o.expiresAt < Date.now() }
  } catch { return {} }
}

export async function claudeLimits(f: typeof fetch = fetch): Promise<AgentLimits> {
  const base: AgentLimits = { agent: "claude", label: "Claude Code", windows: [] }
  const t = claudeToken()
  if (!t.token) return { ...base, note: "Claude Code n'est pas connecté à un abonnement" }
  if (t.expired) return { ...base, note: "connexion expirée : lancez Claude Code une fois pour la renouveler" }
  try {
    const r = await f("https://api.anthropic.com/api/oauth/usage", {
      headers: { Authorization: `Bearer ${t.token}`, "anthropic-beta": "oauth-2025-04-20", "Content-Type": "application/json" },
      signal: AbortSignal.timeout(10_000), redirect: "error",
    })
    if (r.status === 401) return { ...base, note: "connexion refusée : lancez Claude Code une fois pour la renouveler" }
    if (!r.ok) return { ...base, note: `limites indisponibles (HTTP ${r.status})` }
    const windows = claudeWindows(await r.json())
    return windows.length ? { ...base, windows, at: Date.now() } : { ...base, note: "aucune limite annoncée par Anthropic" }
  } catch {
    return { ...base, note: "limites indisponibles (réseau)" }
  }
}

let memo: { at: number; v: AgentLimits[] } | null = null

/** Limites des agents installés, gardées 2 minutes (l'écran se rafraîchit sans interroger Anthropic à chaque image). */
export async function agentLimits(opts: { refresh?: boolean } = {}): Promise<AgentLimits[]> {
  if (!opts.refresh && memo && Date.now() - memo.at < 120_000) return memo.v
  const v = [await claudeLimits(), codexLimits()]
  memo = { at: Date.now(), v }
  return v
}

/** « dans 2 h 05 », « dans 3 j 4 h ». */
export function untilText(ms: number | undefined, now = Date.now()): string {
  if (!ms) return ""
  const s = Math.max(0, Math.round((ms - now) / 60_000))
  const d = Math.floor(s / 1440), h = Math.floor((s % 1440) / 60), m = s % 60
  if (d) return `dans ${d} j ${h} h`
  if (h) return `dans ${h} h ${String(m).padStart(2, "0")}`
  return `dans ${m} min`
}
