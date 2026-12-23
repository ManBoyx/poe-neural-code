import { afterEach, beforeEach, expect, test } from "bun:test"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Memory } from "../src/core/memory"
import { isDestructive, Permissions, type Decision, type Request } from "../src/core/permissions"
import { Snapshots } from "../src/core/snapshots"
import { runTool, type ToolEnv } from "../src/core/tools"
import { runCmd } from "../src/core/proc"
import { searchCommand, searchText } from "../src/core/search"
import { isWin } from "../src/core/windows"

let dir: string
let proj: string
let asked: Request[]
let answer: Decision
let env: ToolEnv
let mem: Memory

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "eclipse-tools-"))
  process.env.PNC_HOME = join(dir, "data")
  proj = join(dir, "proj")
  mkdirSync(proj)
  writeFileSync(join(proj, "a.txt"), "un\ndeux\ntrois\n")
  asked = []
  answer = "once"
  mem = new Memory(join(dir, "mem.db"))
  env = { roots: [proj], perms: new Permissions(async (r) => (asked.push(r), answer)), memory: mem, districtId: mem.district(proj), todos: [] }
})
afterEach(() => {
  mem.close()
  rmSync(dir, { recursive: true, force: true })
})

const call = (name: string, a: unknown) => runTool(env, { id: "1", name, args: JSON.stringify(a) })

test("lecture libre dans le projet, confirmée hors du projet", async () => {
  expect((await call("read_file", { path: "a.txt" })).output).toContain("    2  deux")
  expect(asked.length).toBe(0)
  writeFileSync(join(dir, "dehors.txt"), "secret")
  answer = "deny"
  const r = await call("read_file", { path: "../dehors.txt" })
  expect(r.ok).toBe(false)
  expect(asked[0].outside).toBe(true)
})

test("modification : diff montré, refus respecté, passage unique exigé", async () => {
  answer = "deny"
  const r = await call("edit_file", { path: "a.txt", old: "deux", new: "2" })
  expect(r.ok).toBe(false)
  expect(asked[0].detail).toContain("-deux")
  expect(asked[0].detail).toContain("+2")
  expect(readFileSync(join(proj, "a.txt"), "utf8")).toContain("deux")
  answer = "once"
  expect((await call("edit_file", { path: "a.txt", old: "deux", new: "2" })).ok).toBe(true)
  expect(readFileSync(join(proj, "a.txt"), "utf8")).toBe("un\n2\ntrois\n")
  expect((await call("edit_file", { path: "a.txt", old: "absent", new: "x" })).output).toContain("introuvable")
})

test("fichier aux fins de ligne Windows : lu sans « \\r », modifié sans mélanger les fins de ligne", async () => {
  writeFileSync(join(proj, "w.txt"), "un\r\ndeux\r\ntrois\r\n")
  expect((await call("read_file", { path: "w.txt" })).output).not.toContain("\r")
  expect((await call("edit_file", { path: "w.txt", old: "un\ndeux", new: "1\n2" })).ok).toBe(true)
  expect(readFileSync(join(proj, "w.txt"), "utf8")).toBe("1\r\n2\r\ntrois\r\n")
  expect((await call("edit_file", { path: "w.txt", old: "trois", new: "3" })).ok).toBe(true)
  expect(readFileSync(join(proj, "w.txt"), "utf8")).toBe("1\r\n2\r\n3\r\n")
  await call("edit_file", { path: "w.txt", old: "3", new: "3\n4" }) // passage d'une ligne remplacé par deux
  expect(readFileSync(join(proj, "w.txt"), "utf8")).toBe("1\r\n2\r\n3\r\n4\r\n")
})

test("recherche sans programme externe : même format, glob, dossiers ignorés, fichiers binaires sautés", async () => {
  mkdirSync(join(proj, "src/profond"), { recursive: true })
  mkdirSync(join(proj, "node_modules/x"), { recursive: true })
  writeFileSync(join(proj, "src/profond/b.ts"), "const Mot = 1\r\nrien\n")
  writeFileSync(join(proj, "node_modules/x/c.ts"), "mot")
  writeFileSync(join(proj, "image.bin"), "mot\0")
  expect(searchText(proj, "mot")).toBe("src/profond/b.ts:1:const Mot = 1")
  expect(searchText(proj, "MOT")).toBe("") // une majuscule dans le motif : casse respectée
  expect(searchText(proj, "un|mot", "*.txt")).toBe("a.txt:1:un")
  // dans un second processus : même résultat, motif invalide expliqué
  expect((await runCmd(searchCommand(proj, "un|mot", "*.txt"))).out).toBe("a.txt:1:un")
  expect((await runCmd(searchCommand(proj, "("))).err).toContain("motif de recherche invalide")
  expect((await call("search_files", { pattern: "deux" })).output).toMatch(/a\.txt:2:deux/)
}, 30_000)

