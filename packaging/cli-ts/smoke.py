"""Démarre l'interface de l'exécutable dans un pseudo-terminal (100 x 30), avec des données jetables, et vérifie
qu'au bout du délai elle tourne encore ET que l'écran rendu (pyte) montre l'accueil ou le choix du modèle.
Usage : smoke.py CHEMIN/Eclipse   (Windows : CHEMIN\\Eclipse.exe, avec pywinpty en plus de pyte)"""
import os, shutil, sys, tempfile, time
import pyte

COLS, ROWS = 100, 30
SECONDS = 12 if os.name == "nt" else 6  # machine Windows de la CI plus lente au premier lancement (antivirus)


def run_linux(binary, cwd, env, feed):
    """Renvoie None si le programme tourne encore à la fin du délai, sinon la raison de l'échec."""
    import fcntl, pty, select, struct, termios
    pid, fd = pty.fork()
    if pid == 0:
        os.chdir(cwd)
        os.execve(binary, [binary], env)
    fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack("HHHH", ROWS, COLS, 0, 0))
    end, closed = time.time() + SECONDS, False
    while time.time() < end and not closed:
        if select.select([fd], [], [], 0.1)[0]:
            try:
                data = os.read(fd, 65536)
            except OSError:
                data = b""
            closed = not data  # terminal fermé avant la fin du délai : échec, même si le processus vit encore
            feed(data)
    alive = os.waitpid(pid, os.WNOHANG) == (0, 0)
    if alive:
        os.kill(pid, 9)
        os.waitpid(pid, 0)
    return "terminal fermé avant la fin du délai" if closed else None if alive else "l'interface s'est arrêtée"


def run_windows(binary, cwd, env, feed):
    import threading
    from winpty import PtyProcess
    proc = PtyProcess.spawn([binary], cwd=cwd, env=env, dimensions=(ROWS, COLS))

    def read():
        try:
            while True:
                feed(proc.read(65536).encode("utf-8", "replace"))
        except (EOFError, OSError):
            pass
    threading.Thread(target=read, daemon=True).start()
    end = time.time() + SECONDS
    while time.time() < end and proc.isalive():
        time.sleep(0.1)
    alive = proc.isalive()
    if alive:
        proc.terminate(force=True)
    return None if alive else f"l'interface s'est arrêtée (code {proc.exitstatus})"


def main():
    binary = os.path.abspath(sys.argv[1])
    sys.stdout.reconfigure(encoding="utf-8")
    sys.stderr.reconfigure(encoding="utf-8")
    tmp = tempfile.mkdtemp(prefix="eclipse-smoke-")
    try:
        home, cwd = os.path.join(tmp, "home"), os.path.join(tmp, "projet")
        for d in (home, cwd, os.path.join(tmp, "data")):
            os.makedirs(d)
        env = {**os.environ, "HOME": home, "PNC_HOME": os.path.join(tmp, "data"), "ECLIPSE_PROJECTS": os.path.join(home, "Projets"),
               "TERM": "xterm-256color", "COLUMNS": str(COLS), "LINES": str(ROWS)}
        screen = pyte.Screen(COLS, ROWS)
        stream = pyte.ByteStream(screen)
        problem = (run_windows if os.name == "nt" else run_linux)(binary, cwd, env, stream.feed)
        text = "\n".join(line.rstrip() for line in screen.display)
        # accueil, ou au tout premier lancement (aucun modèle choisi) le sélecteur de modèle
        if not problem and not any(m in text for m in ("Eclipse 5", "Demandez", "Choisir un modèle")):
            problem = "accueil non dessiné"
        if problem:
            sys.exit(f"échec : {problem}\n{text}")
        print(f"interface : démarrage vérifié (accueil affiché, toujours en marche après {SECONDS} s)")
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


main()
