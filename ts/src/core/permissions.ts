import { existsSync, lstatSync, mkdirSync, unlinkSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { dataDir } from "./paths"
/**
 * Permissions des outils. Modes :
 *  - « demander »      : lecture libre dans le projet ; écriture et commandes confirmées une par une ;
 *  - « modifications » : écritures dans le projet acceptées d'office, commandes confirmées ;
 *  - « lecture »       : lecture seule, toute écriture ou commande refusée ;
 *  - « bypass »        : plus de confirmation, sauf actions destructrices ou hors du projet ;
 *  - « bypass total »  : aucune confirmation.
 * Le bypass n'est activé qu'après vérification du mot de passe de l'ordinateur par le système (polkit) ;
 * il dure jusqu'à la fermeture d'Eclipse.
 */
import { available as sandboxAvailable } from "./sandbox"
import { isWin, WINDOWS_DESTRUCTIVE } from "./windows"
export type PermMode = "demander" | "modifications" | "lecture" | "bypass" | "bypass-total"

export const PERM_LABEL: Record<PermMode, string> = {
  demander: "tout confirmer (recommandé)",
  modifications: "modifications du projet acceptées d'office, commandes confirmées",
  lecture: "lecture seule : aucune écriture ni commande",
  bypass: "tout dans le projet sans confirmation, commandes comprises",
  "bypass-total": "TOUT sur le PC sans confirmation, commandes libres",
}

export interface Request {
  tool: string
  kind: "read" | "write" | "exec"
  summary: string
  detail?: string // diff ou commande complète
  outside?: boolean
  destructive?: boolean
  grantKey: string // « toujours pour cette session »
  confined?: boolean // commande lancée dans la sandbox : elle ne peut écrire que dans le projet
  mustRead?: boolean // « autoriser » seulement après avoir affiché tout le détail (approbation d'un serveur MCP de projet)
}

export type Decision = "once" | "session" | "deny"

const DESTRUCTIVE = [
  /\brm\s+(-[a-z]*[rf][a-z]*\s+)+/i, /\bsudo\b/, /\bdoas\b/, /\bmkfs/, /\bdd\s+if=/, /\bshred\b/, /\bwipefs\b/, />\s*\/dev\/sd/,
  /\bgit\s+push\b.*(--force|-f\b)/, /\bgit\s+reset\s+--hard/, /\bgit\s+clean\s+-[a-z]*f/, /\bchmod\s+-R\s+777/, /:\(\)\s*\{\s*:\|:&\s*\};:/,
  /\b(curl|wget)\b[^|]*\|\s*(sudo\s+)?(ba|z)?sh\b/,
]

export function isDestructive(command: string, windows = isWin): boolean {
  return [...DESTRUCTIVE, ...(windows ? WINDOWS_DESTRUCTIVE : [])].some((r) => r.test(command))
}

export class Permissions {
  mode: PermMode = "demander"
  bypassVerified = false
  grants = new Set<string>()
  log: { tool: string; summary: string; decision: string }[] = []

  constructor(public ask: (r: Request) => Promise<Decision>) {}

  setMode(m: PermMode): void {
    if ((m === "bypass" || m === "bypass-total") && !this.bypassVerified) throw new Error("bypass non vérifié")
    // sans bubblewrap, rien n'enferme les commandes dans le projet ni ne protège les fichiers d'Eclipse : pas de bypass
    if ((m === "bypass" || m === "bypass-total") && isWin) throw new Error("pas de bypass sous Windows : la sandbox n'existe que sous Linux")
    if ((m === "bypass" || m === "bypass-total") && process.platform === "linux" && !sandboxAvailable().ok)
      throw new Error("le bypass exige bubblewrap (paquet bubblewrap) : sans lui, rien ne protège le projet ni les fichiers d'Eclipse")
    // quitter le bypass total retire aussi la vérification : le réactiver redemande le mot de passe (même instance)
    if (this.mode === "bypass-total" && m !== "bypass-total") this.bypassVerified = false
    this.mode = m
  }

  /** Décide sans demander quand c'est possible ; sinon pose la question. Renvoie true si l'action est permise. */
  async authorize(r: Request): Promise<boolean> {
    const done = (d: string, ok: boolean) => (this.log.push({ tool: r.tool, summary: r.summary, decision: d }), ok)
    if (r.kind === "read" && !r.outside) return done("lecture", true)
    if (this.mode === "lecture" && r.kind !== "read") return done("refusé (lecture seule)", false)
    if (this.mode === "bypass-total") return done("bypass total", true)
    // bypass : tout ce qui concerne le projet passe, même destructif ; une commande passe si elle est enfermée dans le
    // projet. Une commande NON enfermée (pas de bubblewrap), ou une action hors du projet, est demandée.
    if (this.mode === "bypass" && r.kind === "exec" && r.confined) return done("bypass", true)
    if (this.mode === "bypass" && r.kind !== "exec" && !r.outside) return done("bypass", true)
    const sticky = !r.destructive && !r.outside
    if (sticky && this.grants.has(r.grantKey)) return done("session", true)
    if (this.mode === "modifications" && r.kind === "write" && !r.outside) return done("modifications auto", true)
    const d = await this.ask(r)
    if (d === "session" && sticky) this.grants.add(r.grantKey)
    return done(d, d !== "deny")
  }
}

/**
 * Bypass total gardé d'un lancement à l'autre. Le réglage est un fichier à part dans les données d'Eclipse (pas une
 * préférence : /api/prefs et une autre instance restée ouverte ne peuvent ni le créer ni le recréer) ; il n'est écrit
 * qu'après la vérification du mot de passe par le système, et supprimé par tout autre mode. Les modèles et agents ne
 * peuvent pas toucher aux fichiers d'Eclipse. Linux seulement, et jamais sans bubblewrap.
 */
export const bypassFile = () => join(dataDir(), "bypass-total")

/** Enregistre (ou retire) le bypass total permanent. Lève une erreur si le disque refuse : rien n'est alors changé. */
export function saveBypassTotal(on: boolean): void {
  const f = bypassFile()
  if (on && process.platform !== "linux") return // hors Linux (pas de bubblewrap) : jamais gardé
  if (on) {
    mkdirSync(dataDir(), { recursive: true })
    writeFileSync(f, "bypass total activé après vérification du mot de passe\n", { mode: 0o600 })
  } else if (existsSync(f)) unlinkSync(f)
}

export function restoreBypassTotal(perms: Permissions, bwrapOk: boolean): boolean {
  if (process.platform !== "linux" || !bwrapOk) return false
  try { if (!lstatSync(bypassFile()).isFile()) return false } catch { return false }
  perms.bypassVerified = true
  perms.setMode("bypass-total")
  return true
}
