"""Serveur d'Eclipse Desktop : sécurité (jeton, hôte, CORS), conversation, autorisations, fil, consommation."""
import json
import time
from pathlib import Path

import pytest
from starlette.testclient import TestClient

from poe_neural_code.config import Config, save_config
from poe_neural_code.provider.base import TextDelta, ToolCall
from poe_neural_code.web.server import Hub, build_app
from tests.conftest import FakeProvider

TOKEN = "jeton-de-test"
AUTH = {"Authorization": f"Bearer {TOKEN}"}


def wait(cond, timeout=10.0):
    end = time.time() + timeout
    while time.time() < end:
        if cond():
            return True
        time.sleep(0.05)
    return False


@pytest.fixture
def setup(tmp_path):
    save_config(Config(model="m1"))
    (tmp_path / "proj").mkdir()
    turns: list = []
    hub = Hub(provider_factory=lambda: FakeProvider(turns))
    app = build_app(TOKEN, [0], hub)
    with TestClient(app) as client:
        yield client, hub, turns, tmp_path / "proj"


def test_token_is_required_everywhere(setup):
    c, *_ = setup
    assert c.get("/api/info").status_code == 401
    assert c.get("/api/info", headers={"Authorization": "Bearer faux"}).status_code == 401
    assert c.get("/api/events?token=faux").status_code == 401
    assert c.get("/api/info", headers=AUTH).status_code == 200


def test_host_header_and_cors():
    app = build_app(TOKEN, [4567], Hub())
    with TestClient(app, base_url="http://127.0.0.1:4567") as c:
        assert c.get("/api/info", headers=AUTH).status_code == 200
        assert c.get("/api/info", headers={**AUTH, "Host": "evil.example:4567"}).status_code == 421  # DNS rebinding
        r = c.options("/api/info", headers={"Origin": "tauri://localhost", "Access-Control-Request-Method": "GET"})
        assert r.status_code == 204 and r.headers["access-control-allow-origin"] == "tauri://localhost"
        assert c.options("/api/info", headers={"Origin": "https://site-quelconque.example"}).status_code == 403
        r = c.get("/api/info", headers={**AUTH, "Origin": "https://site-quelconque.example"})
        assert "access-control-allow-origin" not in r.headers


def test_conversation_turn_with_permission_and_transcript(setup):
    c, hub, turns, proj = setup
    events: list = []
    turns += [[ToolCall("t1", "write_file", json.dumps({"path": "note.txt", "content": "bonjour"}))], [TextDelta("Fichier créé.")]]
    r = c.post("/api/open", headers=AUTH, json={"workspace": str(proj)})
    assert r.status_code == 200 and r.json()["open"] and r.json()["model"] == "m1"
    import asyncio
    q: asyncio.Queue = asyncio.Queue()
    hub.subs.add(q)

    assert c.post("/api/prompt", headers=AUTH, json={"text": "écris une note"}).json()["ok"]
    assert wait(lambda: hub.pending)  # demande d'autorisation affichée en carte
    pid, (_, payload) = next(iter(hub.pending.items()))
    assert payload["request"]["tool"] == "write_file" and "bonjour" in payload["request"]["detail"]
    assert c.get("/api/state", headers=AUTH).json()["pending_permissions"][0]["id"] == pid  # renvoyée après rechargement
    assert c.post("/api/permission", headers=AUTH, json={"id": pid, "decision": "once"}).json()["ok"]
    assert wait(lambda: not hub.busy)
    while not q.empty():
        events.append(q.get_nowait())
    kinds = [e["type"] for e in events]
    assert "tool_start" in kinds and "tool_end" in kinds and "idle" in kinds
    assert (proj / "note.txt").read_text() == "bonjour"

    items = c.get("/api/transcript", headers=AUTH).json()["items"]
    assert items[0] == {"kind": "user", "text": "écris une note"}
    tool = next(i for i in items if i["kind"] == "tool")
    assert tool["name"] == "write_file" and tool["args"]["path"] == "note.txt"
    assert "<tool_output" not in (tool["output"] or "")
    assert items[-1]["kind"] == "assistant" and "Fichier créé" in items[-1]["text"]

    u = c.get("/api/usage", headers=AUTH).json()
    assert u["totals"]["requests"] == 2 and u["session_tokens"]["in"] > 0 and not u["subscription"]

    info = c.get("/api/info", headers=AUTH).json()
    assert info["current"] == hub.sv.session.id and info["sessions"][0]["title"] == "écris une note"


