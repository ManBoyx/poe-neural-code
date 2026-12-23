/**
 * Ce qui change sous Windows, regroupé ici : shell des commandes, lanceurs npm (.cmd), dossiers d'installation, chemins
 * à refuser. Les fonctions reçoivent ce dont elles dépendent en paramètre, pour être testées aussi sous Linux.
 */
import { dlopen, ptr } from "bun:ffi"
import { existsSync, readFileSync } from "node:fs"
import { win32 } from "node:path"

export const isWin = process.platform === "win32"

// Windows cherche un programme d'abord dans le dossier courant : un projet contenant un faux « git.exe » le ferait lancer.
// Cette variable, transmise aussi aux programmes lancés, limite la recherche au PATH.
if (isWin) process.env.NoDefaultCurrentDirectoryInExePath = "1"

type Which = (name: string) => string | null

const system32 = () => win32.join(process.env.SystemRoot || "C:\\Windows", "System32")
export const taskkill = () => win32.join(system32(), "taskkill.exe")

export function isWindowsProgram(path: string): boolean {
  return /\.(exe|com|cmd|bat)$/i.test(path)
}

// ------------------------------------------------------------------ commandes des modèles : PowerShell
export interface WindowsShell {
  exe: string
  label: string
}

/** PowerShell 7 s'il est installé, sinon Windows PowerShell 5.1 (présent sur tous les Windows). */
export function windowsShell(which: Which = Bun.which): WindowsShell {
  const pwsh = which("pwsh")
  if (pwsh) return { exe: pwsh, label: "PowerShell 7" }
  return { exe: which("powershell") ?? win32.join(system32(), "WindowsPowerShell", "v1.0", "powershell.exe"), label: "Windows PowerShell 5.1" }
}

// sortie en UTF-8 (accents), pas de barre de progression mêlée à la sortie
const PS_HEAD = "try{[Console]::OutputEncoding=New-Object Text.UTF8Encoding $false}catch{};$OutputEncoding=New-Object Text.UTF8Encoding $false;$ProgressPreference='SilentlyContinue'\n"
// code de sortie de la dernière instruction, comme dans un shell Linux
const PS_TAIL = "\n$eclipseOk=$?;if($eclipseOk){exit 0};if($LASTEXITCODE){exit $LASTEXITCODE};exit 1"

/** La commande passe encodée (UTF-16 en base64) : guillemets, accents et retours à la ligne arrivent intacts. */
export function windowsCommand(command: string, shell: WindowsShell = windowsShell()): string[] {
  const code = Buffer.from(PS_HEAD + command + PS_TAIL, "utf16le").toString("base64")
  if (code.length > 30_000) throw new Error("commande trop longue pour Windows : écris-la dans un fichier .ps1 du projet, puis lance ce fichier")
  return [shell.exe, "-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-OutputFormat", "Text", "-EncodedCommand", code]
}

/** Phrase ajoutée à la description de run_command : le modèle doit écrire dans la bonne syntaxe. */
export function windowsShellNote(shell: WindowsShell = windowsShell()): string {
  return ` Le système est Windows : écris en syntaxe ${shell.label}, pas en bash (Get-ChildItem, Select-String, $env:NOM` + (shell.label.endsWith("5.1") ? ", « ; » pour enchaîner car « && » n'existe pas)." : ").")
}

// ------------------------------------------------------------------ programmes installés par npm
// Lignes de lancement écrites par npm, pnpm et yarn : "%dp0%\node_modules\…\codex.js" %*
const SHIM = /"%(?:~dp0|dp0%)\\?([^"%\r\n]+?\.(?:[cm]?js|exe))"\s+%\*/i
export const shimTarget = (text: string): string | undefined => text.match(SHIM)?.[1]
/** Chemin complet du script ou du programme que désigne un lanceur « .cmd » ; rien pour un autre fichier. */
export function shimScript(path: string): string | undefined {
  const target = /\.(cmd|bat)$/i.test(path) ? shimTarget(readFileSync(path, "utf8")) : undefined
  return target && win32.resolve(win32.dirname(path), target)
}

