import { expect, test } from "bun:test"
import { Permissions, restoreBypassTotal } from "../src/core/permissions"

test("bypass total gardé d'un lancement à l'autre, jamais sans bubblewrap", () => {
  const p = new Permissions(async () => "deny")
  expect(restoreBypassTotal(p, undefined, true)).toBe(false)
  expect(p.mode).toBe("demander")
  if (process.platform === "linux") {
    expect(restoreBypassTotal(p, true, false)).toBe(false)
    expect(p.mode).toBe("demander")
  }
  expect(restoreBypassTotal(p, true, true)).toBe(true)
  expect(p.mode).toBe("bypass-total")
  expect(p.bypassVerified).toBe(true)
})
