/**
 * Recherche de texte sans programme externe : sous Windows, ni ripgrep ni grep ne sont installés d'office.
 * Elle tourne dans un second processus d'Eclipse (`Eclipse --recherche …`) : une expression régulière très coûteuse ne
 * bloque pas l'interface, et le délai ou Échap l'arrêtent comme n'importe quelle commande.
 */
import { readdirSync, readFileSync, statSync } from "node:fs"
import { join, relative } from "node:path"
import { compiled } from "./protect"

export const SEARCH_ARG = "--recherche"
const SKIP = new Set([".git", "node_modules", ".venv", "__pycache__", "target", "dist", "build"])
const MAX_LINES = 200
const PER_FILE = 20

/** Commande à lancer : l'exécutable d'Eclipse lui-même, ou Bun avec ce fichier depuis le code source. */
export function searchCommand(root: string, pattern: string, glob?: string): string[] {
  return [process.execPath, ...(compiled() ? [] : [import.meta.path]), SEARCH_ARG, root, pattern, glob ?? ""]
}

/** Lignes « fichier:numéro:texte » ; majuscules ignorées si le motif n'en contient pas, comme `rg -S`. */
export function searchText(root: string, pattern: string, glob?: string): string {
  const re = new RegExp(pattern, /[A-Z]/.test(pattern) ? "" : "i")
  const only = glob ? new Bun.Glob(glob.includes("/") ? glob : `**/${glob}`) : null
  const out: string[] = []
  const dirs = [root]
  while (dirs.length) {
    const dir = dirs.pop()!
    let entries
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      continue
    }
    for (const e of entries) {
      const path = join(dir, e.name)
      if (e.isDirectory()) {
        if (!SKIP.has(e.name)) dirs.push(path)
        continue
      }
      const rel = relative(root, path).replaceAll("\\", "/")
      if (!e.isFile() || (only && !only.match(rel))) continue
      let text: string
      try {
        if (statSync(path).size > 2_000_000) continue
        text = readFileSync(path, "utf8")
      } catch {
        continue
      }
      if (text.includes("\0")) continue // fichier binaire
      let n = 0
      for (const [i, line] of text.split(/\r?\n/).entries()) {
        if (!re.test(line)) continue
        out.push(`${rel}:${i + 1}:${line.slice(0, 400)}`)
        if (out.length >= MAX_LINES) return out.join("\n")
        if (++n >= PER_FILE) break
      }
    }
  }
  return out.join("\n")
}

/** Point d'entrée du second processus : `args` commence après SEARCH_ARG. */
export async function searchMain(args: string[]): Promise<never> {
  try {
    await Bun.write(Bun.stdout, searchText(args[0], args[1], args[2] || undefined))
    process.exit(0)
  } catch (e) {
    await Bun.write(Bun.stderr, `motif de recherche invalide : ${(e as Error).message}`)
    process.exit(2)
  }
}

if (import.meta.main && process.argv[2] === SEARCH_ARG) await searchMain(process.argv.slice(3))
