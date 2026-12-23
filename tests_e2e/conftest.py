"""Tests de bout en bout de l'interface Eclipse Desktop 5 (navigateur sans fenêtre, vrai moteur, fausse IA).

Lancement : packaging/test-ui.sh (construit l'interface, installe Playwright si besoin, lance ces tests).
"""
import json
import tempfile
import urllib.request
from pathlib import Path

import pytest

from .server import DIST, Bench


@pytest.fixture
def bench():
    if not (DIST / "index.html").is_file():
        pytest.skip("interface non construite : lancer packaging/test-ui.sh")
    # /var/tmp et pas /tmp : la sandbox des commandes remplace /tmp par un dossier vide
    with tempfile.TemporaryDirectory(prefix="eclipse-e2e-", dir="/var/tmp", ignore_cleanup_errors=True) as d:
        b = Bench(Path(d))
        try:
            b.start_engine()
            yield b
        finally:
            b.close()


# sans mandataire, même si la machine en impose un (http_proxy) : le jeton du banc ne sort pas
direct = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def api(bench, path: str, body: dict | None = None):
    """Appel direct au moteur, pour préparer un essai."""
    req = urllib.request.Request(f"http://127.0.0.1:{bench.port}{path}", method="GET" if body is None else "POST",
                                 data=None if body is None else json.dumps(body).encode(), headers={"Authorization": f"Bearer {bench.token}"})
    with direct.open(req, timeout=10) as r:
        return json.load(r)


@pytest.fixture
def browser():
    from playwright.sync_api import sync_playwright
    with sync_playwright() as p:
        # rien n'est joignable hors de cette machine : seul 127.0.0.1 (les serveurs du banc) évite ce mandataire sans issue
        b = p.chromium.launch(headless=True, proxy={"server": "http://127.0.0.1:9", "bypass": "127.0.0.1"})
        yield b
        b.close()


@pytest.fixture
def page(browser, bench):
    """Interface ouverte dans un navigateur, modèle « m1 » choisi ; les erreurs JavaScript font échouer le test."""
    api(bench, "/api/choose", {"kind": "api", "provider": "lmstudio", "model": "m1"})
    pg = browser.new_page(viewport={"width": 1400, "height": 900}, color_scheme="dark")
    errors: list[str] = []
    pg.on("pageerror", lambda e: errors.append(str(e)))
    pg.on("console", lambda m: errors.append(m.text) if "Content Security Policy" in m.text else None)
    pg.goto(f"{bench.url}/#token={bench.token}&port={bench.port}")
    pg.get_by_role("heading", name="Comment puis-je t'aider ?").wait_for(timeout=10_000)
    yield pg
    assert not errors, f"erreurs JavaScript : {errors}"


@pytest.fixture
def work(page, bench):
    """Espace Travail, dans le projet « demo »."""
    (bench.projects / "demo").mkdir()
    (bench.projects / "demo" / "README.md").write_text("# Démo\n", encoding="utf-8")
    api(bench, "/api/project", {"name": "demo"})
    page.get_by_role("tab", name="Travail").click()
    page.get_by_text("Projet : demo").wait_for(timeout=10_000)
    return page


def tauri_stub(script: str) -> str:
    """Simule l'application desktop : window.__TAURI_INTERNALS__.invoke(cmd, args) -> script(cmd, args)."""
    return ("window.__TAURI_INTERNALS__ = { invoke: (cmd, args) => (" + script + ")(cmd, args), "
            "transformCallback: () => 0, metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } } };")
