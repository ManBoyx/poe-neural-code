/** Fournisseurs par clé d'API et serveurs locaux (compatibles OpenAI). Aucun n'est imposé ; Poe est recommandé. */
import { getKey, type KeyLookup } from "./secrets"
import { officialBusy, officialExtras } from "./poe-official"
export { officialReady } from "./poe-official"

export interface ProviderSpec {
  id: string
  label: string
  baseUrl: string
  keyEnv: string | null
  local?: boolean
  recommended?: boolean
  publicCatalog?: boolean // catalogue lisible sans clé
}

export const PROVIDERS: ProviderSpec[] = [
  { id: "poe", label: "Poe", baseUrl: "https://api.poe.com/v1", keyEnv: "POE_API_KEY", recommended: true, publicCatalog: true },
  { id: "openrouter", label: "OpenRouter", baseUrl: "https://openrouter.ai/api/v1", keyEnv: "OPENROUTER_API_KEY", publicCatalog: true },
  { id: "openai", label: "OpenAI", baseUrl: "https://api.openai.com/v1", keyEnv: "OPENAI_API_KEY" },
  { id: "anthropic", label: "Anthropic (API)", baseUrl: "https://api.anthropic.com/v1", keyEnv: "ANTHROPIC_API_KEY" },
  { id: "google", label: "Google Gemini (API)", baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai", keyEnv: "GEMINI_API_KEY" },
  { id: "mistral", label: "Mistral", baseUrl: "https://api.mistral.ai/v1", keyEnv: "MISTRAL_API_KEY" },
  { id: "groq", label: "Groq", baseUrl: "https://api.groq.com/openai/v1", keyEnv: "GROQ_API_KEY" },
  { id: "deepseek", label: "DeepSeek", baseUrl: "https://api.deepseek.com/v1", keyEnv: "DEEPSEEK_API_KEY" },
  { id: "xai", label: "xAI (Grok)", baseUrl: "https://api.x.ai/v1", keyEnv: "XAI_API_KEY" },
  { id: "together", label: "Together AI", baseUrl: "https://api.together.xyz/v1", keyEnv: "TOGETHER_API_KEY" },
  { id: "cerebras", label: "Cerebras", baseUrl: "https://api.cerebras.ai/v1", keyEnv: "CEREBRAS_API_KEY" },
  { id: "github", label: "GitHub Models", baseUrl: "https://models.github.ai/inference", keyEnv: "GITHUB_MODELS_TOKEN" },
  { id: "opencode-zen", label: "OpenCode Zen", baseUrl: "https://opencode.ai/zen/v1", keyEnv: "OPENCODE_API_KEY" },
  { id: "opencode-go", label: "OpenCode Go (abonnement)", baseUrl: "https://opencode.ai/zen/go/v1", keyEnv: "OPENCODE_API_KEY" },
  { id: "lmstudio", label: "LM Studio", baseUrl: "http://localhost:1234/v1", keyEnv: null, local: true },
  { id: "ollama", label: "Ollama", baseUrl: "http://localhost:11434/v1", keyEnv: null, local: true },
]

export function provider(id: string): ProviderSpec | undefined {
  return PROVIDERS.find((p) => p.id === id)
}

export async function keyFor(p: ProviderSpec): Promise<KeyLookup> {
  if (p.local) return { ok: true, key: "", source: "aucune clé (serveur local)" }
  return getKey(p.id, p.keyEnv)
}

export type KeyCheck = "valide" | "refusée" | "absente" | "non vérifiée"

/**
 * Vérifie réellement la clé auprès du fournisseur. Le catalogue de Poe est public (200 même avec une clé supprimée) :
 * la clé se vérifie sur /usage/current_balance (200 = acceptée, 401 = refusée). Ailleurs, GET /models avec la clé.
 */
export async function verifyKey(p: ProviderSpec, opts: { fetchImpl?: typeof fetch; key?: string } = {}): Promise<{ check: KeyCheck; detail: string }> {
  if (p.local) return { check: "valide", detail: "serveur local, sans clé" }
  let key = opts.key
  if (key === undefined) {
    const k = await keyFor(p)
    if (!k.ok) return { check: k.missing ? "absente" : "non vérifiée", detail: k.missing ? "aucune clé enregistrée" : k.reason }
    key = k.key
  }
  const url = p.id === "poe" ? "https://api.poe.com/usage/current_balance" : p.baseUrl + "/models"
  try {
    const r = await (opts.fetchImpl ?? fetch)(url, { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(15_000) })
    if (r.status === 401 || r.status === 403) return { check: "refusée", detail: `${p.label} refuse la clé (HTTP ${r.status}) : supprimée ou modifiée` }
    if (r.ok) return { check: "valide", detail: "clé acceptée" }
    return { check: "non vérifiée", detail: `vérification impossible (HTTP ${r.status})` }
  } catch {
    return { check: "non vérifiée", detail: "vérification impossible (réseau)" }
  }
}

export interface ModelInfo {
  id: string
  provider: string
  label?: string
  context?: number
  free?: boolean
  tools?: boolean // le fournisseur annonce les appels d'outils
  input?: string[]
  output?: string[]
  effort?: string[] // valeurs d'effort proposées par le modèle
  effortParam?: string // nom du paramètre à envoyer (ex. reasoning_effort)
  params?: ModelParam[] // tous les réglages annoncés par le catalogue (/options)
  priceIn?: number // $ par million de tokens
  priceOut?: number
}

/** Catalogue Poe. Corrige l'ancien filtre : `supported_endpoints` n'est pas documenté et vide pour la plupart des modèles. */
export function parsePoe(data: any[]): ModelInfo[] {
  const out: ModelInfo[] = []
  for (const d of data) {
    const arch = d.architecture ?? {}
    // tous les modèles sont gardés, y compris ceux qui produisent seulement des images, des vidéos ou des sons :
    // ils s'appellent comme les autres (la réponse contient le lien du média) et alimentent l'espace Médias
    const outMods: string[] = arch.output_modalities ?? ["text"]
    const price = d.pricing ?? {}
    const effP = (d.parameters ?? []).find((p: any) => /effort|^thinking_level$/i.test(p.name ?? "") && Array.isArray(p.schema?.enum))
    const eff = effP?.schema?.enum
    const pIn = price.prompt != null ? Number(price.prompt) * 1e6 : undefined
    const pOut = price.completion != null ? Number(price.completion) * 1e6 : undefined
    const params: ModelParam[] = (d.parameters ?? []).filter((x: any) => x?.name).map((x: any) => {
      const sc = x.schema ?? {}
      const kind = Array.isArray(sc.enum) ? "enum" : sc.type === "boolean" ? "boolean" : sc.type === "integer" ? "integer" : sc.type === "number" ? "number" : "string"
      return { name: x.name, kind, choices: Array.isArray(sc.enum) ? sc.enum.map(String) : undefined, default: x.default_value, description: (x.description ?? "").slice(0, 120) }
    })
    out.push({
      params, id: d.id, provider: "poe", context: d.context_window?.context_length ?? d.context_length ?? undefined,
      tools: (d.supported_features ?? []).includes("tools"), input: arch.input_modalities, output: outMods,
      effort: Array.isArray(eff) ? eff.map(String) : undefined, effortParam: Array.isArray(eff) ? effP.name : undefined, priceIn: pIn, priceOut: pOut,
      free: d.pricing === null ? undefined : pIn === 0 && pOut === 0,
    })
  }
  return out
}

/** Catégories de modèles, pour ranger les listes : spécialistes ensemble, multifonctions ensemble. */
export type ModelCategory = "multi" | "code" | "recherche" | "texte" | "image" | "video" | "audio"
export const CATEGORY_ORDER: ModelCategory[] = ["multi", "code", "recherche", "texte", "image", "video", "audio"]
export const CATEGORY_LABEL: Record<ModelCategory, string> = {
  multi: "Multifonctions (texte et médias)", code: "Code", recherche: "Recherche", texte: "Discussion et texte",
  image: "Génération d'images", video: "Génération de vidéos", audio: "Son (musique et voix)",
}
/**
 * Catégorie d'un modèle, d'après le catalogue (types d'entrée et de sortie) et, pour le code et la recherche, son nom :
 * - images, vidéos, son : modèles qui ne produisent QUE ce type de média ;
 * - multifonctions : modèles polyvalents (avec outils) qui produisent texte ET média, ou qui comprennent l'image, la
 *   vidéo et le son à la fois ; un générateur qui renvoie juste une phrase avec son média reste dans son type ;
 * - code : modèles spécialisés (codex, coder, codestral, devstral…) ; les généralistes qui codent aussi restent en texte ;
 * - recherche : Perplexity, Sonar, recherche approfondie.
 */
export function modelCategory(m: { id: string; input?: string[]; output?: string[]; tools?: boolean }): ModelCategory {
  const out = m.output?.length ? m.output : ["text"]
  const inp = m.input ?? []
  const media = out.filter((o) => o !== "text")
  const kind = (): ModelCategory => (media.includes("video") ? "video" : media.includes("image") ? "image" : "audio")
  if (!out.includes("text") && media.length) return kind()
  // texte + média mais sans outils : un générateur qui renvoie aussi une phrase (seedance, nano-banana…), pas un polyvalent
  if (media.length && m.tools === false) return kind()
  if (media.length || (inp.includes("audio") && inp.includes("video") && inp.includes("image"))) return "multi"
  if (/(^|[-_.])(coder|codex|codestral|devstral)|kimi-dev|claude-code|(^|-)code(-|$)/i.test(m.id)) return "code"
  if (/sonar|perplexity|research|search/i.test(m.id)) return "recherche"
  return "texte"
}

export function parseGeneric(providerId: string, data: any[]): ModelInfo[] {
  return data.map((d) => {
    const pIn = d.pricing?.prompt != null ? Number(d.pricing.prompt) * 1e6 : undefined
    const pOut = d.pricing?.completion != null ? Number(d.pricing.completion) * 1e6 : undefined
    const arch = d.architecture ?? {}
    return { id: d.id, provider: providerId, context: d.context_length ?? d.context_window ?? undefined, priceIn: pIn, priceOut: pOut,
             input: Array.isArray(arch.input_modalities) ? arch.input_modalities : undefined, output: Array.isArray(arch.output_modalities) ? arch.output_modalities : undefined,
             free: pIn === 0 && pOut === 0 ? true : undefined,
             tools: Array.isArray(d.supported_parameters) ? d.supported_parameters.includes("tools") : undefined }
  })
}

export interface ModelParam {
  name: string
  kind: "enum" | "boolean" | "integer" | "number" | "string"
  choices?: string[]
  default?: unknown
  description?: string
}

export function coerce(p: ModelParam, raw: string): unknown {
  const v = raw.trim()
  if (p.kind === "boolean") {
    if (/^(on|oui|true|1|vrai)$/i.test(v)) return true
    if (/^(off|non|false|0|faux)$/i.test(v)) return false
    throw new Error("on ou off")
  }
  if (p.kind === "integer" || p.kind === "number") {
    const n = Number(v.replace(",", "."))
    if (!Number.isFinite(n) || (p.kind === "integer" && !Number.isInteger(n))) throw new Error(p.kind === "integer" ? "nombre entier attendu" : "nombre attendu")
    return n
  }
  if (p.kind === "enum" && p.choices && !p.choices.includes(v)) throw new Error("choix : " + p.choices.join(", "))
  return v
}

export type CatalogResult = { ok: true; models: ModelInfo[] } | { ok: false; reason: string }

const cache = new Map<string, { at: number; res: CatalogResult }>()

export async function catalog(p: ProviderSpec, opts: { fetchImpl?: typeof fetch; timeoutMs?: number; refresh?: boolean; officialExtras?: boolean } = {}): Promise<CatalogResult> {
  const hit = cache.get(p.id)
  if (!opts.refresh && hit && Date.now() - hit.at < 600_000) return hit.res
  const f = opts.fetchImpl ?? fetch
  const headers: Record<string, string> = {}
  if (!p.publicCatalog || p.id === "poe") {
    const k = await keyFor(p)
    if (k.ok && k.key) headers.Authorization = `Bearer ${k.key}`
    else if (!k.ok && !p.publicCatalog) return { ok: false, reason: k.missing ? "clé à saisir" : k.reason }
  }
  let res: CatalogResult
  try {
    const r = await f(p.baseUrl + "/models", { headers, signal: AbortSignal.timeout(opts.timeoutMs ?? (p.local ? 1500 : 15_000)) })
    if (!r.ok) res = { ok: false, reason: r.status === 401 ? "clé refusée (HTTP 401)" : `HTTP ${r.status}` }
    else {
      const j: any = await r.json()
      const data = Array.isArray(j?.data) ? j.data : Array.isArray(j) ? j : []
      res = { ok: true, models: p.id === "poe" ? parsePoe(data) : parseGeneric(p.id, data) }
      // Poe : modèles officiels récents encore absents de /v1/models (GPT-5.5, Claude Opus 5.5…), lus sur poe.com
      if (p.id === "poe" && res.ok && (opts.officialExtras ?? !opts.fetchImpl)) {
        const known = new Set(res.models.map((m) => m.id.toLowerCase()))
        res.models.push(...(await officialExtras(known, { fetchImpl: opts.fetchImpl }).catch(() => [])))
      }
    }
  } catch (e) {
    const n = (e as Error).name
    res = { ok: false, reason: p.local ? "ne tourne pas" : n === "TimeoutError" ? "délai dépassé" : "réseau indisponible" }
  }
  // découverte des modèles officiels encore en cours : catalogue gardé 15 s seulement, pour reprendre ses ajouts
  cache.set(p.id, { at: p.id === "poe" && officialBusy() ? Date.now() - 585_000 : Date.now(), res })
  return res
}

/** Solde réel du compte Poe (points et dollars), lu sur /usage/current_balance : valeur mesurée par Poe. */
export async function poeBalance(opts: { fetchImpl?: typeof fetch } = {}): Promise<{ ok: true; points: number; usd: number; nextGrant?: number } | { ok: false; reason: string }> {
  const p = provider("poe")!
  const k = await keyFor(p)
  if (!k.ok) return { ok: false, reason: k.missing ? "aucune clé Poe" : k.reason }
  try {
    const r = await (opts.fetchImpl ?? fetch)("https://api.poe.com/usage/current_balance", { headers: { Authorization: `Bearer ${k.key}` }, signal: AbortSignal.timeout(10_000) })
    if (r.status === 401) return { ok: false, reason: "clé Poe refusée (/connect)" }
    if (!r.ok) return { ok: false, reason: `HTTP ${r.status}` }
    const j: any = await r.json()
    return { ok: true, points: Number(j.current_point_balance ?? 0), usd: Number(j.total_balance_usd ?? 0),
             nextGrant: j.next_daily_grant_time ? Number(j.next_daily_grant_time) / 1e6 : undefined }
  } catch {
    return { ok: false, reason: "réseau indisponible" }
  }
}

/** Catalogue Poe complété par les modèles officiels trouvés depuis (sans relire /v1/models). */
export async function withOfficial(models: ModelInfo[]): Promise<ModelInfo[]> {
  const base = models.filter((m) => !m.label || m.provider !== "poe")
  const known = new Set(base.map((m) => m.id.toLowerCase()))
  const extra = await officialExtras(known).catch(() => [] as ModelInfo[])
  // le cache du catalogue reçoit aussi la liste complète
  const hit = cache.get("poe")
  if (hit?.res.ok) hit.res = { ok: true, models: [...base, ...extra] }
  return [...base, ...extra]
}
