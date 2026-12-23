#!/usr/bin/env python3
"""Règle du projet : aucune version Linux sans son .exe. Vérifie un dossier de fichiers à publier.

    verifier_exe.py DOSSIER [--sommes]     (--sommes : écrit aussi SHA256SUMS)

Chaque partie d'Eclipse présente pour Linux doit avoir son .exe Windows, et ce doit être un vrai programme Windows 64 bits.
Le terminal est obligatoire. Échoue (code 1) avec la liste de ce qui manque.
"""
from __future__ import annotations

import argparse
import hashlib
import re
import sys
from pathlib import Path

PARTS = {
    "terminal": (r"^eclipse-cli_linux-x86_64\.tar\.gz$", r"^eclipse-cli_windows-x86_64\.exe$"),
    "application de bureau": (r"\.(AppImage|deb|rpm)$", r"^Eclipse_.*x64-setup\.exe$"),
}


def is_windows_program(path: Path) -> bool:
    """En-tête PE d'un programme 64 bits, et une taille plausible. L'installateur NSIS, lui, est toujours un programme 32 bits."""
    with path.open("rb") as f:
        head = f.read(4096)
    if head[:2] != b"MZ" or path.stat().st_size < 1_000_000:
        return False
    at = int.from_bytes(head[0x3C:0x40], "little")
    machine = int.from_bytes(head[at + 4:at + 6], "little")
    return head[at:at + 4] == b"PE\0\0" and machine == (0x14C if path.name.endswith("-setup.exe") else 0x8664)


def problems(folder: Path) -> list[str]:
    names = sorted(p.name for p in folder.iterdir() if p.is_file())
    out = []
    for part, (linux, windows) in PARTS.items():
        lin = [n for n in names if re.search(linux, n)]
        win = [n for n in names if re.search(windows, n)]
        if part == "terminal" and not lin:
            out.append("terminal : fichier Linux absent")
        if lin and not win:
            out.append(f"{part} : {', '.join(lin)} sans .exe Windows")
        out += [f"{part} : {n} n'est pas un programme Windows valide" for n in win if not is_windows_program(folder / n)]
    return out


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("dossier", type=Path)
    ap.add_argument("--sommes", action="store_true")
    args = ap.parse_args()
    if errs := problems(args.dossier):
        sys.exit("refusé, une version Linux doit toujours avoir son .exe :\n  " + "\n  ".join(errs))
    if args.sommes:
        files = sorted(p for p in args.dossier.iterdir() if p.is_file() and p.name != "SHA256SUMS")
        lines = [f"{hashlib.sha256(p.read_bytes()).hexdigest()}  {p.name}\n" for p in files]
        (args.dossier / "SHA256SUMS").write_text("".join(lines), encoding="utf-8", newline="\n")
    print("Linux et Windows : complet")


if __name__ == "__main__":
    main()
