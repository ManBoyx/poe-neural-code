/**
 * Modèles officiels de Poe absents du catalogue de l'API (/v1/models).
 *
 * Poe met des mois à ajouter ses nouveaux modèles (GPT-5.5, Claude Opus 5.5, Gemini 4…) à /v1/models, alors qu'ils
 * s'appellent déjà par l'API sous leur nom. On les lit sur les profils publics des éditeurs (poe.com/profile/openai…),
 * sans clé ni point dépensé, et on ne garde QUE les bots marqués officiels par Poe : des comptes d'utilisateurs
 * publient des bots aux noms trompeurs (« GPT-5.6 », « Claude-Opus-5.6 »…) qui ne sont pas le vrai modèle.
 * Le résultat est gardé 24 h sur le disque ; en cas d'échec réseau on garde la dernière liste connue.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { dataDir } from "./paths"
import type { ModelInfo, ModelParam } from "./providers"

/** Comptes des éditeurs dont les bots sont des modèles officiels (profil poe.com). */
export const OFFICIAL_CREATORS = ["openai", "anthropic", "google", "xAI", "deepseek", "moonshotai", "meta"]
const DAY = 86_400_000
const HANDLE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,59}$/

type Fetch = typeof fetch
let memo: { at: number; models: ModelInfo[] } | null = null
let pending: Promise<ModelInfo[]> | null = null

const file = () => join(dataDir(), "poe-officiels.json")

function nextData(html: string): any {
  const m = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/)
  if (!m) return null
  try { return JSON.parse(m[1]) } catch { return null }
}

/** Toutes les fiches de bots (objets avec handle et isOfficialBot) trouvées dans les données d'une page. */
function botNodes(o: any, out: any[] = [], depth = 0): any[] {
  if (!o || typeof o !== "object" || depth > 40) return out
  if (Array.isArray(o)) { for (const v of o) botNodes(v, out, depth + 1); return out }
  if (typeof o.handle === "string" && "isOfficialBot" in o) out.push(o)
  for (const v of Object.values(o)) if (v && typeof v === "object") botNodes(v, out, depth + 1)
  return out
}

/** Handles cités sur un profil d'éditeur (ses bots les plus récents). */
export function profileHandles(html: string, creator: string): string[] {
  const d = nextData(html)
  const hs = new Set<string>()
  for (const b of botNodes(d)) if (HANDLE.test(b.handle) && b.handle.toLowerCase() !== creator.toLowerCase()) hs.add(b.handle)
  // repli : la liste des bots d'un profil n'a pas toujours isOfficialBot ; on lit les handles bruts, vérifiés ensuite
  if (!hs.size) for (const m of html.matchAll(/"handle":"([A-Za-z0-9._-]+)"/g)) if (HANDLE.test(m[1]) && m[1].toLowerCase() !== creator.toLowerCase()) hs.add(m[1])
  return [...hs]
}

function kindOf(handle: string): string[] {
  if (/video|veo|sora|kling|seedance|hailuo|runway|wan-/i.test(handle)) return ["video"]
  if (/image|banana|imagen|flux|seedream|ideogram|recraft|dall-?e/i.test(handle)) return ["image"]
  if (/tts|lyria|music|audio|voice|elevenlabs/i.test(handle)) return ["audio"]
  return ["text"]
}

/** Réglages annoncés par la page du bot (customUIDefinition : listes et interrupteurs). */
function uiParams(def: unknown): ModelParam[] {
  let j: any
  try { j = typeof def === "string" ? JSON.parse(def) : def } catch { return [] }
  const out: ModelParam[] = []
  for (const s of j?.sections ?? []) for (const c of s?.controls ?? []) {
    const name = c?.parameter_name
    if (typeof name !== "string" || !/^[a-z0-9_]{1,40}$/i.test(name) || out.some((p) => p.name === name)) continue
    if (c.control === "toggle_switch") out.push({ name, kind: "boolean", default: c.default_value, description: String(c.label ?? "").slice(0, 120) })
    else if (c.control === "drop_down" && Array.isArray(c.options))
      out.push({ name, kind: "enum", choices: c.options.map((o: any) => String(o?.value)).filter(Boolean), default: c.default_value, description: String(c.label ?? "").slice(0, 120) })
  }
  return out
}