def test_denied_permission_writes_nothing_and_interrupt(setup):
    c, hub, turns, proj = setup
    turns += [[ToolCall("t1", "write_file", json.dumps({"path": "x.txt", "content": "non"}))], [TextDelta("d'accord")]]
    c.post("/api/open", headers=AUTH, json={"workspace": str(proj)})
    c.post("/api/prompt", headers=AUTH, json={"text": "écris"})
    assert wait(lambda: hub.pending)
    pid = next(iter(hub.pending))
    assert c.post("/api/permission", headers=AUTH, json={"id": pid, "decision": "n'importe quoi"}).status_code == 400
    c.post("/api/permission", headers=AUTH, json={"id": pid, "decision": "deny"})
    assert wait(lambda: not hub.busy)
    assert not (proj / "x.txt").exists()
    assert c.post("/api/prompt", headers=AUTH, json={"text": "  "}).status_code == 400


def test_model_effort_agent_and_errors(setup):
    c, hub, turns, proj = setup
    assert c.post("/api/prompt", headers=AUTH, json={"text": "x"}).status_code == 409  # rien d'ouvert
    c.post("/api/open", headers=AUTH, json={"workspace": str(proj)})
    assert wait(lambda: hub.sv.models)
    assert c.post("/api/model", headers=AUTH, json={"model": "inconnu"}).status_code == 400
    assert c.post("/api/model", headers=AUTH, json={"model": "m1"}).json()["model"] == "m1"
    assert c.post("/api/agent", headers=AUTH, json={"name": "plan"}).json()["session"]["agent"] == "plan"
    assert c.post("/api/effort", headers=AUTH, json={"value": "high"}).status_code == 400  # m1 n'a pas d'effort
    r = c.post("/api/open", headers=AUTH, json={"workspace": str(proj / "absent")})
    assert r.status_code == 400 and "introuvable" in r.json()["error"]
    conns = c.get("/api/connections", headers=AUTH).json()
    assert any(a["id"] == "api:openai" for a in conns["apis"]) and "trousseau" in conns["storage"]
    r = c.post("/api/connect", headers=AUTH, json={"target": "api:openai"})
    assert r.json() == {"ok": False, "need_key": True, "storage": conns["storage"]}


def test_events_stream_requires_token_and_streams(setup):
    c, hub, *_ = setup
    with c.stream("GET", f"/api/events?token={TOKEN}") as r:
        assert r.status_code == 200 and r.headers["content-type"].startswith("text/event-stream")
        first = next(r.iter_lines())
        assert first == "event: hello"


def test_new_discussion_creates_its_own_folder(setup, tmp_path):
    c, hub, turns, proj = setup
    root = tmp_path / "discussions"
    assert c.post("/api/settings", headers=AUTH, json={"discussions_dir": "relatif/x"}).status_code == 400
    assert c.post("/api/settings", headers=AUTH, json={"discussions_dir": str(root)}).json()["discussions_dir"] == str(root)
    s1 = c.post("/api/new_discussion", headers=AUTH).json()
    s2 = c.post("/api/new_discussion", headers=AUTH).json()
    w1, w2 = Path(s1["session"]["workspace"]), Path(s2["session"]["workspace"])
    assert w1.parent == root and w2.parent == root and w1 != w2 and w1.is_dir() and w2.is_dir()
    assert w1.name.startswith("discussion-") and s1["session"]["id"] != s2["session"]["id"]
    assert c.get("/api/info", headers=AUTH).json()["discussions_dir"] == str(root)


def test_every_provider_gets_the_token_saving_guide():
    from poe_neural_code.agent import SYSTEM
    from poe_neural_code.claude_runner import SYSTEM_APPEND
    from poe_neural_code.memory.guide import delegated_guide
    assert "memory_note" in SYSTEM and "start/end" in SYSTEM and "working folder" in SYSTEM
    assert "mcp__eclipse__memory_search" in SYSTEM_APPEND and "mcp__eclipse__mcp__" not in SYSTEM_APPEND
    assert "mcp__eclipse__read_file with start/end" in SYSTEM_APPEND
    assert "memory_note" not in delegated_guide(False) and "eclipse_memory_note" in delegated_guide(True)