/**
 * Commande prête à lancer sous Windows : chemin complet du programme (jamais le dossier courant), et pour un lanceur
 * « .cmd » de npm, `node script.js` directement. Passer un long texte par cmd.exe le déformerait, et un « & » y serait
 * exécuté : un lanceur inconnu n'est accepté qu'avec des arguments sans caractère spécial.
 */
export function windowsArgv(cmd: string[], opts: { cwd?: string; which?: Which } = {}): string[] {
  const argv = resolveArgv(cmd, opts.cwd ?? process.cwd(), opts.which ?? Bun.which)
  // limite de Windows : 32 767 caractères pour toute la ligne, guillemets compris
  if (argv.reduce((n, a) => n + a.length + 3 + (a.match(/["\\]/g)?.length ?? 0), 0) > 32_000) throw new Error("texte trop long pour une ligne de commande Windows (32 000 caractères) : raccourcissez la demande ou commencez une nouvelle discussion")
  return argv
}

function resolveArgv(cmd: string[], cwd: string, which: Which): string[] {
  const [name, ...args] = cmd
  const isPath = /[\\/]/.test(name)
  const path = isPath ? win32.resolve(cwd, name) : which(name)
  if (!path) throw new Error(`programme introuvable : ${name}`)
  // sans extension, Windows choisirait lui-même le fichier : celui qui a été montré et approuvé doit être celui qui est lancé
  if (isPath && !isWindowsProgram(path)) throw new Error(`${name} : indiquez le nom complet du programme, avec .exe, .cmd ou .bat`)
  if (!/\.(cmd|bat)$/i.test(path)) return [path, ...args]
  const script = shimScript(path)
  if (script) {
    if (/\.exe$/i.test(script)) return [script, ...args]
    const local = win32.join(win32.dirname(path), "node.exe")
    const node = existsSync(local) ? local : which("node")
    if (!node) throw new Error(`Node.js est introuvable : ${win32.basename(path)} en a besoin`)
    return [node, script, ...args]
  }
  if (args.some((a) => /[&|<>^"%!()\r\n]/.test(a))) throw new Error(`${win32.basename(path)} : lanceur non reconnu, texte refusé par sécurité (caractères spéciaux de cmd.exe)`)
  return [win32.join(system32(), "cmd.exe"), "/d", "/c", path, ...args]
}

/** Environnement complété. Sous Windows, « Path » et « PATH » désignent la même variable : une seule est gardée. */
export function mergeEnv(base: Record<string, string | undefined>, extra: Record<string, string>, windows = isWin): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [k, v] of [...Object.entries(base), ...Object.entries(extra)]) if (v !== undefined) out[windows ? k.toUpperCase() : k] = v
  return out
}

/** Dossiers où les agents s'installent sous Windows (npm, installateurs officiels, winget, Scoop, pnpm, Volta). */
export function windowsDirs(home: string, env: Record<string, string | undefined> = process.env): string[] {
  const j = win32.join
  const roaming = env.APPDATA || j(home, "AppData", "Roaming")
  const local = env.LOCALAPPDATA || j(home, "AppData", "Local")
  return [
    j(home, ".local", "bin"), j(roaming, "npm"), j(home, ".claude", "local"), j(home, ".opencode", "bin"), j(home, ".bun", "bin"), j(home, ".cargo", "bin"),
    j(local, "Microsoft", "WinGet", "Links"), j(home, "scoop", "shims"), j(local, "pnpm"), j(local, "Volta", "bin"), j(home, "go", "bin"),
    j(env.ProgramFiles || "C:\\Program Files", "nodejs"),
  ]
}

// ------------------------------------------------------------------ arrêt d'un programme et de tous ses enfants
/**
 * Range un programme dans un « job » Windows : tout ce qu'il lance y reste, et la fonction renvoyée arrête l'ensemble,
 * même les enfants dont le parent est déjà fini (taskkill ne les retrouve pas). Le job est fermé par Windows avec
 * Eclipse : rien ne survit à un plantage. Renvoie null si Windows refuse (l'appelant se rabat sur taskkill).
 */
export function windowsJob(pid: number): (() => void) | null {
  try {
    const k = kernel32()
    const job = k.CreateJobObjectW(null, null)
    if (!job) return null
    const info = new Uint8Array(144) // JOBOBJECT_EXTENDED_LIMIT_INFORMATION (64 bits)
    new DataView(info.buffer).setUint32(16, 0x2000, true) // LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
    const process = k.SetInformationJobObject(job, 9, ptr(info), info.length) ? k.OpenProcess(0x0101, 0, pid) : null // PROCESS_SET_QUOTA | PROCESS_TERMINATE
    const adopted = !!process && !!k.AssignProcessToJobObject(job, process)
    if (process) k.CloseHandle(process)
    if (!adopted) return (k.CloseHandle(job), null)
    let open = true
    return () => {
      if (!open) return
      open = false
      k.TerminateJobObject(job, 1)
      k.CloseHandle(job)
    }
  } catch {
    return null
  }
}

let kernel: ReturnType<typeof openKernel32> | undefined
const kernel32 = () => (kernel ??= openKernel32()).symbols
const openKernel32 = () => dlopen("kernel32.dll", {
  CreateJobObjectW: { args: ["ptr", "ptr"], returns: "ptr" },
  SetInformationJobObject: { args: ["ptr", "i32", "ptr", "u32"], returns: "i32" },
  OpenProcess: { args: ["u32", "i32", "u32"], returns: "ptr" },
  AssignProcessToJobObject: { args: ["ptr", "ptr"], returns: "i32" },
  TerminateJobObject: { args: ["ptr", "u32"], returns: "i32" },
  CloseHandle: { args: ["ptr"], returns: "i32" },
})

// ------------------------------------------------------------------ chemins et droits
/** Flux cachés (« fichier.txt:autre »), partages réseau et accès bruts (« \\?\ », « \\.\ ») : ils contournent les contrôles de dossier. */
export function badWindowsPath(path: string): string | null {
  if (/^[\\/]{2}/.test(path)) return "chemin réseau ou périphérique refusé"
  if (path.replace(/^[A-Za-z]:/, "").includes(":")) return "chemin refusé : « : » n'est permis qu'après la lettre du disque"
  return null
}

/** Demande de droits administrateur dans une commande Windows. */
export const WINDOWS_ADMIN_RE = /\b(?:runas|gsudo)(?:\.exe)?\b|(?:^|[\s;&|(])sudo(?:\.exe)?\s|-verb[\s:]+["']?runas/i

/** Commandes Windows destructrices : toujours confirmées une par une. */
export const WINDOWS_DESTRUCTIVE = [
  /\b(?:remove-item|ri|rm|del|erase|rd|rmdir)\b[^\n;|]*(?:\s-r[a-z]*\b|\s-fo[a-z]*\b|\s\/[sq]\b)/i,
  /\b(?:format-volume|clear-disk|initialize-disk|remove-partition|diskpart|clear-recyclebin|stop-computer|restart-computer)\b/i,
  /\bformat(?:\.com)?\s+[a-z]:/i, /\breg(?:\.exe)?\s+delete\b/i, /\bvssadmin\b.*\bdelete\b/i, /\bcipher\s+\/w/i,
  /\b(?:iwr|irm|invoke-webrequest|invoke-restmethod|curl)\b[^\n]*\|\s*(?:iex|invoke-expression)\b/i, /\b(?:iex|invoke-expression)\b/i, /\s-e(?:nc|ncodedcommand)\b/i,
]
