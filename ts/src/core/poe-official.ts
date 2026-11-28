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

/** Réglages annoncés par la page du bot (customUIDefinition : listes et interrupteurs). Toute forme inattendue est ignorée. */
function uiParams(def: unknown): ModelParam[] {
  let j: any
  try { j = typeof def === "string" ? JSON.parse(def) : def } catch { return [] }
  const out: ModelParam[] = []
  const arr = (x: any): any[] => (Array.isArray(x) ? x : [])
  for (const s of arr(j?.sections)) for (const c of arr(s?.controls)) {
    const name = c?.parameter_name
    if (typeof name !== "string" || !/^[a-z0-9_]{1,40}$/i.test(name) || out.some((p) => p.name === name)) continue
    const description = typeof c.label === "string" ? c.label.slice(0, 120) : ""
    const dflt = ["string", "number", "boolean"].includes(typeof c.default_value) ? c.default_value : undefined
    if (c.control === "toggle_switch") out.push({ name, kind: "boolean", default: dflt, description })
    else if (c.control === "drop_down") {
      const choices = arr(c.options).map((o: any) => o?.value).filter((v: any) => typeof v === "string" && v.length <= 40)
      if (choices.length) out.push({ name, kind: "enum", choices, default: dflt, description })
    }
  }
  return out
}

/** Fiche d'un bot officiel lue sur sa page, ou null s'il n'est pas officiel, supprimé ou indisponible. */
export function officialFromPage(html: string, handle: string): ModelInfo | null {
  try { return fromPage(html, handle) } catch { return null }
}

/** La page contient-elle la fiche de ce bot ? */
function hasBot(html: string, handle: string): boolean {
  try { return botNodes(nextData(html)).some((x) => x.handle === handle) } catch { return false }
}