def test_files_preview_stays_inside_workspace(setup, tmp_path):
    c, hub, turns, proj = setup
    (proj / "src").mkdir()
    (proj / "src" / "a.py").write_text("print('é')\n", encoding="utf-8", newline="\n")
    (proj / "node_modules").mkdir()
    (proj / "node_modules" / "lourd.js").write_text("x")
    (tmp_path / "secret.txt").write_text("hors projet")
    c.post("/api/open", headers=AUTH, json={"workspace": str(proj)})
    (proj / "nouveau.md").write_text("créé pendant la conversation")
    files = {f["path"]: f for f in c.get("/api/files", headers=AUTH).json()["files"]}
    assert set(files) == {"src/a.py", "nouveau.md"}  # node_modules ignoré
    assert files["nouveau.md"]["recent"] and not files["src/a.py"]["recent"]
    assert c.get("/api/file", headers=AUTH, params={"path": "src/a.py"}).json()["text"] == "print('é')\n"
    assert c.get("/api/file", headers=AUTH, params={"path": "../secret.txt"}).status_code == 404
    assert c.get("/api/file", headers=AUTH, params={"path": str(tmp_path / "secret.txt")}).status_code == 404


def test_upload_and_attachments_are_confined(setup, tmp_path):
    import base64
    c, hub, turns, proj = setup
    c.post("/api/open", headers=AUTH, json={"workspace": str(proj)})
    png = base64.b64encode(b"\x89PNG\r\n\x1a\n" + b"0" * 50).decode()
    up = c.post("/api/upload", headers=AUTH, json={"name": "../../capture.png", "data": png}).json()
    assert up["kind"] == "image" and Path(up["path"]).name.endswith("capture.png") and "attachments" in up["path"]
    txt = c.post("/api/upload", headers=AUTH, json={"name": "notes.md", "data": base64.b64encode("# Titre".encode()).decode()}).json()
    assert txt == {"kind": "text", "name": "notes.md", "text": "# Titre", "size": 7}
    assert c.post("/api/upload", headers=AUTH, json={"name": "x.bin", "data": base64.b64encode(b"\x00\x01" * 10).decode()}).status_code == 400
    (tmp_path / "ailleurs.png").write_bytes(b"x")
    r = c.post("/api/prompt", headers=AUTH, json={"text": "regarde", "attachments": [str(tmp_path / "ailleurs.png")]})
    assert r.status_code == 400 and "pièce jointe" in r.json()["error"]


def test_memory_panel_and_forget(setup):
    c, hub, turns, proj = setup
    c.post("/api/open", headers=AUTH, json={"workspace": str(proj)})
    sv = hub.sv
    iid, _ = sv.memory.add_item(sv.session.district_id, "decision", "Utiliser SQLite pour le stockage", key="stockage")
    other = sv.memory.ensure_district("autre", "/autre")
    jid, _ = sv.memory.add_item(other, "fact", "ne doit pas apparaître")
    m = c.get("/api/memory", headers=AUTH).json()
    assert [i["content"] for i in m["items"]] == ["Utiliser SQLite pour le stockage"] and m["stats"]["items"] == 1
    assert any("SQLite" in h["text"] for h in c.get("/api/memory", headers=AUTH, params={"q": "sqlite"}).json()["hits"])
    assert c.delete(f"/api/memory/{jid}", headers=AUTH).status_code == 404  # note d'un autre dossier : refusé
    assert c.delete(f"/api/memory/{iid}", headers=AUTH).json()["ok"]
    assert c.get("/api/memory", headers=AUTH).json()["items"] == []


def test_auto_edits_toggle_and_context_in_state(setup):
    c, hub, turns, proj = setup
    s = c.post("/api/open", headers=AUTH, json={"workspace": str(proj)}).json()
    assert s["auto_edits"] is False and s["context"]["window"] > 0
    assert c.post("/api/auto_edits", headers=AUTH, json={"on": True}).json()["auto_edits"] is True
    assert hub.sv.ctx.permissions.mode == "edits"
    assert c.post("/api/retry", headers=AUTH).status_code == 400  # rien à relancer


