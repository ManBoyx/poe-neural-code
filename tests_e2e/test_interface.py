"""Parcours de l'interface Eclipse Desktop 5 : vrai moteur, faux fournisseur et faux agents (aucune IA réelle)."""
import base64
import re
import struct
import urllib.error
import urllib.request
import zlib

import pytest
from playwright.sync_api import expect

from .conftest import api, direct, tauri_stub

SLOW = 15_000  # premier lancement d'un outil ou d'un agent, sur une machine de CI chargée


def send(page, text: str, started: bool = True) -> None:
    """Envoie un message ; `started` : attend qu'il soit dans le fil (la réponse suivie ensuite est bien la sienne)."""
    before = page.locator(".msg.user").count()
    page.get_by_label("Message", exact=True).fill(text)
    page.keyboard.press("Enter")
    if started:
        expect(page.locator(".msg.user")).to_have_count(before + 1)


def answer(page):
    return page.locator(".msg.bot").last


def finished(page) -> None:
    """La réponse est terminée (son pied avec la durée est affiché) et la saisie accepte un nouveau message."""
    expect(answer(page).locator(".msg-foot")).to_be_visible(timeout=SLOW)
    expect(page.get_by_title("Envoyer (Entrée)")).to_be_visible()


# --- Discussion ------------------------------------------------------------------------------------------------------

def test_accueil(page):
    expect(page.get_by_title("Changer de modèle (Ctrl+K)")).to_contain_text("m1 · LM Studio")
    expect(page.locator(".status")).to_contain_text("Tout confirmer")
    expect(page.locator(".status")).not_to_contain_text("Moteur déconnecté")
    expect(page.get_by_text("Aucune discussion pour l'instant.")).to_be_visible()


def test_message_et_reponse_mise_en_forme(page, bench):
    send(page, "Que contient ce projet ?")
    expect(page.locator(".msg.user .bubble")).to_have_text("Que contient ce projet ?")
    expect(answer(page)).to_contain_text("Veux-tu que je crée les tests ?")
    expect(answer(page).locator("li code")).to_have_text("README.md")
    expect(answer(page).locator(".code-bar")).to_contain_text("python")
    finished(page)
    expect(answer(page).locator(".msg-foot")).to_contain_text("120 tokens")
    expect(page.locator(".top .title")).to_have_text("Que contient ce projet ?")
    expect(page.locator(".status")).to_contain_text("120 tokens aujourd'hui")
    assert "tools" not in bench.requests[-1]  # Conversation : aucun outil de fichiers proposé au modèle


def test_nouvelle_discussion_puis_reprise(page):
    send(page, "Bonjour toi")
    finished(page)
    page.keyboard.press("Control+n")
    expect(page.get_by_role("heading", name="Comment puis-je t'aider ?")).to_be_visible()
    page.locator(".session", has_text="Bonjour toi").click()
    expect(page.locator(".msg.user .bubble")).to_have_text("Bonjour toi")
    expect(answer(page)).to_contain_text("Réponse de m1 à : Bonjour toi")


def test_recherche_dans_les_discussions(page):
    for text in ("Parlons de cryptographie", "Parlons de cuisine"):
        send(page, text)
        finished(page)
        page.keyboard.press("Control+n")
        expect(page.locator(".msg")).to_have_count(0)
    expect(page.locator(".session")).to_have_count(2)
    page.get_by_label("Rechercher dans les discussions").fill("crypto")
    expect(page.locator(".session")).to_have_count(1)
    expect(page.locator(".session")).to_contain_text("cryptographie")
    page.get_by_label("Rechercher dans les discussions").fill("absent")
    expect(page.get_by_text("Aucun résultat.")).to_be_visible()


def test_echap_arrete_la_reponse(page):
    send(page, "Compte lentement")
    expect(answer(page)).to_contain_text("mot mot")
    expect(page.get_by_title("Arrêter (Échap)")).to_be_visible()
    page.keyboard.press("Escape")
    finished(page)
    expect(answer(page).locator(".msg-foot")).to_contain_text("Interrompu")


def test_maj_entree_va_a_la_ligne_et_fleche_rappelle(page):
    box = page.get_by_label("Message", exact=True)
    box.click()
    page.keyboard.type("un")
    page.keyboard.press("Shift+Enter")
    page.keyboard.type("deux")
    expect(box).to_have_value("un\ndeux")
    page.keyboard.press("Enter")
    finished(page)
    expect(box).to_have_value("")
    page.keyboard.press("ArrowUp")
    expect(box).to_have_value("un\ndeux")


