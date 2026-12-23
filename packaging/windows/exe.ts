/** Icône et fiche des .exe (propriétés du fichier) : Bun ne sait les écrire que lorsqu'il tourne sous Windows. */
import { join } from "node:path"

export function exeDetails(root: string, version: string, title: string, description: string) {
  if (process.platform !== "win32") return {}
  return {
    windows: {
      icon: join(root, "desktop", "src-tauri", "icons", "icon.ico"),
      title, description, version: `${version.split("-")[0]}.0`, publisher: "ManBoyx", copyright: "© 2026 ManBoyx. Tous droits réservés.",
    },
  }
}
