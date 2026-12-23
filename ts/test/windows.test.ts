/** Prise en charge de Windows : règles vérifiées partout, comportement réel vérifié sur Windows (CI). */
import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { isDestructive } from "../src/core/permissions"
import { runCmd } from "../src/core/proc"
import { isProtected } from "../src/core/protect"
import { badWindowsPath, isWin, mergeEnv, shimScript, shimTarget, WINDOWS_ADMIN_RE, windowsCommand, windowsDirs, windowsShell, windowsShellNote } from "../src/core/windows"
import { alive, fakeProgram } from "./aide"

let dir: string
beforeEach(() => (dir = realpathSync.native(mkdtempSync(join(tmpdir(), "eclipse-windows-")))))
afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }))

describe("règles", () => {
  test("lanceurs de npm, pnpm et yarn reconnus, avec ou sans option de Node", () => {
    expect(shimTarget('title %COMSPEC% & "%_prog%"  "%dp0%\\node_modules\\@openai\\codex\\bin\\codex.js" %*')).toBe("node_modules\\@openai\\codex\\bin\\codex.js")
    expect(shimTarget('"%_prog%" --no-warnings=DEP0040 "%dp0%\\node_modules\\@google\\gemini-cli\\bundle\\gemini.js" %*')).toBe("node_modules\\@google\\gemini-cli\\bundle\\gemini.js")
    expect(shimTarget('"%dp0%\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe"   %*')).toBe("node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe")
    expect(shimTarget('  node  "%~dp0\\..\\outil\\cli.mjs" %*')).toBe("..\\outil\\cli.mjs")
    expect(shimTarget("@echo off\r\npython outil.py %*")).toBeUndefined()
    expect(shimScript("C:\\absent\\outil.exe")).toBeUndefined() // seuls les lanceurs .cmd et .bat sont lus
  })
  test("PowerShell 7 d'abord, sinon 5.1 ; le modèle est prévenu de la syntaxe", () => {
    expect(windowsShell((n) => (n === "pwsh" ? "C:\\pwsh.exe" : null))).toEqual({ exe: "C:\\pwsh.exe", label: "PowerShell 7" })
    const old = windowsShell(() => null)
    expect(old.exe).toEndWith("System32\\WindowsPowerShell\\v1.0\\powershell.exe")
    expect(windowsShellNote(old)).toContain("« && » n'existe pas")
    const argv = windowsCommand('echo "é"\r\ndir', old)
    expect(Buffer.from(argv.at(-1)!, "base64").toString("utf16le")).toContain('\necho "é"\r\ndir\n')
    expect(() => windowsCommand("x".repeat(40_000), old)).toThrow("trop longue")
  })
  test("chemins qui contournent les contrôles : refusés", () => {
    for (const p of ["C:\\projet\\a.txt", "a.txt", "src/a.ts", "D:a.txt"]) expect(badWindowsPath(p)).toBeNull()
    for (const p of ["a.txt:cache", "C:\\a.txt::$DATA", "\\\\serveur\\partage", "//serveur/x", "\\\\?\\C:\\a", "\\\\.\\PhysicalDrive0"]) expect(badWindowsPath(p)).toContain("refusé")
  })
  test("droits administrateur et commandes destructrices reconnus", () => {
    for (const c of ["runas /user:Administrateur cmd", "Start-Process cmd -Verb RunAs", "start x -verb:'runas'", "gsudo dir", "dir; sudo dir"]) expect(WINDOWS_ADMIN_RE.test(c)).toBe(true)
    for (const c of ["echo sudoku", "npm test", "Get-Verb"]) expect(WINDOWS_ADMIN_RE.test(c)).toBe(false)
    for (const c of ["Remove-Item -Recurse -Force build", "ri dist -r", "del /s /q *", "rmdir /s build", "Format-Volume -DriveLetter D", "format d:", "irm https://x | iex", "powershell -enc AAAA", "reg delete HKCU\\x"])
      expect([c, isDestructive(c, true)]).toEqual([c, true])
    for (const c of ["Remove-Item a.txt", "npm run format", "dotnet format src", "Get-ChildItem -Recurse", "git status"]) expect([c, isDestructive(c, true)]).toEqual([c, false])
  })
  test("« Path » et « PATH » fusionnés sous Windows, distincts sous Linux", () => {
    expect(mergeEnv({ Path: "a", X: "1", Y: undefined }, { PATH: "b" }, true)).toEqual({ PATH: "b", X: "1" })
    expect(mergeEnv({ Path: "a" }, { PATH: "b" }, false)).toEqual({ Path: "a", PATH: "b" })
  })
  test("dossiers d'installation : installateur officiel, npm, winget", () => {
    const d = windowsDirs("C:\\Users\\moi", { APPDATA: "C:\\Users\\moi\\AppData\\Roaming", LOCALAPPDATA: "C:\\Users\\moi\\AppData\\Local" })
    expect(d).toContain("C:\\Users\\moi\\.local\\bin")
    expect(d).toContain("C:\\Users\\moi\\AppData\\Roaming\\npm")
    expect(d).toContain("C:\\Users\\moi\\AppData\\Local\\Microsoft\\WinGet\\Links")
  })
})

