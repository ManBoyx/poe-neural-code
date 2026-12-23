"""Démarre le moteur du bureau comme le fait l'application, lit son état avec le jeton, vérifie qu'un mauvais jeton est
refusé, puis ferme son entrée : il doit s'arrêter seul. Usage : smoke.py CHEMIN/eclipse-engine[.exe]"""
import json, os, shutil, subprocess, sys, tempfile, threading, urllib.error, urllib.request

sys.stdout.reconfigure(encoding="utf-8")
binary = os.path.abspath(sys.argv[1])
tmp = tempfile.mkdtemp(prefix="eclipse-moteur-")
proc = None
try:
    env = {**os.environ, "HOME": tmp, "PNC_HOME": os.path.join(tmp, "donnees"), "ECLIPSE_PROJECTS": os.path.join(tmp, "Projets"), "ECLIPSE_AGENT_SCAN": "path"}
    proc = subprocess.Popen([binary, "serve", "--watch-stdin"], cwd=tmp, env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE)
    guard = threading.Timer(60, proc.kill)  # un moteur muet est arrêté : readline rend alors la main
    guard.start()
    line = proc.stdout.readline()
    guard.cancel()
    assert line, "le moteur s'est arrêté au démarrage"
    info = json.loads(line)

    def state(token):
        req = urllib.request.Request(f"http://127.0.0.1:{info['port']}/api/state", headers={"Authorization": f"Bearer {token}"})
        return json.load(urllib.request.urlopen(req, timeout=20))
    got = state(info["token"])
    assert "providers" in got and "perm" in got, f"état inattendu : {list(got)}"
    try:
        state("faux")
        sys.exit("échec : un mauvais jeton est accepté")
    except urllib.error.HTTPError as e:
        assert e.code == 401, e.code
    proc.stdin.close()
    proc.wait(15)
    print("moteur du bureau : démarrage, jeton et arrêt vérifiés")
finally:
    if proc and proc.poll() is None:
        proc.kill()
    shutil.rmtree(tmp, ignore_errors=True)
