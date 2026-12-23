import { isWin, taskkill, windowsArgv, windowsJob } from "./windows"

/**
 * Lancement de programmes externes sans orphelins : chaque programme démarre dans son propre groupe de processus (sous
 * Windows : dans un « job », et sans fenêtre de console).
 * Un délai dépassé ou une annulation tue tout le groupe (le programme et ses enfants). Les groupes encore vivants
 * sont tués à la fermeture d'Eclipse (sortie normale, Ctrl+C, terminal fermé, arrêt demandé).
 */
const live = new Set<number>()
interface Running { pid: number; exitCode: number | null; signalCode: unknown }
const adopted = new Map<number, { proc: Running; close: (() => void) | null }>() // Windows : programmes à arrêter

/** Options de lancement communes : groupe à part sous Linux, console cachée sous Windows. */
export const GROUP = isWin ? { windowsHide: true } : { detached: true }

/** Commande telle que le système sait la lancer (sous Windows : chemin complet, lanceurs npm résolus). */
export const launchable = (cmd: string[], cwd?: string, PATH?: string): string[] =>
  isWin ? windowsArgv(cmd, { cwd, which: (n) => Bun.which(n, PATH === undefined ? undefined : { PATH }) }) : cmd

/** À appeler juste après le lancement d'un programme que killGroup devra arrêter avec ses enfants. */
export function adopt(proc: Running): void {
  if (isWin) adopted.set(proc.pid, { proc, close: windowsJob(proc.pid) })
}

export function killGroup(pid: number, signal: NodeJS.Signals = "SIGKILL"): void {
  try {
    if (isWin) {
      // Le job arrête tout ce qui a été lancé après son ouverture ; taskkill, d'abord, les enfants nés juste avant.
      // Un programme déjà fini n'est pas visé par taskkill : Windows a pu redonner son numéro à un autre.
      const a = adopted.get(pid)
      if (!a) return // déjà arrêté
      adopted.delete(pid)
      if (a.proc.exitCode === null && a.proc.signalCode === null) Bun.spawnSync([taskkill(), "/T", "/F", "/PID", String(pid)], { windowsHide: true, timeout: 3000 })
      a.close?.()
    } else process.kill(-pid, signal)
  } catch {
    try {
      process.kill(pid, signal)
    } catch {}
  }
}

function killAll(): void {
  for (const pid of live) killGroup(pid)
  live.clear()
}

let hooked = false
function hookExit(): void {
  if (hooked) return
  hooked = true
  process.on("exit", killAll)
  for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
    process.on(sig, () => {
      killAll()
      process.exit(128 + ({ SIGINT: 2, SIGTERM: 15, SIGHUP: 1 } as const)[sig])
    })
  }
}

export function liveCount(): number {
  return live.size
}

export interface RunResult {
  code: number | null
  out: string
  err: string
  timedOut: boolean
}

/** Lit un flux au fur et à mesure : ce qui est déjà arrivé reste disponible si on cesse d'attendre. */
function collect(stream: ReadableStream<Uint8Array>) {
  const reader = stream.getReader()
  const decoder = new TextDecoder()
  let text = ""
  const done = (async () => {
    for (let r = await reader.read(); !r.done; r = await reader.read()) text += decoder.decode(r.value, { stream: true })
    text += decoder.decode()
  })().catch(() => {})
  return { done, text: () => text, cancel: () => void reader.cancel().catch(() => {}) }
}

/** Lance `cmd`, attend sa fin (ou le délai), renvoie la sortie. */
export async function runCmd(cmd: string[], opts: { input?: string; timeoutMs?: number; env?: Record<string, string | undefined>; cwd?: string; signal?: AbortSignal } = {}): Promise<RunResult> {
  if (opts.signal?.aborted) return { code: null, out: "", err: "interrompu", timedOut: false }
  hookExit()
  let proc: ReturnType<typeof Bun.spawn>
  try {
    proc = Bun.spawn(launchable(cmd, opts.cwd), { stdin: opts.input === undefined ? "ignore" : "pipe", stdout: "pipe", stderr: "pipe", ...GROUP,
                            env: opts.env as Record<string, string> | undefined, cwd: opts.cwd })
  } catch (e) {
    return { code: null, out: "", err: (e as Error).message, timedOut: false }
  }
  live.add(proc.pid)
  adopt(proc)
  if (opts.input !== undefined && proc.stdin && typeof proc.stdin !== "number") {
    proc.stdin.write(opts.input)
    proc.stdin.end()
  }
  let timedOut = false
  let abandon = () => {}
  const abandoned = new Promise<void>((r) => (abandon = r))
  // un enfant échappé peut garder la sortie ouverte : une fois l'arrêt demandé, on n'attend plus que 2 s
  const stop = () => {
    killGroup(proc.pid)
    setTimeout(abandon, 2000).unref()
  }
  const timer = setTimeout(() => {
    timedOut = true
    stop()
  }, opts.timeoutMs ?? 30_000)
  opts.signal?.addEventListener("abort", stop, { once: true })
  try {
    const [out, err] = [collect(proc.stdout as ReadableStream<Uint8Array>), collect(proc.stderr as ReadableStream<Uint8Array>)]
    const code = await Promise.race([Promise.all([proc.exited, out.done, err.done]).then((r) => r[0]), abandoned.then(() => null)])
    out.cancel()
    err.cancel()
    return { code: timedOut ? null : code, out: out.text(), err: err.text(), timedOut }
  } finally {
    clearTimeout(timer)
    opts.signal?.removeEventListener("abort", stop)
    killGroup(proc.pid) // les enfants restés en arrière-plan ne survivent pas
    live.delete(proc.pid)
  }
}