def test_client_errors_are_logged_redacted_and_rate_limited(setup):
    from poe_neural_code.logs import logs_dir
    c, *_ = setup
    assert c.post("/api/log", headers=AUTH, json={"level": "error", "message": "plantage avec sk-abcdefghijklmnop"}).json()["ok"]
    text = (logs_dir() / "ui.log").read_text()
    assert "plantage" in text and "sk-abcdefghijklmnop" not in text
    for _ in range(70):
        r = c.post("/api/log", headers=AUTH, json={"message": "x"}).json()
    assert r.get("dropped") is True
    logs = c.get("/api/logs", headers=AUTH).json()
    assert logs["dir"].endswith("logs") and any(f["name"] == "ui.log" for f in logs["files"])


def _turn(c, hub, text):
    c.post("/api/prompt", headers=AUTH, json={"text": text})
    assert wait(lambda: not hub.busy)


def test_changes_and_revert_all_in_a_plain_folder(setup):
    c, hub, turns, proj = setup
    (proj / "avant.txt").write_text("v1\n")
    c.post("/api/open", headers=AUTH, json={"workspace": str(proj)})
    assert hub.sv.session.baseline_tree and hub.sv.snap.shadow  # pas de Git : dépôt fantôme
    (proj / "avant.txt").write_text("v2\n")
    (proj / "cree.txt").write_text("nouveau\n")
    ch = c.get("/api/changes", headers=AUTH).json()
    assert {(f["status"], f["path"]) for f in ch["files"]} == {("M", "avant.txt"), ("A", "cree.txt")} and "+v2" in ch["diff"]
    r = c.post("/api/changes/revert", headers=AUTH).json()
    assert r["ok"] and set(r["touched"]) >= {"avant.txt", "cree.txt"}
    assert (proj / "avant.txt").read_text() == "v1\n" and not (proj / "cree.txt").exists()
    assert c.get("/api/changes", headers=AUTH).json()["files"] == []


def test_export_markdown_with_tool_summaries(setup, tmp_path):
    c, hub, turns, proj = setup
    turns += [[ToolCall("t1", "list_dir", json.dumps({"path": "."}))], [TextDelta("Voilà le **résultat**.")]]
    c.post("/api/open", headers=AUTH, json={"workspace": str(proj)})
    _turn(c, hub, "liste les fichiers")
    md = c.get("/api/export", headers=AUTH).json()
    assert md["filename"] == "liste les fichiers.md"
    assert "## Vous\n\nliste les fichiers" in md["markdown"] and "> Outil `list_dir` — . (fait)" in md["markdown"]
    assert "Voilà le **résultat**." in md["markdown"]
    out = tmp_path / "export.md"
    assert c.post("/api/export", headers=AUTH, json={"path": str(out)}).json()["ok"] and out.read_text().startswith("# liste les fichiers")
    assert c.post("/api/export", headers=AUTH, json={"path": "relatif.md"}).status_code == 400
    assert c.post("/api/export", headers=AUTH, json={"path": str(tmp_path / "x.sh")}).status_code == 400


def test_search_in_conversation_content(setup):
    c, hub, turns, proj = setup
    turns += [[TextDelta("La base choisie est PostgreSQL.")]]
    c.post("/api/open", headers=AUTH, json={"workspace": str(proj)})
    _turn(c, hub, "quelle base de données ?")
    res = c.get("/api/search", headers=AUTH, params={"q": "postgresql"}).json()["results"]
    assert len(res) == 1 and res[0]["id"] == hub.sv.session.id and "PostgreSQL" in res[0]["snippet"]
    assert c.get("/api/search", headers=AUTH, params={"q": "x"}).json()["results"] == []


def test_prompt_commands_edit_compact_and_fork(setup):
    c, hub, turns, proj = setup
    turns += [[TextDelta("relecture faite")], [TextDelta("deuxième")]]
    c.post("/api/open", headers=AUTH, json={"workspace": str(proj)})
    names = {x["name"] for x in c.get("/api/commands", headers=AUTH).json()["commands"]}
    assert {"review", "fix", "explain", "tests", "commit", "plan"} <= names
    assert c.post("/api/command", headers=AUTH, json={"name": "inconnue"}).status_code == 400
    r = c.post("/api/command", headers=AUTH, json={"name": "review", "args": "src/"}).json()
    assert r["shown"] == "/review src/"
    assert wait(lambda: not hub.busy)
    assert "src/" in hub.sv.provider.calls[-1]["messages"][-1]["content"]  # modèle de prompt développé avec l'argument
    e = c.post("/api/edit", headers=AUTH).json()
    assert e["ok"] and "src/" in e["text"] and e["items"] == []
    assert "Rien à compacter" in c.post("/api/compact", headers=AUTH).json()["message"]
    _turn(c, hub, "un")
    old = hub.sv.session.id
    st = c.post("/api/fork", headers=AUTH).json()
    assert st["session"]["id"] != old and st["session"]["title"].endswith("(fork)")


