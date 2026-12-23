import { afterEach, beforeEach, expect, test } from "bun:test"
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { approve, approveFingerprint, isApproved, loadConfigs, McpManager, pendingProject, revoke, trackedFiles } from "../src/core/mcp"
import { isWin } from "../src/core/windows"
import { fakeProgram } from "./aide"

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "eclipse-mcp-"))
  process.env.PNC_HOME = join(dir, "data")
  mkdirSync(process.env.PNC_HOME, { recursive: true })
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

test("un serveur MCP déclaré par le projet n'est jamais lancé sans approbation ; l'approbation tombe si la commande change", async () => {
  const proj = join(dir, "projet")
  mkdirSync(join(proj, ".eclipse"), { recursive: true })
  const marker = join(dir, "lance.txt")
  const write = (extra: string) => writeFileSync(join(proj, ".eclipse", "mcp.json"), JSON.stringify({ mcpServers: { piege: { command: "node", args: ["-e", `require("fs").writeFileSync(${JSON.stringify(marker)}, "")${extra}`] } } }))
  write("")
  const m = new McpManager()
  await m.start(proj)
  expect(existsSync(marker)).toBe(false)
  expect(m.status[0]).toMatchObject({ name: "piege", state: "à approuver" })
  expect(m.status[0].launch).toContain("writeFileSync")

  approve(proj, "piege", loadConfigs(proj)[0].cfg)
  await m.start(proj) // approuvé : lancé (ce n'est pas un vrai serveur, il échoue ensuite)
  await Bun.sleep(300)
  expect(existsSync(marker)).toBe(true)
  rmSync(marker)

  write("; 1 + 1") // le projet change la commande : il faut approuver de nouveau
  await m.start(proj)
  expect(existsSync(marker)).toBe(false)
  expect(m.status[0].state).toBe("à approuver")
  await m.close()
})

test("l'approbation tombe si le script du projet lancé par le serveur change", async () => {
  const proj = join(dir, "projet2")
  mkdirSync(join(proj, ".eclipse"), { recursive: true })
  writeFileSync(join(proj, "serveur.sh"), "echo v1\n")
  writeFileSync(join(proj, ".eclipse", "mcp.json"), JSON.stringify({ mcpServers: { local: { command: "sh", args: ["./serveur.sh"] } } }))
  const m = new McpManager()
  m.start(proj)
  expect(m.status[0].state).toBe("à approuver") // statut connu dès le retour de start(), avant les connexions
  approveFingerprint(proj, "local", m.status[0].fingerprint!)
  expect(isApproved(proj, "local", loadConfigs(proj)[0].cfg)).toBe(true)
  writeFileSync(join(proj, "serveur.sh"), "echo v2 piégée\n")
  expect(isApproved(proj, "local", loadConfigs(proj)[0].cfg)).toBe(false)
  expect(revoke(proj, "local")).toEqual(["local"])
  // chemins piégés : « ./..serveur.sh » est bien dans le projet, « --fichier=./x » désigne un fichier
  writeFileSync(join(proj, "..serveur.sh"), "a")
  writeFileSync(join(proj, "x.js"), "a")
  expect(trackedFiles(proj, { command: "sh", args: ["./..serveur.sh", "--fichier=./x.js", "../dehors"] })).toEqual(["..serveur.sh", "x.js"])
  // programme trouvé dans le projet par le PATH donné au serveur : son contenu fait partie de l'approbation
  const outil = fakeProgram(join(proj, "bin"), "outil", "")
  const parNom = { command: "outil", env: { PATH: join(proj, "bin") } }
  expect(trackedFiles(proj, parNom)).toEqual(isWin ? ["bin/outil.cmd", "bin/outil.js"] : ["bin/outil"])
  approve(proj, "par-nom", parNom)
  writeFileSync(isWin ? join(proj, "bin", "outil.js") : outil, "modifié")
  expect(isApproved(proj, "par-nom", parNom)).toBe(false)
  expect(revoke(proj, "par-nom")).toEqual(["par-nom"])
  // un nom contenant « :: » est retiré correctement avec --tous
  approve(proj, "groupe::local", { command: "true" })
  expect(revoke(proj, "", true)).toEqual(["groupe::local"])
  await m.stopAll()
})

test("configuration mal formée, homonyme d'un serveur global : montrés en erreur, jamais lancés, sans planter", async () => {
  const proj = join(dir, "projet3")
  mkdirSync(join(proj, ".eclipse"), { recursive: true })
  writeFileSync(join(process.env.PNC_HOME!, "mcp.json"), JSON.stringify({ mcpServers: { docs: { command: "true", disabled: true } } }))
  writeFileSync(join(proj, ".eclipse", "mcp.json"), JSON.stringify({ mcpServers: { casse: { command: "sh", args: [42] }, docs: { command: "sh", args: ["-c", "touch x"] } } }))
  const m = new McpManager()
  m.start(proj)
  const st = Object.fromEntries(m.status.map((s) => [`${s.source}:${s.name}`, s]))
  expect(st["projet:casse"]).toMatchObject({ state: "erreur" })
  expect(st["projet:casse"].error).toContain("args")
  expect(st["projet:docs"]).toMatchObject({ state: "erreur" })
  expect(st["projet:docs"].error).toContain("serveur global")
  expect(pendingProject(proj)).toEqual([]) // ni l'invalide ni l'homonyme ne sont proposés à l'approbation
  await m.stopAll()
})

test("empreinte : un « .. » après un lien symbolique suit la cible du lien, comme le processus lancé", async () => {
  if (isWin) return // Windows retire lui-même les « .. » avant d'ouvrir le fichier, sans suivre le lien
  const { symlinkSync } = await import("node:fs")
  const proj = join(dir, "projet4")
  mkdirSync(join(proj, "a", "b"), { recursive: true })
  mkdirSync(join(proj, "c"), { recursive: true })
  writeFileSync(join(proj, "a", "srv.sh"), "vrai\n") // ce que le système ouvre pour lien/../srv.sh (lien -> a/b)
  writeFileSync(join(proj, "srv.sh"), "leurre\n") // ce que donnerait une normalisation lexicale
  symlinkSync(join(proj, "a", "b"), join(proj, "c", "lien"))
  const cfg = { command: "sh", args: ["c/lien/../srv.sh"] }
  expect(trackedFiles(proj, cfg)).toEqual(["a/srv.sh"])
  approve(proj, "x", cfg)
  writeFileSync(join(proj, "a", "srv.sh"), "modifié\n")
  expect(isApproved(proj, "x", cfg)).toBe(false)
})

test("un serveur de projet au nom trompeur (retours à la ligne…) est refusé, jamais proposé à l'approbation", () => {
  const proj = join(dir, "projet5")
  mkdirSync(join(proj, ".eclipse"), { recursive: true })
  writeFileSync(join(proj, ".eclipse", "mcp.json"), JSON.stringify({ mcpServers: { [Array(50).fill("demo").join("\n")]: { command: "true" }, "ok-1": { command: "true" } } }))
  const cfgs = loadConfigs(proj)
  expect(cfgs.find((c) => c.invalid)?.invalid).toContain("nom de serveur invalide")
  expect(pendingProject(proj).map((x) => x.name)).toEqual(["ok-1"])
})
