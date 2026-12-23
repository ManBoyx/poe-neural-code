"""Règle « aucune version Linux sans son .exe » (packaging/release/verifier_exe.py)."""
import subprocess
import sys
from pathlib import Path

SCRIPT = Path(__file__).resolve().parent.parent / "packaging/release/verifier_exe.py"
CLI, EXE = "eclipse-cli_linux-x86_64.tar.gz", "eclipse-cli_windows-x86_64.exe"


def program(machine: int = 0x8664) -> bytes:
    head = bytearray(1_100_000)
    head[:2], head[0x3C:0x40] = b"MZ", (0x80).to_bytes(4, "little")
    head[0x80:0x86] = b"PE\0\0" + machine.to_bytes(2, "little")
    return bytes(head)


def check(folder: Path, files: dict[str, bytes], *args: str):
    for name, data in files.items():
        (folder / name).write_bytes(data)
    return subprocess.run([sys.executable, "-X", "utf8", str(SCRIPT), str(folder), *args], capture_output=True, text=True, encoding="utf-8")


def test_paire_complete_et_sommes(tmp_path):
    r = check(tmp_path, {CLI: b"x", EXE: program(), "Eclipse_amd64.deb": b"x", "Eclipse_x64-setup.exe": program(0x14C)}, "--sommes")
    assert r.returncode == 0, r.stderr
    sums = (tmp_path / "SHA256SUMS").read_text(encoding="utf-8").splitlines()
    assert len(sums) == 4 and all(len(x.split("  ")[0]) == 64 for x in sums)


def test_exe_manquant_refuse(tmp_path):
    r = check(tmp_path, {CLI: b"x"}, "--sommes")
    assert r.returncode == 1 and "terminal" in r.stderr
    assert not (tmp_path / "SHA256SUMS").exists()


def test_bureau_linux_sans_installateur_refuse(tmp_path):
    r = check(tmp_path, {CLI: b"x", EXE: program(), "Eclipse_amd64.AppImage": b"x"})
    assert r.returncode == 1 and "bureau" in r.stderr


def test_faux_exe_refuse(tmp_path):
    assert "valide" in check(tmp_path, {CLI: b"x", EXE: b"<html>erreur</html>"}).stderr
    assert "valide" in check(tmp_path, {EXE: program(0x14C)}).stderr  # terminal en 32 bits