def test_html_du_modele_neutralise(page):
    send(page, "Tends-moi un piège")
    finished(page)
    body = answer(page).locator(".md")
    expect(body).to_contain_text("Avant")
    expect(body).to_contain_text("Après")
    expect(body.locator("script, iframe, [onerror], [style], a[href^='javascript']")).to_have_count(0)
    expect(page).to_have_title("Eclipse")


def test_graphique_dans_le_fil_et_l_apercu(page):
    send(page, "Montre un graphique")
    finished(page)
    expect(answer(page).locator("svg").first).to_be_visible()
    expect(answer(page)).to_contain_text("Ventes")
    page.get_by_title("Aperçu : graphiques, images, tâches").click()
    expect(page.locator(".rail svg").first).to_be_visible()


def test_canevas(page, bench):
    page.get_by_title("Options du modèle : recherche web, réflexion, canevas…").click()
    page.get_by_role("menuitemcheckbox", name="Canevas").click()
    send(page, "Une affiche pour le bal")
    frame = page.locator("iframe.canvas-frame")
    expect(frame).to_have_attribute("sandbox", "")  # le document affiché n'a aucun droit
    expect(page.frame_locator("iframe.canvas-frame").get_by_role("heading")).to_have_text("Grand bal du village")
    finished(page)
    page.locator(".canvas").get_by_role("button", name="Code").click()
    page.get_by_label("Code HTML du canevas").fill("<h1>Petit bal</h1>")
    page.locator(".canvas").get_by_role("button", name="Aperçu").click()
    expect(page.frame_locator("iframe.canvas-frame").get_by_role("heading")).to_have_text("Petit bal")
    send(page, "Change la couleur de l'affiche")
    finished(page)
    assert "<h1>Petit bal</h1>" in bench.requests[-1]["messages"][0]["content"]  # le modèle repart de la version retouchée


