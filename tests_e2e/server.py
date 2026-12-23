"""Banc d'essai de l'interface : VRAI moteur Eclipse 5 (ts/src/server.ts) et tout le reste SIMULÉ.

- Fournisseur d'IA : un faux LM Studio. C'est aussi le mandataire (proxy) imposé au moteur : toutes ses requêtes, vers
  Internet comme vers un serveur local (Ollama…), arrivent ici. Seule l'adresse de LM Studio reçoit une réponse, le reste est
  refusé. Aucun port fixe : un vrai LM Studio ouvert sur la machine ne gêne pas et n'est jamais contacté.
- Agents : de faux « claude » et « codex » (scripts), seuls agents visibles du moteur.
- Isolement : le moteur démarre avec un environnement vide. Dossier personnel temporaire, PATH réduit à quelques outils
  (ni secret-tool, donc aucun trousseau lu, ni pkexec, donc aucune fenêtre de mot de passe, ni vrais agents).
"""
import json
import os
import re
import shutil
import subprocess
import sys
import threading
import time
from functools import partial
from http.server import BaseHTTPRequestHandler, SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DIST = ROOT / "desktop" / "dist"
LM_STUDIO = "http://localhost:1234/v1"  # adresse demandée par le moteur, servie par le mandataire
START_TIMEOUT = 30
TOOLS = ("bash", "sh", "env", "git", "bwrap", "setpriv", "ls", "cat", "true", "uname", "id")

ANSWER = ("Voici ce que contient le projet :\n\n- `README.md` : la présentation\n\n"
          "```python\ndef saluer(nom: str) -> str:\n    return f\"Bonjour {nom} !\"\n```\n\nVeux-tu que je crée les tests ?")
CHART = ('Voici les chiffres.\n\n```chart\n{"type":"bar","title":"Ventes","labels":["Lundi","Mardi"],'
         '"series":[{"name":"Pain","data":[3,5]}]}\n```\n')
CANVAS = "Voici l'affiche.\n\n```html\n<!doctype html><title>Affiche</title><h1>Grand bal du village</h1>\n```\n"
TRAP = ("Avant <img src=\"x\" onerror=\"document.title='pirate'\"> <script>document.title='pirate'</script>"
        "<iframe src=\"https://exemple.invalid\"></iframe><div style=\"position:fixed\">milieu</div> [lien](javascript:alert(1)) Après")


def _call(name: str, args: dict) -> dict:
    return {"id": f"appel-{name}", "name": name, "args": json.dumps(args)}


def script(body: dict) -> dict:
    """Réponse du faux modèle, décidée par la seule conversation reçue (aucun état)."""
    msgs = body["messages"]
    last = max(i for i, m in enumerate(msgs) if m["role"] == "user")
    content = msgs[last]["content"]
    results = [m["content"] for m in msgs[last + 1:] if m["role"] == "tool"]
    if isinstance(content, list):
        n = sum(1 for p in content if p["type"] == "image_url")
        return {"text": f"J'ai reçu {n} image(s)."}
    if results:
        return {"text": f"Résultat : {results[-1]}"}
    if "Lance la commande" in content:
        return {"calls": [_call("run_command", {"command": "echo salut > sortie.txt && ls"})]}
    if "Écris la note" in content:
        note = {"calls": [_call("write_file", {"path": "note.md", "content": "# Note\nune ligne\n"})]}
        return note | ({"text": "mot " * 20, "delay": 0.05} if "lentement" in content else {})
    if "lentement" in content:
        return {"thinking": "Je prends mon temps.", "text": "mot " * 400, "delay": 0.05}
    if "graphique" in content:
        return {"text": CHART}
    if "affiche" in content:
        return {"text": CANVAS}
    if "piège" in content:
        return {"text": TRAP}
    if "projet" in content:
        return {"text": ANSWER}
    return {"text": f"Réponse de {body['model']} à : {content}"}


