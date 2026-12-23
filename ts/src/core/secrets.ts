/**
 * Clés d'API : jamais en clair sur le disque, jamais affichées ni journalisées.
 *
 * Ordre : variable d'environnement du fournisseur, puis trousseau du système.
 * Sous Linux, le trousseau est lu avec `secret-tool` (Secret Service : KWallet, GNOME Keyring) et les mêmes attributs
 * que la version Python (`service`, `username`) : une clé enregistrée par l'ancienne version est retrouvée telle quelle.
 * Sous Windows, c'est le Gestionnaire d'identification, par l'accès intégré à Bun (`Bun.secrets`).
 * Une erreur du trousseau (verrouillé, refus, délai) est rapportée avec sa raison, au lieu de passer pour « pas de clé ».
 */
import { runCmd } from "./proc"

export const SERVICE = "eclipse-poe-neural-code"

export type KeyLookup =
  | { ok: true; key: string; source: string }
  | { ok: false; reason: string; missing: boolean }

type Runner = (cmd: string[], input?: string, timeoutMs?: number) => Promise<{ code: number | null; out: string; err: string; timedOut: boolean }>

const run: Runner = (cmd, input, timeoutMs = 20_000) => runCmd(cmd, { input, timeoutMs })

let runner: Runner = run
/** Pour les tests : remplace l'appel au trousseau (sans argument : remet le vrai). */
export function setRunner(r: Runner = run): void {
  runner = r
}

/** Coffre du système hors Linux (Gestionnaire d'identification de Windows, trousseau de macOS). */
export interface Vault {
  get(name: string): Promise<string | null>
  set(name: string, value: string): Promise<void>
  delete(name: string): Promise<boolean>
}

const systemVault: Vault = {
  get: (name) => Bun.secrets.get({ service: SERVICE, name }),
  set: (name, value) => Bun.secrets.set({ service: SERVICE, name, value }),
  delete: (name) => Bun.secrets.delete({ service: SERVICE, name }),
}
const defaultVault = process.platform === "linux" ? null : systemVault
let vault: Vault | null = defaultVault
/** Pour les tests : remplace le coffre (sans argument : remet celui du système). */
export function setVault(v: Vault | null = defaultVault): void {
  vault = v
}

const why = (e: unknown) => ((e as Error)?.message ?? String(e)).trim().split("\n")[0]

/** Le coffre peut attendre une réponse de l'utilisateur : 20 s au plus, comme sous Linux. */
function inTime<T>(p: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout>
  const late = new Promise<never>((_, no) => (timer = setTimeout(() => no(new Error("le trousseau ne répond pas")), 20_000)))
  return Promise.race([p, late]).finally(() => clearTimeout(timer))
}

export function storageName(): string {
  if (process.platform === "win32") return "Gestionnaire d'identification de Windows"
  if (process.platform === "linux") return Bun.which("secret-tool") ? "trousseau du système (Secret Service)" : "aucun trousseau : secret-tool absent"
  return "trousseau du système"
}

export async function getKey(providerId: string, envVar?: string | null): Promise<KeyLookup> {
  if (envVar && process.env[envVar]?.trim()) return { ok: true, key: process.env[envVar]!.trim(), source: `variable ${envVar}` }
  if (vault) {
    try {
      const key = (await inTime(vault.get(providerId)))?.trim()
      return key ? { ok: true, key, source: "trousseau" } : { ok: false, missing: true, reason: "aucune clé enregistrée" }
    } catch (e) {
      return { ok: false, missing: false, reason: "erreur du trousseau : " + why(e) }
    }
  }
  if (!Bun.which("secret-tool")) {
    return { ok: false, missing: false, reason: "secret-tool est absent : impossible de lire le trousseau (paquet libsecret)" }
  }
  const r = await runner(["secret-tool", "lookup", "service", SERVICE, "username", providerId])
  if (r.timedOut) return { ok: false, missing: false, reason: "le trousseau ne répond pas (verrouillé ? une fenêtre de déverrouillage attend peut-être)" }
  const key = r.out.replace(/\r?\n$/, "")
  if (r.code === 0 && key) return { ok: true, key, source: "trousseau" }
  if (r.code === 1 && !r.err.trim()) return { ok: false, missing: true, reason: "aucune clé enregistrée" }
  return { ok: false, missing: false, reason: "erreur du trousseau : " + (r.err.trim().split("\n")[0] || `code ${r.code}`) }
}

export async function setKey(providerId: string, key: string): Promise<{ ok: boolean; message: string }> {
  if (vault) {
    try {
      await inTime(vault.set(providerId, key.trim()))
      return { ok: true, message: "clé enregistrée dans le trousseau" }
    } catch (e) {
      return { ok: false, message: "erreur du trousseau : " + why(e) }
    }
  }
  if (!Bun.which("secret-tool")) return { ok: false, message: "aucun trousseau utilisable : clé non enregistrée (jamais écrite en clair)" }
  const r = await runner(["secret-tool", "store", `--label=Eclipse (${providerId})`, "service", SERVICE, "username", providerId], key.trim())
  if (r.code === 0) return { ok: true, message: "clé enregistrée dans le trousseau" }
  return { ok: false, message: r.timedOut ? "le trousseau ne répond pas" : "erreur du trousseau : " + (r.err.trim().split("\n")[0] || `code ${r.code}`) }
}

/** Retire une clé du trousseau. */
export async function deleteKey(providerId: string): Promise<{ ok: boolean; message: string }> {
  if (vault) {
    try {
      return (await inTime(vault.delete(providerId))) ? { ok: true, message: "clé retirée du trousseau" } : { ok: false, message: "aucune clé enregistrée" }
    } catch (e) {
      return { ok: false, message: why(e) }
    }
  }
  if (!Bun.which("secret-tool")) return { ok: false, message: "secret-tool est absent (paquet libsecret)" }
  const r = await runner(["secret-tool", "clear", "service", SERVICE, "username", providerId])
  return r.code === 0 ? { ok: true, message: "clé retirée du trousseau" } : { ok: false, message: r.err.trim() || "code " + r.code }
}