test("modes : lecture seule refuse, modifications accepte sans demander, « toujours » retenu", async () => {
  env.perms.mode = "lecture"
  expect((await call("write_file", { path: "b.txt", content: "x" })).ok).toBe(false)
  expect(asked.length).toBe(0)
  env.perms.mode = "modifications"
  expect((await call("write_file", { path: "b.txt", content: "x" })).ok).toBe(true)
  expect(asked.length).toBe(0)
  env.perms.mode = "demander"
  answer = "session"
  expect((await call("run_command", { command: "echo bonjour" })).output).toBe("bonjour")
  if (isWin) { // sans sandbox : seule la même commande exacte est couverte
    await call("run_command", { command: "echo bonjour" })
    expect(asked.length).toBe(1)
    await call("run_command", { command: "echo encore" })
    return void expect(asked.length).toBe(2)
  }
  expect((await call("run_command", { command: "echo encore" })).output).toBe("encore")
  expect(asked.length).toBe(1) // la seconde commande « echo » est couverte par « toujours pour cette session »
})

test("bypass seulement après vérification ; sans enfermement possible, le destructif est confirmé ; sudo interdit", async () => {
  expect(() => env.perms.setMode("bypass")).toThrow()
  env.perms.bypassVerified = true
  if (isWin) return void expect(() => env.perms.setMode("bypass")).toThrow("sandbox") // jamais sous Windows
  env.perms.setMode("bypass")
  expect((await call("run_command", { command: "echo ok" })).ok).toBe(true)
  expect(asked.length).toBe(0)
  // une commande destructive NON enfermée (pas de bubblewrap) est demandée, même en bypass
  answer = "deny"
  expect(await env.perms.authorize({ tool: "run_command", kind: "exec", summary: "rm -rf build", destructive: true, confined: false, grantKey: "x" })).toBe(false)
  expect(asked[0].destructive).toBe(true)
  // enfermée dans le projet : elle passe sans question
  expect(await env.perms.authorize({ tool: "run_command", kind: "exec", summary: "rm -rf build", destructive: true, confined: true, grantKey: "x" })).toBe(true)
  expect(asked.length).toBe(1)
  expect((await call("run_command", { command: "sudo ls" })).output).toContain("sudo n'est pas permis")
  expect(isDestructive("git push --force origin main")).toBe(true)
  expect(isDestructive("git status")).toBe(false)
})

test("commande : délai dépassé arrêté, sortie bornée", async () => {
  const r = await call("run_command", { command: "sleep 30", timeout_s: 1 })
  expect(r.ok).toBe(false)
  expect(r.output).toContain("délai de 1 s dépassé")
  const big = await call("run_command", { command: isWin ? "1..20000" : "seq 1 100000" })
  expect(big.output).toContain("caractères coupés")
}, 30_000)

test("commande : déjà interrompue, elle n'est pas lancée ; un enfant échappé ne bloque pas l'arrêt", async () => {
  const mark = join(proj, "lance.txt")
  const js = `require("fs").writeFileSync(${JSON.stringify(mark)}, "")`
  expect((await runCmd(["node", "-e", js], { signal: AbortSignal.abort() })).err).toBe("interrompu")
  expect(existsSync(mark)).toBe(false)
  if (isWin) return // sous Windows, le « job » retient tous les enfants
  expect((await runCmd(["sh", "-c", "kill -TERM $$"])).code).toBe(143) // arrêté par un signal : code gardé
  const t0 = Date.now()
  const r = await runCmd(["sh", "-c", "echo avant; setsid sleep 9 & sleep 9"], { timeoutMs: 500 })
  expect(r).toMatchObject({ timedOut: true, out: "avant\n" })
  expect(Date.now() - t0).toBeLessThan(5000)
})

test("tâches et mémoire par outil", async () => {
  await call("todo_write", { items: [{ text: "écrire les tests", status: "en cours" }] })
  expect(env.todos).toEqual([{ text: "écrire les tests", status: "en cours" }])
  await call("memory_note", { kind: "decision", content: "On utilise Bun" })
  expect((await call("memory_search", { query: "bun" })).output).toContain("On utilise Bun")
})

test("instantanés : annuler remet les fichiers modifiés, supprimés et retire les ajoutés", async () => {
  const s = new Snapshots(proj)
  const before = (await s.snapshot("avant"))!
  writeFileSync(join(proj, "a.txt"), "changé\n")
  writeFileSync(join(proj, "nouveau.txt"), "x")
  const r = await s.restore(before)
  expect(r.ok).toBe(true)
  expect(readFileSync(join(proj, "a.txt"), "utf8")).toBe("un\ndeux\ntrois\n")
  expect(existsSync(join(proj, "nouveau.txt"))).toBe(false)
  expect(existsSync(join(proj, ".git"))).toBe(false) // le dépôt du projet n'est jamais créé ni touché
})