def test_tokens_saved_partial_reads_and_context_trim(setup):
    c, hub, turns, proj = setup
    (proj / "long.py").write_text("\n".join(f"ligne_{i} = {i} * 1000" for i in range(400)), encoding="utf-8")
    turns += [[ToolCall("r1", "read_file", json.dumps({"path": "long.py", "start": 1, "end": 10}))], [TextDelta("lu")],
              [ToolCall("r2", "read_file", json.dumps({"path": "long.py"}))], [TextDelta("fini")], [TextDelta("encore")]]
    c.post("/api/open", headers=AUTH, json={"workspace": str(proj)})
    _turn(c, hub, "lis le début")
    s = c.get("/api/usage", headers=AUTH).json()["savings"]
    assert s["partial_reads"] > 2000 and "Estimation" in s["method"]
    # contexte allégé : on force une petite fenêtre, les anciens résultats d'outils sont retirés et comptés
    hub.sv.config.context_window_override = 2600
    _turn(c, hub, "lis tout")
    _turn(c, hub, "et maintenant ?")
    s2 = c.get("/api/usage", headers=AUTH).json()["savings"]
    assert s2["context_trim"] > 0
    assert hub.sv.session.savings["context_trim"] == s2["context_trim"]  # persisté avec la session


def test_memory_edit_and_pin_always_injected(setup):
    from poe_neural_code.memory.context import build_context
    c, hub, turns, proj = setup
    c.post("/api/open", headers=AUTH, json={"workspace": str(proj)})
    sv = hub.sv
    d = sv.session.district_id
    iid, _ = sv.memory.add_item(d, "fact", "Le port du serveur est 8080", key="port")
    for i in range(60):  # beaucoup de notes : le budget de contexte est dépassé
        sv.memory.add_item(d, "fact", f"Détail numéro {i} " + "bla " * 30)
    r = c.post(f"/api/memory/{iid}/edit", headers=AUTH, json={"content": "Le port du serveur est 9090"}).json()
    new = r["id"]
    assert new != iid and sv.memory.one("SELECT status FROM items WHERE id=?", (iid,))["status"] == "superseded"
    assert c.post(f"/api/memory/{new}/edit", headers=AUTH, json={"content": "  "}).status_code == 400
    pack = build_context(sv.memory, d, None, token_budget=300)
    assert "9090" not in pack.text  # budget dépassé : la note n'y figure pas forcément
    assert c.post(f"/api/memory/{new}/edit", headers=AUTH, json={"pinned": True}).json()["ok"]
    pack = build_context(sv.memory, d, None, token_budget=300)
    assert "Notes épinglées" in pack.text and "9090" in pack.text  # épinglée : toujours fournie, même hors budget
    items = c.get("/api/memory", headers=AUTH).json()["items"]
    assert items[0]["pinned"] and "9090" in items[0]["content"]
    r2 = c.post(f"/api/memory/{new}/edit", headers=AUTH, json={"content": "Le port du serveur est 7070"}).json()
    assert sv.memory.one("SELECT pinned FROM items WHERE id=?", (r2["id"],))["pinned"] == 1  # l'épinglage suit la nouvelle version


def test_browser_mode_sends_strict_csp(setup):
    c, *_ = setup
    r = c.get("/")
    csp = r.headers.get("content-security-policy", "")
    assert "script-src 'self'" in csp and "'unsafe-inline'" not in csp and "frame-ancestors 'none'" in csp
    assert r.headers["x-frame-options"] == "DENY" and r.headers["referrer-policy"] == "no-referrer"
    assert "content-security-policy" not in c.get("/api/info", headers=AUTH).headers  # API JSON : sans objet
