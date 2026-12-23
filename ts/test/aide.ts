/** Aides communes aux essais, pour Linux et Windows. */
import { chmodSync, mkdirSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { isWin } from "../src/core/windows"

const node = Bun.which("node") ?? ""
export const nodeDir = dirname(node)

/**
 * Faux programme écrit en JavaScript (Node). Sous Linux : un script exécutable ; sous Windows : un lanceur « .cmd »
 * identique à ceux de npm, pour passer par le même chemin que les vrais agents. Renvoie ce qu'un utilisateur lancerait.
 */
export function fakeProgram(dir: string, name: string, js: string): string {
  if (!node) throw new Error("Node.js est nécessaire à ces essais")
  mkdirSync(dir, { recursive: true })
  if (!isWin) {
    const p = join(dir, name)
    writeFileSync(p, `#!${node}\n${js}`)
    chmodSync(p, 0o755)
    return p
  }
  writeFileSync(join(dir, `${name}.js`), js)
  const p = join(dir, `${name}.cmd`)
  writeFileSync(p, ["@ECHO off", "GOTO start", ":find_dp0", "SET dp0=%~dp0", "EXIT /b", ":start", "SETLOCAL", "CALL :find_dp0", "",
    'IF EXIST "%dp0%\\node.exe" (', '  SET "_prog=%dp0%\\node.exe"', ") ELSE (", '  SET "_prog=node"', "  SET PATHEXT=%PATHEXT:;.JS;=;%", ")", "",
    `endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\${name}.js" %*`, ""].join("\r\n"))
  return p
}

/** Remet l'environnement tel qu'il était, sans remplacer process.env (sous Windows, il ignore la casse des noms). */
export function restoreEnv(before: Record<string, string | undefined>): void {
  for (const k of Object.keys(process.env)) if (!(k in before)) delete process.env[k]
  for (const [k, v] of Object.entries(before)) process.env[k] = v
}

/** Un processus est-il encore en vie ? */
export function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}
