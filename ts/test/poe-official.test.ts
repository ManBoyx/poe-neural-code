import { expect, test } from "bun:test"
import { candidates, discoverOfficial, merge, officialFromPage, profileHandles } from "../src/core/poe-official"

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

test("numéros de version démesurés ignorés (pas de boucle sans fin)", () => {
  const t = Date.now()
  expect(candidates([], ["GPT-99999999999999999999", "Grok-1e308"]).length).toBe(0)
  expect(candidates(["gpt-5.4"], ["GPT-30.9"]).length).toBeLessThan(400)
  expect(Date.now() - t).toBeLessThan(1000)
})

test("fiche mal formée : ignorée sans faire échouer la découverte", () => {
  const bad = (def: any) => page([{ handle: "GPT-5.5", isOfficialBot: true, customUIDefinition: def }])
  for (const def of [{ sections: {} }, JSON.stringify({ sections: [{ controls: 3 }] }), "{", { sections: [{ controls: [{ control: "drop_down", parameter_name: "x", options: "a" }] }] }])
    expect(officialFromPage(bad(def), "GPT-5.5")!.id).toBe("GPT-5.5")
})

test("fusion : un modèle n'est retiré que si sa page a été vérifiée", () => {
  const m = (id: string) => ({ id, provider: "poe" })
  const old = [m("GPT-5.5"), m("GPT-6"), m("Claude-Opus-5.5")]
  const got = merge(old, { models: [m("GPT-6.1")], checked: new Set(["gpt-6.1", "gpt-6"]), complete: false })
  expect(got.map((x) => x.id).sort()).toEqual(["Claude-Opus-5.5", "GPT-5.5", "GPT-6.1"])
})

test("découverte : pages publiques seulement, sans clé ni appel à l'API, officiels seulement", async () => {
  const urls: string[] = []
  const f: any = async (url: string, init?: any) => {
    urls.push(url)
    expect(init?.headers?.Authorization).toBeUndefined()
    const path = decodeURIComponent(url.replace("https://poe.com/", ""))
    if (path === "profile/openai") return new Response(page([{ handle: "GPT-6", isOfficialBot: true }, { handle: "GPT-5.4", isOfficialBot: true }]))
    if (path === "profile/google") return new Response("", { status: 429 })
    if (path.startsWith("profile/")) return new Response("", { status: 404 })
    if (path === "GPT-6" || path === "GPT-5.5") return new Response(page([{ handle: path, isOfficialBot: true }]))
    if (path === "GPT-5.6") return new Response(page([{ handle: path, isOfficialBot: false }]))
    return new Response("", { status: 307, headers: { location: "/" } })
  }
  const d = await discoverOfficial(new Set(["gpt-5.4"]), f)
  expect(d.models.map((m) => m.id).sort()).toEqual(["GPT-5.5", "GPT-6"])
  expect(d.complete).toBe(false) // le profil en 429 n'est pas pris pour une absence
  expect(d.checked.has("gpt-5.6")).toBe(true)
  expect(urls.every((u) => u.startsWith("https://poe.com/"))).toBe(true)
})

test("page sans fiche (maintenance) = inconnu ; anciens modèles revérifiés", async () => {
  const f: any = async (url: string) => {
    const path = decodeURIComponent(url.replace("https://poe.com/", ""))
    if (path === "GPT-5.5") return new Response("<html>maintenance</html>")
    if (path === "GPT-5.9-Sol") return new Response("", { status: 404 })
    return new Response("", { status: 307, headers: { location: "/" } })
  }
  const d = await discoverOfficial(new Set(), f, ["GPT-5.5", "GPT-5.9-Sol"])
  expect(d.complete).toBe(false)
  expect(d.checked.has("gpt-5.5")).toBe(false) // gardé par merge()
  expect(d.checked.has("gpt-5.9-sol")).toBe(true) // retiré par Poe : enlevé
  expect(merge([{ id: "GPT-5.5", provider: "poe" }, { id: "GPT-5.9-Sol", provider: "poe" }], d).map((m) => m.id)).toEqual(["GPT-5.5"])
})
