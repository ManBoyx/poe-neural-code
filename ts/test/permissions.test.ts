import { expect, test } from "bun:test"
import { existsSync, mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { bypassFile, Permissions, restoreBypassTotal, saveBypassTotal } from "../src/core/permissions"

test("bypass total gardé d'un lancement à l'autre (fichier à part), jamais sans bubblewrap", () => {
  const dir = mkdtempSync(join(tmpdir(), "eclipse-perm-"))
  const old = process.env.PNC_HOME
  process.env.PNC_HOME = dir
  try {
    const p = new Permissions(async () => "deny")
    expect(restoreBypassTotal(p, true)).toBe(false) // rien d'enregistré
    saveBypassTotal(true)
    expect(restoreBypassTotal(p, false)).toBe(false) // sans bubblewrap : refusé
    expect(p.mode).toBe("demander")
    if (process.platform === "linux") {
      expect(restoreBypassTotal(p, true)).toBe(true)
      expect(p.mode).toBe("bypass-total")
      expect(p.bypassVerified).toBe(true)
    }
    if (process.platform === "linux") {
      p.setMode("demander") // quitter le bypass total retire la vérification
      expect(p.bypassVerified).toBe(false)
      expect(() => p.setMode("bypass-total")).toThrow()
    }
    saveBypassTotal(false)
    expect(existsSync(bypassFile())).toBe(false)
    expect(restoreBypassTotal(new Permissions(async () => "deny"), true)).toBe(false)
  } finally {
    if (old === undefined) delete process.env.PNC_HOME; else process.env.PNC_HOME = old
    rmSync(dir, { recursive: true, force: true })
  }
})
