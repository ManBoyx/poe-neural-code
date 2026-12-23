import { expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { VERSION } from "../src/core/version"

const read = (p: string) => readFileSync(join(import.meta.dir, "..", "..", p), "utf8")

test("un seul numéro de version : terminal, application de bureau et installateurs", () => {
  expect(JSON.parse(read("desktop/package.json")).version).toBe(VERSION)
  expect(JSON.parse(read("desktop/package-lock.json")).version).toBe(VERSION)
  expect(JSON.parse(read("desktop/src-tauri/tauri.conf.json")).version).toBe(VERSION)
  expect(read("desktop/src-tauri/Cargo.toml").match(/^version = "(.+)"/m)?.[1]).toBe(VERSION)
  expect(read("CHANGELOG.md")).toContain(`\n## ${VERSION} — `)
})