function fromPage(html: string, handle: string): ModelInfo | null {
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

type Page = { state: "ok"; html: string } | { state: "absent" } | { state: "fail" }

/** Page publique de poe.com, sans clé. Un bot inexistant redirige (3xx) ou renvoie 404 ; le reste est un échec. */
async function page(f: Fetch, path: string): Promise<Page> {
  try {
    const r = await f("https://poe.com/" + path, { headers: { "User-Agent": "Mozilla/5.0 Eclipse" }, signal: AbortSignal.timeout(12_000), redirect: "manual" })
    if (r.ok) return { state: "ok", html: await r.text() }
    await r.body?.cancel().catch(() => {})
    return (r.status >= 300 && r.status < 400) || r.status === 404 || r.status === 410 ? { state: "absent" } : { state: "fail" }
  } catch { return { state: "fail" } }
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
const VERSION_MAX = 30 // au-delà, un numéro lu sur une page est ignoré (et la boucle reste courte)

/**
 * Noms probables des versions manquantes : de la plus récente du catalogue jusqu'à la plus récente vue sur les profils
 * (une version majeure plus loin au moins, deux au plus), par pas de 0,1. Exportée pour les tests.
 */
export function candidates(known: string[], seen: string[]): string[] {
  const out = new Set<string>()
  for (const fam of FAMILIES) {
    const esc = fam.prefix.replace(/[.-]/g, "\\$&")
    const ver = (names: string[]) => names.map((n) => {
      const m = n.match(new RegExp("^" + esc + "(\\d{1,2}(?:\\.\\d)?)(?:-|$)", "i"))
      return m ? Number(m[1]) : NaN
    }).filter((v) => Number.isFinite(v) && v >= 0 && v <= VERSION_MAX)
    const a = ver(known), b = ver(seen)
    if (!a.length && !b.length) continue
    // suffixes vus sur les profils (GPT-6.2-Astra, GPT-6-Sol…) : on les cherche aussi sur les versions voisines
    const sfx = new Set(fam.suffixes)
    for (const n of seen) {
      const m = n.match(new RegExp("^" + esc + "\\d{1,2}(?:\\.\\d)?(-[A-Za-z]{2,12})$", "i"))
      if (m && sfx.size < 10) sfx.add(m[1])
    }
    const start = Math.round((a.length ? Math.max(...a) : Math.min(...b)) * 10)
    const end = Math.min(Math.max(b.length ? Math.round(Math.max(...b) * 10) : 0, start + 10), start + 20)
    for (let t = start; t <= end; t++) for (const s of sfx) out.add(fam.prefix + fmt(t / 10) + s)
  }
  return [...out].filter((h) => HANDLE.test(h))
}

export interface Discovery {
  models: ModelInfo[] // bots officiels trouvés
  checked: Set<string> // handles vérifiés pour de bon (trouvés, absents ou non officiels), en minuscules
  complete: boolean // aucune page en échec
}

/**
 * Interroge poe.com, uniquement des pages publiques et sans clé (aucun appel à l'API, donc aucun point) : bots récents
 * des profils d'éditeurs et versions intermédiaires devinées, moins ceux déjà dans le catalogue ; seuls les bots
 * marqués officiels sont gardés.
 */
export async function discoverOfficial(known: Set<string>, f: Fetch = fetch, previous: string[] = []): Promise<Discovery> {
  let complete = true
  const profiles = await pool(OFFICIAL_CREATORS, 4, async (c) => {
    const p = await page(f, "profile/" + c)
    if (p.state === "fail") complete = false
    const hs = p.state === "ok" ? profileHandles(p.html, c) : []
    if (p.state === "ok" && !hs.length) complete = false // profil sans aucun bot (maintenance…) : à refaire
    return hs
  })
  const seen = [...new Set(profiles.flat())]
  const lower = new Set(seen.map((h) => h.toLowerCase()))
  const guessed = candidates([...known], seen).filter((h) => !lower.has(h.toLowerCase()))
  // les modèles trouvés les jours précédents sont revérifiés aussi : un bot retiré par Poe disparaît de la liste
  const fresh = [...new Set([...seen, ...guessed, ...previous.filter((h) => HANDLE.test(h))])].filter((h) => !known.has(h.toLowerCase()))
  const checked = new Set<string>()
  const models: ModelInfo[] = []
  await pool(fresh, 6, async (h) => {
    const p = await page(f, encodeURIComponent(h))
    if (p.state === "fail" || (p.state === "ok" && !hasBot(p.html, h))) { complete = false; return } // page sans fiche (maintenance…) : inconnu
    checked.add(h.toLowerCase())
    const m = p.state === "ok" ? officialFromPage(p.html, h) : null
    if (m) models.push(m)
  })
  return { models, checked, complete }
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
 * Fusion avec la liste précédente : un modèle déjà connu n'est retiré que si sa page a été vérifiée pour de bon
 * (absent ou plus officiel) ; une page en échec (réseau, 429…) le laisse en place.
 */
export function merge(old: ModelInfo[], d: Discovery): ModelInfo[] {
  const ids = new Set(d.models.map((m) => m.id.toLowerCase()))
  return [...d.models, ...old.filter((m) => !ids.has(m.id.toLowerCase()) && !d.checked.has(m.id.toLowerCase()))]
}

/**
 * Modèles officiels manquants, sans bloquer longtemps : liste du jour en mémoire ou sur le disque ; sinon on interroge
 * poe.com (8 s au plus au tout premier lancement, puis en arrière-plan). Une découverte incomplète est refaite dans l'heure.
 */
export async function officialExtras(known: Set<string>, opts: { fetchImpl?: Fetch; waitMs?: number } = {}): Promise<ModelInfo[]> {
  memo ??= readDisk()
  const keep = (ms: ModelInfo[]) => ms.filter((m) => !known.has(m.id.toLowerCase()))
  if (memo && Date.now() - memo.at < DAY) return keep(memo.models)
  pending ??= discoverOfficial(known, opts.fetchImpl, memo?.models.map((m) => m.id)).then((d) => {
    const models = merge(memo?.models ?? [], d)
    memo = { at: d.complete ? Date.now() : Date.now() - DAY + 3_600_000, models }
    writeDisk(memo)
    return models
  }).catch(() => memo?.models ?? []).finally(() => { pending = null })
  if (memo) return keep(memo.models) // liste ancienne tout de suite, la nouvelle arrive pour la prochaine fois
  const timer = new Promise<ModelInfo[]>((r) => setTimeout(() => r([]), opts.waitMs ?? 8000))
  return keep(await Promise.race([pending, timer]))
}

/** Fin de la découverte en cours (null s'il n'y en a pas) : l'interface relit alors le catalogue. */
export function officialReady(): Promise<void> | null { return pending ? pending.then(() => {}, () => {}) : null }

/** Une découverte est en cours (le catalogue ne doit alors pas être gardé longtemps sans elle). */
export function officialBusy(): boolean { return pending !== null }

/** Pour les tests. */
export function resetOfficialCache() { memo = null; pending = null }