/** Fiche d'un bot officiel lue sur sa page, ou null s'il n'est pas officiel, supprimé ou indisponible. */
export function officialFromPage(html: string, handle: string): ModelInfo | null {
  const b = botNodes(nextData(html)).find((x) => x.handle === handle)
  if (!b || b.isOfficialBot !== true || b.isDeleted || b.deletionState && b.deletionState !== "not_deleted" || b.isDown || b.canUserAccessBot === false || b.isPrivateBot) return null
  const output = kindOf(handle)
  const params = uiParams(b.customUIDefinition)
  const eff = params.find((p) => p.kind === "enum" && /effort|^thinking_level$/i.test(p.name))
  return {
    id: handle, provider: "poe", label: handle,
    input: b.allowsImageAttachments ? ["text", "image"] : ["text"], output,
    tools: output[0] === "text" ? true : false, params,
    effort: eff?.choices, effortParam: eff?.name,
  }
}

async function page(f: Fetch, path: string): Promise<string> {
  const r = await f("https://poe.com/" + path, { headers: { "User-Agent": "Mozilla/5.0 Eclipse" }, signal: AbortSignal.timeout(12_000), redirect: "manual" })
  return r.ok ? await r.text() : ""
}

async function pool<T, R>(items: T[], n: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length)
  let i = 0
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) { const k = i++; out[k] = await fn(items[k]) }
  }))
  return out
}

/** Familles dont on cherche les versions intermédiaires (les profils ne montrent que les 10 derniers bots). */
const FAMILIES: { prefix: string; suffixes: string[] }[] = [
  { prefix: "GPT-", suffixes: ["", "-Pro", "-Mini", "-Nano", "-Codex"] },
  { prefix: "Claude-Opus-", suffixes: [""] },
  { prefix: "Claude-Sonnet-", suffixes: [""] },
  { prefix: "Claude-Haiku-", suffixes: [""] },
  { prefix: "Claude-Fable-", suffixes: [""] },
  { prefix: "Gemini-", suffixes: ["-Pro", "-Flash", "-Flash-Lite"] },
  { prefix: "Grok-", suffixes: ["", "-Fast"] },
  { prefix: "Kimi-K", suffixes: ["", "-Thinking", "-Pro"] },
  { prefix: "DeepSeek-V", suffixes: ["", "-Pro"] },
]

const fmt = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(1))

/**
 * Noms probables des versions manquantes : entre la plus récente du catalogue et la plus récente vue sur les profils
 * (ou une version majeure plus loin), par pas de 0,1. Exportée pour les tests.
 */
export function candidates(known: string[], seen: string[]): string[] {
  const out = new Set<string>()
  for (const fam of FAMILIES) {
    const ver = (names: string[]) => names.map((n) => {
      const m = n.match(new RegExp("^" + fam.prefix.replace(/[.-]/g, "\\$&") + "(\\d+(?:\\.\\d)?)(?:-|$)", "i"))
      return m ? Number(m[1]) : NaN
    }).filter((v) => Number.isFinite(v))
    const a = ver(known), b = ver(seen)
    if (!a.length && !b.length) continue
    // suffixes vus sur les profils (GPT-6.2-Astra, GPT-6-Sol…) : on les cherche aussi sur les versions voisines
    const sfx = new Set(fam.suffixes)
    for (const n of seen) {
      const m = n.match(new RegExp("^" + fam.prefix.replace(/[.-]/g, "\\$&") + "\\d+(?:\\.\\d)?(-[A-Za-z]{2,12})$", "i"))
      if (m && sfx.size < 10) sfx.add(m[1])
    }
    const start = a.length ? Math.max(...a) : Math.min(...b)
    const end = Math.min(Math.max(b.length ? Math.max(...b) : 0, start + 1), start + 2)
    for (let t = Math.round(start * 10); t <= Math.round(end * 10); t++)
      for (const s of sfx) out.add(fam.prefix + fmt(t / 10) + s)
  }
  return [...out].filter((h) => HANDLE.test(h))
}

