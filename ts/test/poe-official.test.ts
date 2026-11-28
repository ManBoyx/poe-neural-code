import { expect, test } from "bun:test"
import { candidates, discoverOfficial, officialFromPage, profileHandles } from "../src/core/poe-official"

const page = (bots: any[]) => `<html><script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { pageProps: { data: { bots } } } })}</script></html>`
const ui = JSON.stringify({ sections: [{ controls: [{ control: "drop_down", parameter_name: "reasoning_effort", options: [{ value: "low" }, { value: "high" }] }, { control: "toggle_switch", parameter_name: "web_search", default_value: true }] }] })

test("seuls les bots officiels sont gardés (pas les imitations d'utilisateurs)", () => {
  expect(officialFromPage(page([{ handle: "GPT-5.6", isOfficialBot: false }]), "GPT-5.6")).toBeNull()
  expect(officialFromPage(page([{ handle: "GPT-5.5", isOfficialBot: true, isDown: true }]), "GPT-5.5")).toBeNull()
  expect(officialFromPage(page([{ handle: "GPT-5.5", isOfficialBot: true, deletionState: "deleted" }]), "GPT-5.5")).toBeNull()
  expect(officialFromPage("<html>rien</html>", "GPT-5.5")).toBeNull()
  // la fiche d'un autre bot cité sur la page ne compte pas
  expect(officialFromPage(page([{ handle: "Autre", isOfficialBot: true }]), "GPT-5.5")).toBeNull()
  const m = officialFromPage(page([{ handle: "GPT-5.5", isOfficialBot: true, allowsImageAttachments: true, customUIDefinition: ui }]), "GPT-5.5")!
  expect(m.id).toBe("GPT-5.5")
  expect(m.tools).toBe(true)
  expect(m.input).toContain("image")
  expect(m.effort).toEqual(["low", "high"])
  expect(m.effortParam).toBe("reasoning_effort")
  expect(m.params?.map((p) => p.name)).toEqual(["reasoning_effort", "web_search"])
  expect(officialFromPage(page([{ handle: "GPT-Image-3", isOfficialBot: true }]), "GPT-Image-3")!.output).toEqual(["image"])
})

test("handles d'un profil : sans le compte lui-même ni noms invalides", () => {
  const h = profileHandles(page([{ handle: "openai", isOfficialBot: false }, { handle: "GPT-6", isOfficialBot: true }, { handle: "<script>", isOfficialBot: true }]), "openai")
  expect(h).toEqual(["GPT-6"])
})

test("versions intermédiaires cherchées entre le catalogue et les profils", () => {
  const c = candidates(["gpt-5.4", "gpt-5.4-pro", "claude-opus-4.8"], ["GPT-6-Astra", "Claude-Opus-5.5"])
  expect(c).toContain("GPT-5.5")
  expect(c).toContain("GPT-5.5-Pro")
  expect(c).toContain("GPT-5.7-Astra")
  expect(c).toContain("Claude-Opus-5")
  expect(c).toContain("Claude-Opus-5.5")
  expect(c).not.toContain("GPT-7")
})

test("découverte : catalogue connu écarté, existence vérifiée sans génération, officiels seulement", async () => {
  const bodies: any[] = []
  const f: any = async (url: string, init?: any) => {
    if (url.includes("/chat/completions")) {
      const b = JSON.parse(init.body); bodies.push(b)
      return new Response("{}", { status: ["GPT-5.5", "GPT-5.6"].includes(b.model) ? 400 : 404 })
    }
    const path = decodeURIComponent(url.replace("https://poe.com/", ""))
    if (path === "profile/openai") return new Response(page([{ handle: "GPT-6", isOfficialBot: true }, { handle: "GPT-5.4", isOfficialBot: true }]))
    if (path.startsWith("profile/")) return new Response("", { status: 404 })
    if (path === "GPT-6" || path === "GPT-5.5") return new Response(page([{ handle: path, isOfficialBot: true }]))
    if (path === "GPT-5.6") return new Response(page([{ handle: path, isOfficialBot: false }]))
    return new Response("", { status: 404 })
  }
  const got = await discoverOfficial(new Set(["gpt-5.4"]), f, "Bearer x")
  expect(got.map((m) => m.id).sort()).toEqual(["GPT-5.5", "GPT-6"])
  expect(bodies.every((b) => Array.isArray(b.messages) && b.messages.length === 0)).toBe(true)
})