test("bypass : mot de passe vérifié par polkit, jamais par sudo ; échec et annulation expliqués", async () => {
  const { verifyPassword } = await import("../src/core/auth")
  if (process.platform === "win32" || !Bun.which("pkexec")) return
  let seen: string[] = []
  expect(await verifyPassword(async (c) => ((seen = c), 0))).toEqual({ ok: true })
  expect(seen[0]).toContain("pkexec")
  expect(seen.join(" ")).not.toContain("sudo")
  expect(await verifyPassword(async () => 126)).toEqual({ ok: false, reason: "authentification refusée ou annulée" })
  expect(await verifyPassword(async () => 127)).toEqual({ ok: false, reason: "aucune fenêtre d'authentification disponible" })
})

test("sandbox : la commande écrit dans le projet, pas ailleurs ; le bypass ne la désactive pas", async () => {
  const { available } = await import("../src/core/sandbox")
  if (!available().ok) return
  env.sandbox = true
  env.perms.bypassVerified = true
  env.perms.setMode("bypass") // le bypass classique garde les commandes enfermées dans le projet
  // hors du projet et hors de /tmp (la sandbox donne un /tmp privé) : dans le dossier personnel
  const outside = join(require("node:os").homedir(), `.eclipse-test-hors-projet-${process.pid}.txt`)
  const r = await call("run_command", { command: `echo dedans > ok.txt && cat ok.txt; echo x > ${outside}` })
  expect(r.output).toContain("dedans")
  expect(readFileSync(join(proj, "ok.txt"), "utf8")).toBe("dedans\n")
  expect(existsSync(outside)).toBe(false)
  expect(r.output).toMatch(/lecture seule|Read-only/i)
  env.sandbox = false
  env.perms.setMode("demander") // sandbox coupée hors bypass : la commande (autorisée) peut écrire ailleurs
  await call("run_command", { command: `echo x > ${outside}` })
  expect(existsSync(outside)).toBe(true)
  rmSync(outside)
})

test("garde : sandbox coupée et bypass total, une commande ne peut toujours pas écrire dans les fichiers d'Eclipse", async () => {
  if (process.platform !== "linux" || !Bun.which("bwrap")) {
    if (process.env.ECLIPSE_REQUIRE_BWRAP === "1") throw new Error("bubblewrap requis pour ce test (ECLIPSE_REQUIRE_BWRAP=1)")
    return
  }
  mkdirSync(process.env.PNC_HOME!, { recursive: true }) // dossier de données d'Eclipse (protégé)
  env.sandbox = false
  env.perms.bypassVerified = true
  env.perms.setMode("bypass-total")
  const target = join(process.env.PNC_HOME!, "ecrit-par-un-modele.txt")
  const r = await call("run_command", { command: `echo dedans > ok.txt; echo x > ${target}; echo fin` })
  expect(readFileSync(join(proj, "ok.txt"), "utf8")).toBe("dedans\n") // le projet reste modifiable
  expect(existsSync(target)).toBe(false)
  expect(r.output).toMatch(/lecture seule|Read-only/i)
})

test("garde : l'arrêt sur délai tue aussi les petits-enfants (aucun orphelin)", async () => {
  if (process.platform !== "linux" || !Bun.which("bwrap")) {
    if (process.env.ECLIPSE_REQUIRE_BWRAP === "1") throw new Error("bubblewrap requis pour ce test (ECLIPSE_REQUIRE_BWRAP=1)")
    return
  }
  env.sandbox = false
  env.perms.bypassVerified = true
  env.perms.setMode("bypass")
  const mark = 300 + (process.pid % 600)
  const r = await call("run_command", { command: `sh -c 'sleep ${mark}.5 & wait' & wait`, timeout_s: 1 })
  expect(r.ok).toBe(false)
  await Bun.sleep(300)
  const left = Bun.spawnSync(["pgrep", "-f", `^sleep ${mark}\\.5$`]).stdout.toString().trim()
  expect(left).toBe("")
})

test("garde : un descendant qui crée sa propre session meurt aussi au délai, et /proc ne montre pas l'hôte", async () => {
  if (process.platform !== "linux" || !Bun.which("bwrap")) {
    if (process.env.ECLIPSE_REQUIRE_BWRAP === "1") throw new Error("bubblewrap requis pour ce test (ECLIPSE_REQUIRE_BWRAP=1)")
    return
  }
  env.sandbox = false
  env.perms.bypassVerified = true
  env.perms.setMode("bypass")
  const mark = 900 + (process.pid % 90)
  const r = await call("run_command", { command: `setsid sleep ${mark}.7 >/dev/null 2>&1 < /dev/null & sleep 30`, timeout_s: 1 })
  expect(r.ok).toBe(false)
  await Bun.sleep(400)
  expect(Bun.spawnSync(["pgrep", "-f", `^sleep ${mark}\\.7$`]).stdout.toString().trim()).toBe("")
  const ps = await call("run_command", { command: `ls /proc | grep -c '^[0-9]'` })
  expect(Number(ps.output.trim().split("\n")[0])).toBeLessThan(10)
})