class _Provider(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def _json(self, value) -> None:
        data = json.dumps(value).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def _refused(self) -> bool:
        if self.path.startswith(LM_STUDIO + "/"):
            return False
        self.server.refused.append(self.path)
        self.send_error(502, "adresse interdite pendant les essais")
        return True

    def do_CONNECT(self):  # HTTPS : jamais relayé
        self._refused()

    def do_GET(self):
        if self._refused():
            return
        self._json({"data": [{"id": "m1"}, {"id": "m2-coder"}]})

    def do_POST(self):
        if self._refused():
            return
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        self.server.requests.append(body)
        r = script(body)
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.end_headers()

        def send(delta: dict | None = None, **extra) -> None:
            self.wfile.write(f"data: {json.dumps({'choices': [{'delta': delta}] if delta else [], **extra})}\n\n".encode())
            self.wfile.flush()

        try:
            if r.get("thinking"):
                send({"reasoning_content": r["thinking"]})
            for piece in re.findall(r"\S+\s*|\s+", r.get("text", "")):
                send({"content": piece})
                time.sleep(r.get("delay", 0))
            for i, c in enumerate(r.get("calls", [])):
                send({"tool_calls": [{"index": i, "id": c["id"], "function": {"name": c["name"], "arguments": c["args"]}}]})
            send(usage={"prompt_tokens": 100, "completion_tokens": 20})
            self.wfile.write(b"data: [DONE]\n\n")
        except (BrokenPipeError, ConnectionResetError):
            pass  # réponse arrêtée par l'utilisateur : c'est l'un des essais


class _Interface(SimpleHTTPRequestHandler):
    """Sert desktop/dist avec la politique de sécurité (CSP) de l'application, lue dans tauri.conf.json."""
    csp = json.loads((ROOT / "desktop/src-tauri/tauri.conf.json").read_text(encoding="utf-8"))["app"]["security"]["csp"]

    def log_message(self, *_):
        pass

    def end_headers(self):
        self.send_header("Content-Security-Policy", self.csp)
        super().end_headers()


FAKE_CLAUDE = """#!{python}
import json, pathlib, sys
if "--version" in sys.argv:
    print("9.9.9 (faux Claude Code)"); sys.exit()
sys.stdin.read()
pathlib.Path("travail.txt").write_text("fait par le faux agent\\n", encoding="utf-8")
for e in ({{"type": "system", "subtype": "init", "session_id": "s-claude"}},
          {{"type": "assistant", "message": {{"content": [{{"type": "text", "text": "Fichier travail.txt créé."}}]}}}},
          {{"type": "result", "subtype": "success", "usage": {{"input_tokens": 10, "output_tokens": 5}}}}):
    print(json.dumps(e), flush=True)
"""
FAKE_CODEX = """#!{python}
import json, sys
if "--version" in sys.argv:
    print("codex-cli 9.9.9 (faux)"); sys.exit()
if sys.argv[1:3] == ["debug", "models"]:
    print('{{"models": []}}'); sys.exit()
prompt = sys.stdin.read()
if "a fait ce travail" in prompt:
    text = "Rien à redire.\\nVERDICT: APPROUVÉ"
else:
    text = json.dumps({{"simple": False, "writer": "claude", "task": "Crée travail.txt", "review": "le contenu"}})
for e in ({{"type": "thread.started", "thread_id": "s-codex"}},
          {{"type": "item.completed", "item": {{"id": "1", "type": "agent_message", "text": text}}}},
          {{"type": "turn.completed", "usage": {{"input_tokens": 10, "output_tokens": 5}}}}):
    print(json.dumps(e), flush=True)
"""


class Bench:
    """Faux fournisseur, interface et moteur, démarrés ensemble pour un essai."""

    def __init__(self, base: Path):
        self.home = base / "maison"
        self.projects = self.home / "Projets"
        self.bin = base / "bin"
        self.home.mkdir()
        self.projects.mkdir()
        self.bin.mkdir()
        for tool in TOOLS:
            if path := shutil.which(tool):
                (self.bin / tool).symlink_to(path)
        for name, source in (("claude", FAKE_CLAUDE), ("codex", FAKE_CODEX)):
            (self.bin / name).write_text(source.format(python=sys.executable), encoding="utf-8")
            (self.bin / name).chmod(0o755)
        self.provider = ThreadingHTTPServer(("127.0.0.1", 0), _Provider)
        self.provider.requests, self.provider.refused = [], []
        self.interface = ThreadingHTTPServer(("127.0.0.1", 0), partial(_Interface, directory=str(DIST)))
        for s in (self.provider, self.interface):
            s.daemon_threads = True
            threading.Thread(target=s.serve_forever, daemon=True).start()
        self.url = f"http://127.0.0.1:{self.interface.server_port}"
        self.engine = self.port = self.token = None

    def start_engine(self) -> None:
        bun = shutil.which("bun") or str(Path.home() / ".bun/bin/bun")
        proxy = f"http://127.0.0.1:{self.provider.server_port}"
        env = {"HOME": str(self.home), "PNC_HOME": str(self.home / "donnees"), "ECLIPSE_PROJECTS": str(self.projects), "PATH": str(self.bin),
               "SHELL": "/bin/bash", "LANG": "C.UTF-8", "ECLIPSE_AGENT_SCAN": "path", "HTTP_PROXY": proxy, "HTTPS_PROXY": proxy}
        log = self.home / "moteur.log"
        with log.open("w") as err:  # dans un fichier : un tube plein bloquerait le moteur
            self.engine = subprocess.Popen([bun, str(ROOT / "ts/src/server.ts"), "serve", "--watch-stdin", "--dir", str(self.home)],
                                           cwd=self.home, env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=err, text=True)
        guard = threading.Timer(START_TIMEOUT, self.engine.kill)  # un moteur muet est arrêté : readline rend alors la main
        guard.start()
        line = self.engine.stdout.readline()
        guard.cancel()
        if not line:
            raise RuntimeError(f"le moteur n'a pas démarré (en {START_TIMEOUT} s au plus) : " + log.read_text(errors="replace")[-2000:])
        info = json.loads(line)
        self.port, self.token = info["port"], info["token"]

    @property
    def requests(self) -> list[dict]:
        """Demandes reçues par le faux fournisseur."""
        return self.provider.requests

    @property
    def refused(self) -> list[str]:
        """Adresses que le moteur a voulu joindre, refusées par le mandataire."""
        return self.provider.refused

    def kill_engine(self) -> None:
        self.engine.kill()
        self.engine.wait(5)

    def close(self) -> None:
        if self.engine and self.engine.poll() is None:
            self.engine.stdin.close()  # --watch-stdin : le moteur s'arrête avec son lanceur, comme dans l'application
            try:
                self.engine.wait(5)
            except subprocess.TimeoutExpired:
                self.kill_engine()
        for s in (self.provider, self.interface):
            s.shutdown()
            s.server_close()