/** Le modèle existe-t-il pour l'API ? Requête volontairement vide : refusée avant toute génération (aucun point). */
async function exists(f: Fetch, auth: string, model: string): Promise<boolean> {
  try {
    const r = await f("https://api.poe.com/v1/chat/completions", { method: "POST", signal: AbortSignal.timeout(10_000),
      headers: { Authorization: auth, "Content-Type": "application/json" }, body: JSON.stringify({ model, messages: [] }) })
    await r.body?.cancel().catch(() => {})
    return r.status === 400
  } catch { return false }
}

/** Interroge poe.com : bots officiels récents des éditeurs, moins ceux déjà dans le catalogue de l'API. */
export async function discoverOfficial(known: Set<string>, f: Fetch = fetch, auth?: string): Promise<ModelInfo[]> {
  const profiles = await pool(OFFICIAL_CREATORS, 4, async (c) => profileHandles(await page(f, "profile/" + c).catch(() => ""), c))
  const seen = [...new Set(profiles.flat())]
  let guessed: string[] = []
  if (auth) {
    const lower = new Set(seen.map((h) => h.toLowerCase()))
    const cands = candidates([...known], seen).filter((h) => !known.has(h.toLowerCase()) && !lower.has(h.toLowerCase()))
    const ok = await pool(cands, 6, (h) => exists(f, auth, h))
    guessed = cands.filter((_, i) => ok[i])
  }
  const fresh = [...new Set([...seen, ...guessed])].filter((h) => !known.has(h.toLowerCase()))
  const infos = await pool(fresh, 6, async (h) => officialFromPage(await page(f, encodeURIComponent(h)).catch(() => ""), h))
  return infos.filter((x): x is ModelInfo => !!x)
}

function readDisk(): { at: number; models: ModelInfo[] } | null {
  try {
    if (!existsSync(file())) return null
    const j = JSON.parse(readFileSync(file(), "utf8"))
    return Array.isArray(j?.models) && typeof j.at === "number" ? { at: j.at, models: j.models.filter((m: any) => m && HANDLE.test(m.id)) } : null
  } catch { return null }
}

function writeDisk(v: { at: number; models: ModelInfo[] }) {
  try {
    mkdirSync(dataDir(), { recursive: true })
    writeFileSync(file() + ".tmp", JSON.stringify(v))
    renameSync(file() + ".tmp", file())
  } catch {}
}

/**
 * Modèles officiels manquants, sans jamais bloquer longtemps : liste du jour en mémoire ou sur le disque ; sinon on
 * interroge poe.com (20 s au plus au tout premier lancement, puis en arrière-plan quand la liste a plus d'un jour).
 */
export async function officialExtras(known: Set<string>, opts: { fetchImpl?: Fetch; waitMs?: number; auth?: string } = {}): Promise<ModelInfo[]> {
  memo ??= readDisk()
  const keep = (ms: ModelInfo[]) => ms.filter((m) => !known.has(m.id.toLowerCase()))
  if (memo && Date.now() - memo.at < DAY) return keep(memo.models)
  pending ??= discoverOfficial(known, opts.fetchImpl, opts.auth).then((models) => {
    // échec complet (réseau) : on garde l'ancienne liste plutôt que de tout perdre
    if (!models.length && memo?.models.length) return memo.models
    memo = { at: Date.now(), models }
    writeDisk(memo)
    return models
  }).catch(() => memo?.models ?? []).finally(() => { pending = null })
  if (memo) return keep(memo.models) // liste ancienne tout de suite, la nouvelle arrive pour la prochaine fois
  const timer = new Promise<ModelInfo[]>((r) => setTimeout(() => r([]), opts.waitMs ?? 20_000))
  return keep(await Promise.race([pending, timer]))
}

/** Pour les tests. */
export function resetOfficialCache() { memo = null; pending = null }