test("bypass : tout dans le projet sans confirmation, commandes enfermées ; bypass total : tout, commandes libres", async () => {
  if (process.platform !== "linux" || !Bun.which("bwrap")) {
    if (process.env.ECLIPSE_REQUIRE_BWRAP === "1") throw new Error("bubblewrap requis pour ce test (ECLIPSE_REQUIRE_BWRAP=1)")
    return
  }
  env.sandbox = false // même sandbox coupée : le bypass enferme
  env.perms.bypassVerified = true
  env.perms.setMode("bypass")
  const outside = join(require("node:os").homedir(), `.eclipse-test-bypass-${process.pid}.txt`)
  asked.length = 0
  const r = await call("run_command", { command: `rm -rf ./a.txt && echo fait; echo x > ${outside}` })
  expect(asked.length).toBe(0) // aucune question, même pour « rm -rf »
  expect(existsSync(join(proj, "a.txt"))).toBe(false) // le projet est modifiable
  expect(existsSync(outside)).toBe(false) // hors du projet : impossible (commande enfermée)
  expect(r.output).toContain("fait")
  // écrire un fichier hors du projet avec l'outil : on demande encore en bypass classique
  answer = "deny"
  const w = await call("write_file", { path: outside, content: "x" })
  expect(asked.length).toBe(1)
  expect(w.ok).toBe(false)
  // bypass total : plus aucune question, la commande peut écrire hors du projet
  env.perms.setMode("bypass-total")
  asked.length = 0
  await call("run_command", { command: `echo x > ${outside}` })
  expect(asked.length).toBe(0)
  expect(existsSync(outside)).toBe(true)
  rmSync(outside)
})

test("bypass : une commande non enfermée est toujours demandée ; sudo et ses cousins refusés où qu'ils soient", async () => {
  env.perms.bypassVerified = true
  if (!isWin) env.perms.setMode("bypass")
  answer = "deny"
  expect(await env.perms.authorize({ tool: "run_command", kind: "exec", summary: "ls", destructive: false, confined: false, grantKey: "y" })).toBe(false)
  expect(asked.length).toBe(1)
  for (const c of ["echo a && sudo ls", "(sudo id)", "x=$(sudo id)", "env FOO=1 sudo id", "echo `pkexec id`", "doas ls", "run0 id", "true; su -c id"]) {
    expect((await call("run_command", { command: c })).output).toContain("sudo n'est pas permis")
  }
  for (const c of ["/usr/bin/sudo id", "nohup sudo id", "timeout 5 sudo id", "X=1 Y=2 sudo id", "echo a\nsudo id", '"sudo" id', "'/usr/bin/sudo' id", "if true; then sudo id; fi", "for i in 1; do sudo id; done"]) {
    expect((await call("run_command", { command: c })).output).toContain("sudo n'est pas permis")
  }
  if (isWin) return
  // un simple argument n'est pas une élévation
  env.perms.setMode("bypass-total")
  for (const c of ["echo sudoku resultat", "echo su", "grep -c su /dev/null || true"]) expect((await call("run_command", { command: c })).ok).toBe(true)
})

test("une autorisation « pour la session » donnée avec la sandbox ne vaut pas sans elle", async () => {
  if (!(await import("../src/core/sandbox")).available().ok) return // sans bubblewrap, aucune commande n'est enfermée
  answer = "session"
  env.sandbox = true
  expect((await call("run_command", { command: "echo un" })).ok).toBe(true)
  expect(asked.length).toBe(1)
  expect((await call("run_command", { command: "echo deux" })).ok).toBe(true)
  expect(asked.length).toBe(1) // même commande, toujours enfermée : pas de nouvelle question
  env.sandbox = false
  answer = "deny"
  expect((await call("run_command", { command: "echo trois" })).ok).toBe(false)
  expect(asked.length).toBe(2) // sans sandbox : on redemande
})

test("dans la garde, aucun programme ne peut obtenir de droits root (no_new_privs)", async () => {
  if (isWin) return
  env.perms.bypassVerified = true
  env.perms.setMode("bypass-total")
  const r = await call("run_command", { command: "grep NoNewPrivs /proc/self/status" })
  expect(r.output).toMatch(/NoNewPrivs:\s*1/)
})