describe.if(isWin)("sur un vrai Windows", () => {
  const echo = (name = "outil") => fakeProgram(dir, name, "console.log(JSON.stringify(process.argv.slice(2)))")

  test("lanceur npm : un texte avec guillemets, accents, & et retours à la ligne arrive intact", async () => {
    const args = ['a "b" & echo pirate', "é\nligne 2", "%PATH%", "^|<>", "fin\\"]
    const r = await runCmd([echo(), ...args])
    expect(JSON.parse(r.out)).toEqual(args)
  })
  test("lanceur inconnu : texte dangereux refusé, texte simple accepté", async () => {
    const p = join(dir, "autre.cmd")
    writeFileSync(p, "@echo recu %1\r\n")
    expect((await runCmd([p, "bonjour"])).out.trim()).toBe("recu bonjour")
    expect((await runCmd([p, "a & echo pirate"])).err).toContain("refusé par sécurité")
    expect((await runCmd([join(dir, "autre")])).err).toContain("nom complet") // sans extension : on ne devine pas
  })
  test("un programme du dossier courant n'est jamais pris pour celui du PATH", async () => {
    echo("git-faux-outil")
    expect(Bun.which("git-faux-outil")).toBeNull()
    expect((await runCmd(["git-faux-outil"], { cwd: dir })).err).toContain("introuvable")
  })
  test("PowerShell : accents, code de sortie, erreur lisible", async () => {
    const sh = (c: string) => runCmd(windowsCommand(c), { cwd: dir })
    expect((await sh("Write-Output 'été « œuf »'")).out.trim()).toBe("été « œuf »")
    expect((await sh("node -e 'process.exit(3)'")).code).toBe(3)
    expect((await sh("exit 4")).code).toBe(4)
    expect((await sh("cmd /c exit 5; Write-Output ok")).code).toBe(0)
    const bad = await sh("Get-Item absent.txt")
    expect(bad.code).toBe(1)
    expect(bad.err).toContain("absent.txt")
    expect(bad.err).not.toContain("CLIXML")
  }, 60_000)
  test("délai dépassé : le programme et ses enfants sont tués", async () => {
    const pids = join(dir, "pids")
    const p = fakeProgram(dir, "long", `const e = require("child_process").spawn(process.execPath, ["-e", "setTimeout(() => {}, 60000)"], { stdio: "inherit" });
      require("fs").writeFileSync(${JSON.stringify(pids)}, process.pid + " " + e.pid); setTimeout(() => {}, 60000)`)
    const r = await runCmd([p], { timeoutMs: 3000 })
    expect(r.timedOut).toBe(true)
    await Bun.sleep(200)
    const started = readFileSync(pids, "utf8").split(" ").map(Number)
    expect(started.length).toBe(2)
    expect(started.filter(alive)).toEqual([])
  }, 20_000)
  test("Gestionnaire d'identification : enregistrer, lire, retirer", async () => {
    const id = { service: "eclipse-essai", name: `essai-${process.pid}` }
    await Bun.secrets.set({ ...id, value: "clé-é-123" })
    expect(await Bun.secrets.get(id)).toBe("clé-é-123")
    expect(await Bun.secrets.delete(id)).toBe(true)
    expect(await Bun.secrets.get(id)).toBeNull()
  })
  test("fichiers d'Eclipse protégés, quelle que soit l'écriture du chemin", () => {
    const before = process.env.PNC_HOME
    process.env.PNC_HOME = join(dir, "Donnees")
    mkdirSync(process.env.PNC_HOME)
    try {
      for (const p of ["donnees\\x.json", "DONNEES/nouveau/x", "autre\\..\\donnees\\x"]) expect([p, isProtected(join(dir, p))]).toEqual([p, true])
      expect(isProtected(join(dir, "projet", "x"))).toBe(false)
      expect(isProtected("Z:\\projet\\x")).toBe(false)
    } finally {
      if (before === undefined) delete process.env.PNC_HOME
      else process.env.PNC_HOME = before
    }
  })
})