def _png() -> bytes:
    def chunk(kind: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", 1, 1, 8, 2, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(b"\0\xff\0\0")) + chunk(b"IEND", b"")


def test_image_deposee_dans_la_saisie(page, bench):
    data = page.evaluate_handle("""b64 => { const t = new DataTransfer();
        t.items.add(new File([Uint8Array.from(atob(b64), c => c.charCodeAt(0))], 'capture.png', { type: 'image/png' })); return t; }""", base64.b64encode(_png()).decode())
    page.locator(".composer").dispatch_event("drop", {"dataTransfer": data})
    expect(page.locator(".attach")).to_have_count(1)
    send(page, "Regarde")
    expect(page.locator(".msg.user .user-imgs img")).to_have_count(1)
    expect(answer(page)).to_contain_text("J'ai reçu 1 image(s).")
    expect(page.locator(".attach")).to_have_count(0)
    assert bench.requests[-1]["messages"][-1]["content"][1]["image_url"]["url"].startswith("data:image/png;base64,")


# --- Travail dans un projet ------------------------------------------------------------------------------------------

def test_travail_sans_projet_puis_creation(page, bench):
    page.get_by_role("tab", name="Travail").click()
    expect(page.get_by_text("Choisis ou crée un projet pour travailler")).to_be_visible()
    send(page, "Écris la note", started=False)  # il manque un projet : rien ne part encore
    dialog = page.get_by_role("dialog", name="Projet")
    expect(dialog.get_by_placeholder("Nom du nouveau projet")).to_have_value("ecris-note")  # proposé d'après la demande
    dialog.get_by_placeholder("Nom du nouveau projet").fill("Mes notes")
    dialog.get_by_role("button", name="Créer ou ouvrir").click()
    # la demande part toute seule dans le nouveau projet, et l'écriture attend l'accord
    page.get_by_role("button", name="Autoriser une fois").click(timeout=SLOW)
    finished(page)
    notes = list(bench.projects.glob("*/note.md"))
    assert len(notes) == 1 and notes[0].read_text(encoding="utf-8") == "# Note\nune ligne\n"


def test_commande_autorisee(work, bench):
    send(work, "Lance la commande")
    ask = work.get_by_role("alertdialog")
    expect(ask).to_contain_text("Autoriser cette commande ?", timeout=SLOW)
    expect(ask).to_contain_text("echo salut > sortie.txt")
    assert not (bench.projects / "demo" / "sortie.txt").exists()  # rien avant l'accord
    ask.get_by_role("button", name="Autoriser une fois").click()
    expect(answer(work)).to_contain_text("sortie.txt", timeout=SLOW)
    finished(work)
    assert (bench.projects / "demo" / "sortie.txt").read_text() == "salut\n"
    expect(answer(work).locator("summary", has_text="1 étape")).to_be_visible()


def test_commande_refusee(work, bench):
    send(work, "Lance la commande")
    work.get_by_role("alertdialog").get_by_role("button", name="Refuser").click(timeout=SLOW)
    expect(answer(work)).to_contain_text("commande refusée par l'utilisateur")
    expect(work.get_by_role("alertdialog")).to_have_count(0)
    assert not (bench.projects / "demo" / "sortie.txt").exists()


def test_echap_refuse_une_modification(work, bench):
    send(work, "Écris la note")
    ask = work.get_by_role("alertdialog")
    expect(ask).to_contain_text("Autoriser cette modification ?", timeout=SLOW)
    expect(ask.locator(".diff .add").first).to_contain_text("+# Note")
    work.keyboard.press("Escape")
    expect(answer(work)).to_contain_text("modification refusée par l'utilisateur")
    assert not (bench.projects / "demo" / "note.md").exists()


def test_echap_des_l_apparition_de_la_demande(work, bench):
    """Échap à l'instant même où la demande entre dans la page : seule la demande est refusée, le tour va à son terme."""
    interrupts: list[str] = []
    work.on("request", lambda r: interrupts.append(r.url) if r.url.endswith("/api/interrupt") else None)
    work.evaluate("""() => new MutationObserver((_, o) => {
        if (!document.querySelector('[role=alertdialog]')) return;
        o.disconnect();
        document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    }).observe(document.body, { childList: true, subtree: true })""")
    send(work, "Écris la note lentement")  # l'interface a le temps de savoir qu'une réponse est en cours
    expect(answer(work)).to_contain_text("modification refusée par l'utilisateur", timeout=SLOW)
    finished(work)
    assert interrupts == []
    assert not (bench.projects / "demo" / "note.md").exists()


def test_autorisation_pour_la_session(work, bench):
    send(work, "Écris la note")
    work.get_by_role("button", name="Toujours pour cette session").click(timeout=SLOW)
    finished(work)
    (bench.projects / "demo" / "note.md").unlink()
    send(work, "Écris la note encore")
    finished(work)  # sans nouvelle question
    assert (bench.projects / "demo" / "note.md").is_file()


def test_lecture_seule_refuse_sans_demander(work, bench):
    work.get_by_role("button", name="Réglages").click()
    work.get_by_role("button", name="Sécurité").click()
    work.get_by_role("button", name="Lecture seule").click()
    expect(work.locator(".status")).to_contain_text("lecture")
    work.get_by_role("button", name="Fermer").first.click()
    send(work, "Écris la note")
    expect(answer(work)).to_contain_text("modification refusée", timeout=SLOW)
    assert not (bench.projects / "demo" / "note.md").exists()


def test_bypass_refuse_sans_mot_de_passe(work):
    work.get_by_role("button", name="Réglages").click()
    work.get_by_role("button", name="Sécurité").click()
    work.get_by_role("button", name=re.compile("^Bypass total")).click()
    expect(work.locator(".toast.error")).to_contain_text("Bypass")  # aucun moyen de vérifier le mot de passe ici : refus
    expect(work.locator(".status")).to_contain_text("Tout confirmer")


def test_cg_un_agent_ecrit_l_autre_relit(work, bench):
    expect(work.get_by_role("radio", name="/cg")).to_be_visible()
    work.get_by_role("radio", name="/cg").click()
    strip = work.get_by_label("Agents", exact=True)
    expect(strip.locator(".agent", has_text="Claude Code")).to_contain_text("Prêt", timeout=SLOW)
    expect(strip.locator(".agent", has_text="Codex")).to_contain_text("coordinateur")
    send(work, "Fais le travail")
    expect(answer(work)).to_contain_text("Relu et approuvé par Codex", timeout=30_000)
    expect(answer(work)).to_contain_text("Fichier travail.txt créé.")
    assert (bench.projects / "demo" / "travail.txt").is_file()
    work.get_by_title("Voir ce que fait Codex").click()
    expect(work.locator(".sheet")).to_contain_text("VERDICT: APPROUVÉ")
    expect(work.locator(".session .tag")).to_have_text("/cg")


# --- Modèles, réglages, consommation ---------------------------------------------------------------------------------

def test_choix_du_modele_au_clavier(page):
    page.keyboard.press("Control+k")
    dialog = page.get_by_role("dialog", name="Choisir un modèle")
    expect(dialog.get_by_role("button", name=re.compile("Claude Code"))).to_be_visible(timeout=SLOW)
    page.keyboard.type("coder")  # le curseur est déjà dans la recherche
    dialog.get_by_role("button", name=re.compile("m2-coder")).click()
    expect(dialog).to_have_count(0)
    expect(page.get_by_title("Changer de modèle (Ctrl+K)")).to_contain_text("m2-coder")
    send(page, "Bonjour")
    expect(answer(page)).to_contain_text("Réponse de m2-coder")


def test_theme_clair_garde_au_rechargement(page):
    page.get_by_role("button", name="Réglages").click()
    page.get_by_role("button", name="Clair").click()
    expect(page.locator("html")).to_have_attribute("data-theme", "light")
    page.reload()
    expect(page.get_by_role("heading", name="Comment puis-je t'aider ?")).to_be_visible()
    expect(page.locator("html")).to_have_attribute("data-theme", "light")


def test_consommation(page):
    send(page, "Bonjour")
    finished(page)
    page.get_by_role("button", name="Consommation").click()
    dialog = page.get_by_role("dialog", name="Consommation")
    expect(dialog.locator(".tile", has_text="aujourd'hui")).to_contain_text("120")
    expect(dialog.get_by_role("row", name=re.compile("^m1 1 120"))).to_be_visible()
    page.keyboard.press("Escape")
    expect(dialog).to_have_count(0)


def test_cle_sans_trousseau_jamais_enregistree(page, bench):
    page.get_by_role("button", name="Réglages").click()
    page.get_by_role("button", name="Clés d'API").click()
    page.get_by_label("Clé d'API", exact=True).fill("cle-inventee-pour-le-test")
    page.get_by_role("button", name="Vérifier et enregistrer").click()
    expect(page.locator(".toast.error")).to_contain_text("jamais écrite en clair", timeout=SLOW)
    for f in (p for p in bench.home.rglob("*") if p.is_file()):
        assert b"cle-inventee-pour-le-test" not in f.read_bytes(), f


# --- Moteur : panne, lenteur, absence --------------------------------------------------------------------------------

def test_moteur_arrete_signale(page, bench):
    bench.kill_engine()
    expect(page.locator(".status")).to_contain_text("Moteur déconnecté", timeout=10_000)


def test_application_moteur_lent(browser, bench):
    pg = browser.new_page()
    pg.add_init_script(tauri_stub(
        "(cmd) => cmd === 'engine_info' ? new Promise(r => setTimeout(() => r({port: %d, token: '%s'}), 3000))"
        " : Promise.reject('non simulé')" % (bench.port, bench.token)))
    pg.goto(bench.url + "/")
    expect(pg.get_by_text("Démarrage…")).to_be_visible()
    expect(pg.get_by_role("heading", name="Comment puis-je t'aider ?")).to_be_visible(timeout=10_000)
    expect(pg.get_by_text("Erreur de chargement")).to_have_count(0)


def test_application_moteur_absent_puis_relance(browser, bench):
    pg = browser.new_page()
    pg.add_init_script(tauri_stub(
        "(cmd) => cmd === 'engine_restart' ? (sessionStorage.setItem('relance', '1'), Promise.resolve({port: %d, token: '%s'}))"
        " : cmd === 'engine_info' && sessionStorage.getItem('relance') ? Promise.resolve({port: %d, token: '%s'})"
        " : Promise.reject(new Error('moteur Eclipse introuvable'))" % (bench.port, bench.token, bench.port, bench.token)))
    pg.goto(bench.url + "/")
    expect(pg.get_by_text("Le moteur ne répond pas")).to_be_visible()
    expect(pg.get_by_text("moteur Eclipse introuvable")).to_be_visible()
    pg.get_by_role("button", name="Relancer le moteur").click()
    expect(pg.get_by_role("heading", name="Comment puis-je t'aider ?")).to_be_visible(timeout=10_000)


def test_jeton_retire_de_l_adresse_et_exige(browser, page, bench):
    assert bench.token not in page.url
    pg = browser.new_page()
    pg.goto(bench.url + "/")
    expect(pg.get_by_text("Jeton absent")).to_be_visible()
    for headers in ({}, {"Authorization": "Bearer faux"}):  # le moteur refuse lui-même, sans compter sur l'interface
        with pytest.raises(urllib.error.HTTPError) as refus:
            direct.open(urllib.request.Request(f"http://127.0.0.1:{bench.port}/api/state", headers=headers), timeout=10)
        assert refus.value.code == 401
    assert api(bench, "/api/state")["busy"] is False


def test_le_moteur_ne_joint_que_le_faux_fournisseur(page, bench):
    send(page, "Bonjour")
    finished(page)
    assert len(bench.requests) == 1
    for _ in range(100):  # le moteur sonde ses fournisseurs en arrière-plan, après la recherche des agents
        if any(":11434/" in address for address in bench.refused):
            return  # Ollama est bien demandé, et arrêté par le mandataire
        page.wait_for_timeout(100)
    pytest.fail(f"Ollama n'est pas passé par le mandataire ; refus : {bench.refused}")
