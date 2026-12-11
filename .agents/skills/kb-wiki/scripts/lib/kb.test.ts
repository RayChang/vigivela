import { resolve } from "path"
import { test, expect, afterEach } from "bun:test"
import { mkdir, rm } from "fs/promises"
import {
  slugifyDev, resolveDevSlug, isLogFile, pickLogTarget, insertNewestAtTop, logHeader, formatLogEntry,
  writeLogEntry,
} from "./kb"

test("slugifyDev: spaces and case → kebab", () => {
  expect(slugifyDev("Ray Chang")).toBe("ray-chang")
  expect(slugifyDev("  Multiple   Spaces  ")).toBe("multiple-spaces")
})

test("slugifyDev: strips path separators and traversal", () => {
  expect(slugifyDev("a/b")).toBe("a-b")
  expect(slugifyDev("../../etc")).toBe("etc") // no slash, no ".."
  expect(slugifyDev("..")).toBe("")
})

test("slugifyDev: preserves unicode letters", () => {
  expect(slugifyDev("張瑞")).toBe("張瑞")
})

test("slugifyDev: collapses backslash separators", () => {
  expect(slugifyDev("a\\b")).toBe("a-b")
})

// Run fn with process.env[key] set (or deleted), always restoring afterward.
function withEnv(key: string, value: string | undefined, fn: () => void) {
  const prev = process.env[key]
  if (value === undefined) delete process.env[key]
  else process.env[key] = value
  try {
    fn()
  } finally {
    if (prev === undefined) delete process.env[key]
    else process.env[key] = prev
  }
}

// Fake a `git config user.name` result via the injectable reader (no Bun-specific spy).
function withGitName(stdout: string, exitCode: number, fn: (opts: { gitUserName: () => string | null }) => void) {
  fn({ gitUserName: () => (exitCode === 0 ? stdout.trim() || null : null) })
}

test("resolveDevSlug: KB_DEV overrides and is slugged", () => {
  withEnv("KB_DEV", "Alice Example", () => {
    expect(resolveDevSlug()).toBe("alice-example")
  })
})

test("resolveDevSlug: empty KB_DEV falls through to git name (non-empty, not unknown)", () => {
  withEnv("KB_DEV", undefined, () => {
    const got = resolveDevSlug()
    expect(got.length).toBeGreaterThan(0)
    expect(got).not.toBe("unknown") // git user.name is configured in this repo
  })
})

test("resolveDevSlug: KB_DEV that slugifies to empty falls through to git", () => {
  withEnv("KB_DEV", "..", () => {
    withGitName("Git Person", 0, (opts) => {
      expect(resolveDevSlug(opts)).toBe("git-person")
    })
  })
})

test('resolveDevSlug: "unknown" when git returns an empty name', () => {
  withEnv("KB_DEV", undefined, () => {
    withGitName("", 0, (opts) => {
      expect(resolveDevSlug(opts)).toBe("unknown")
    })
  })
})

test('resolveDevSlug: "unknown" when the git invocation fails', () => {
  withEnv("KB_DEV", undefined, () => {
    // readGitUserName swallows spawn failures and yields null → "unknown"
    expect(resolveDevSlug({ gitUserName: () => null })).toBe("unknown")
  })
})

test("isLogFile: matches log.md and log/ files, not lookalikes", () => {
  expect(isLogFile("log.md")).toBe(true)
  expect(isLogFile("log/ray-chang.md")).toBe(true)
  expect(isLogFile("log/_archive.md")).toBe(true)
  expect(isLogFile("logging.md")).toBe(false)
  expect(isLogFile("concepts/log-shipping.md")).toBe(false)
})

test("pickLogTarget: new layout writes per-dev file", () => {
  const base = { logDir: "/k/log", legacyLog: "/k/log.md", dev: "ray-chang", legacyLogExists: false }
  expect(pickLogTarget({ ...base, logDirExists: true, devFileExists: false }))
    .toEqual({ path: resolve("/k/log", "ray-chang.md"), isNew: true })
  expect(pickLogTarget({ ...base, logDirExists: true, devFileExists: true }))
    .toEqual({ path: resolve("/k/log", "ray-chang.md"), isNew: false })
})

test("pickLogTarget: legacy single-file project keeps log.md", () => {
  expect(pickLogTarget({
    logDir: "/k/log", legacyLog: "/k/log.md", dev: "ray-chang",
    logDirExists: false, legacyLogExists: true, devFileExists: false,
  })).toEqual({ path: "/k/log.md", isNew: false })
})

test("pickLogTarget: neither exists → adopt new layout", () => {
  expect(pickLogTarget({
    logDir: "/k/log", legacyLog: "/k/log.md", dev: "ray-chang",
    logDirExists: false, legacyLogExists: false, devFileExists: false,
  })).toEqual({ path: resolve("/k/log", "ray-chang.md"), isNew: true })
})

test("insertNewestAtTop: newest entry goes right below the first --- separator", () => {
  const header = logHeader("ray-chang")
  const first = formatLogEntry("ingest", "first", ["a"])
  const second = formatLogEntry("query", "second", ["b"])
  const out = insertNewestAtTop(insertNewestAtTop(header, first), second)
  expect(out.indexOf("second")).toBeLessThan(out.indexOf("first")) // newest first
  expect(out.indexOf("---")).toBeLessThan(out.indexOf("second"))   // below header
})

test("insertNewestAtTop: appends at end when no --- separator is present", () => {
  const existing = "plain text with no separator\n"
  const entry = formatLogEntry("ingest", "x", ["y"])
  expect(insertNewestAtTop(existing, entry)).toBe(existing + entry)
})

test("todayDate: uses the local timezone, not UTC", () => {
  // Etc/GMT-14 (UTC+14) and Etc/GMT+12 (UTC-12) are 26h apart — their local calendar
  // dates NEVER coincide, so this assertion is deterministic at any time of day.
  // The old toISOString() implementation returned the UTC date in both zones.
  const runInTz = (tz: string) => {
    const p = Bun.spawnSync(
      ["bun", "-e", `const { todayDate } = await import("${import.meta.dir}/kb.ts"); console.log(todayDate())`],
      { env: { ...process.env, TZ: tz } },
    )
    return p.stdout.toString().trim()
  }
  const east = runInTz("Etc/GMT-14")
  const west = runInTz("Etc/GMT+12")
  expect(east).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  expect(west).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  expect(east).not.toBe(west)
})

test("formatLogEntry: renders dated action heading + bullets", () => {
  const e = formatLogEntry("map", "Rebuilt index", ["Pages indexed: 3"])
  expect(e).toMatch(/## \[\d{4}-\d{2}-\d{2}\] map \| Rebuilt index/)
  expect(e).toContain("- Pages indexed: 3")
})

const TMP = resolve(import.meta.dir, "__kbtest_tmp__")
afterEach(async () => { await rm(TMP, { recursive: true, force: true }) })

test("writeLogEntry: new layout creates log/<dev>.md with header", async () => {
  await mkdir(resolve(TMP, "log"), { recursive: true })
  const path = await writeLogEntry({
    logDir: resolve(TMP, "log"),
    legacyLog: resolve(TMP, "log.md"),
    dev: "ray-chang",
    entry: formatLogEntry("ingest", "x", ["y"]),
  })
  expect(path).toBe(resolve(TMP, "log", "ray-chang.md"))
  const text = await Bun.file(path).text()
  expect(text).toContain("# Wiki — Log (ray-chang)")
  expect(text).toContain("## [")
})

test("writeLogEntry: legacy log.md keeps appending to the single file", async () => {
  await mkdir(TMP, { recursive: true })
  await Bun.write(resolve(TMP, "log.md"), logHeader("legacy"))
  const path = await writeLogEntry({
    logDir: resolve(TMP, "log"),
    legacyLog: resolve(TMP, "log.md"),
    dev: "ray-chang",
    entry: formatLogEntry("query", "z", ["w"]),
  })
  expect(path).toBe(resolve(TMP, "log.md"))
  const text = await Bun.file(path).text()
  expect(text).toContain("z") // entry landed in the legacy file
})

test("writeLogEntry: two developers get two separate files (no shared file)", async () => {
  await mkdir(resolve(TMP, "log"), { recursive: true })
  const a = await writeLogEntry({ logDir: resolve(TMP, "log"), legacyLog: resolve(TMP, "log.md"),
    dev: "alice", entry: formatLogEntry("map", "a", ["x"]) })
  const b = await writeLogEntry({ logDir: resolve(TMP, "log"), legacyLog: resolve(TMP, "log.md"),
    dev: "bob", entry: formatLogEntry("map", "b", ["y"]) })
  expect(a).toBe(resolve(TMP, "log", "alice.md"))
  expect(b).toBe(resolve(TMP, "log", "bob.md"))
  expect(a).not.toBe(b)
})

test("writeLogEntry: adopts new layout with no pre-existing dir (Bun.write auto-creates log/)", async () => {
  // No mkdir at all — neither TMP, log/, nor log.md exists beforehand.
  const path = await writeLogEntry({
    logDir: resolve(TMP, "log"),
    legacyLog: resolve(TMP, "log.md"),
    dev: "ray-chang",
    entry: formatLogEntry("ingest", "x", ["y"]),
  })
  expect(path).toBe(resolve(TMP, "log", "ray-chang.md"))
  expect(await Bun.file(path).exists()).toBe(true)
  expect(await Bun.file(path).text()).toContain("# Wiki — Log (ray-chang)")
})

// ─── lineCount ────────────────────────────────────────────

import { lineCount } from "./kb"

test("lineCount: matches wc -l for newline-terminated text and counts an unterminated last line", () => {
  expect(lineCount("")).toBe(0)
  expect(lineCount("a\nb\n")).toBe(2)
  expect(lineCount("a\nb")).toBe(2)
  expect(lineCount("a\n\n")).toBe(2)
})

// ─── frontmatter ──────────────────────────────────────────

import { frontmatterOf, fmValue, parseTags } from "./kb"

test("frontmatterOf: a CRLF page parses the same as an LF one", () => {
  // A page saved with Windows line endings used to read as having no frontmatter, so
  // every frontmatter-based check silently skipped it.
  const fm = frontmatterOf("---\r\ntitle: T\r\nstatus: seedling\r\ntags: [a, b]\r\n---\r\n\r\n# T\r\n")
  expect(fmValue(fm, "status")).toBe("seedling")
  expect(parseTags(fm)).toEqual(["a", "b"])
  expect(frontmatterOf("# No frontmatter here\n")).toBe("")
})

// ─── CRLF at the read boundary ────────────────────────────

import { readText, parseIndexSummaries, bodyOf } from "./kb"
import { mkdtemp as mkdtempCrlf, writeFile as writeFileCrlf, rm as rmCrlf } from "node:fs/promises"
import { tmpdir as tmpdirCrlf } from "node:os"
import { join as joinCrlf } from "node:path"

test("readText: CRLF is normalised to LF on read", async () => {
  const d = await mkdtempCrlf(joinCrlf(tmpdirCrlf(), "kbcrlf-"))
  try {
    await writeFileCrlf(joinCrlf(d, "index.md"), "- [[concepts/a]] — curated\r\n- [[concepts/b]] — also curated\r\n")
    const text = await readText(joinCrlf(d, "index.md"))
    expect(text).not.toContain("\r")
    expect(parseIndexSummaries(text).size).toBe(2)
  } finally {
    await rmCrlf(d, { recursive: true, force: true })
  }
})

test("parseIndexSummaries: a CRLF index keeps every curated one-liner", () => {
  // Regression: a regex `.` never matches \r, so each CRLF entry failed to match, the
  // map came back empty, and a rebuild would have replaced every hand-written one-liner.
  const summaries = parseIndexSummaries("# W\r\n\r\n- [[concepts/a]] — curated by hand\r\n- [[concepts/b|B]] — second\r\n")
  expect([...summaries]).toEqual([
    ["concepts/a", "curated by hand"],
    ["concepts/b", "second"],
  ])
})

test("bodyOf: strips the frontmatter block for LF and CRLF pages, and passes through a page without one", () => {
  expect(bodyOf("---\ntitle: T\n---\n\nBody")).toBe("\n\nBody")
  expect(bodyOf("---\r\ntitle: T\r\n---\r\n\r\nBody")).toBe("\r\n\r\nBody")
  expect(bodyOf("No frontmatter")).toBe("No frontmatter")
})

// ─── aliases ──────────────────────────────────────────────

import { parseAliases } from "./kb"

test("parseAliases: reads an inline list and strips quotes", () => {
  expect(parseAliases(`title: T\naliases: [DTS, "Deploy Token Service", 'deploy-tokens']\nstatus: seedling`)).toEqual([
    "DTS",
    "Deploy Token Service",
    "deploy-tokens",
  ])
})

test("parseAliases: a quoted alias keeps its comma", () => {
  // Why this is not parseTags: a legal name carries a comma, and a plain split turns
  // "Acme, Inc." into the two aliases `"Acme` and `Inc."`.
  expect(parseAliases(`aliases: ["Acme, Inc.", Acme, 'Widgets, Ltd']`)).toEqual([
    "Acme, Inc.",
    "Acme",
    "Widgets, Ltd",
  ])
  expect(parseAliases(String.raw`aliases: ["the \"core\", v2", 'it''s, fine']`)).toEqual([`the "core", v2`, "it's, fine"])
})

test("parseAliases: reads a block list, indented or with the dash at column 0", () => {
  expect(parseAliases(`aliases:\n  - DTS\n  - "Acme, Inc."\nstatus: seedling`)).toEqual(["DTS", "Acme, Inc."])
  expect(parseAliases(`title: T\naliases:\n- DTS\n- tokens  # old name\ntags:\n- not-an-alias`)).toEqual(["DTS", "tokens"])
})

test("parseAliases: a trailing comment is not part of the list", () => {
  expect(parseAliases(`aliases: [DTS, tokens]  # other names, see [glossary]`)).toEqual(["DTS", "tokens"])
  expect(parseAliases(`aliases:   # other names\n  - DTS`)).toEqual(["DTS"])
  // A `#` inside an item is data, as in fmValue.
  expect(parseAliases(`aliases: [C# basics, "Issue #42"]`)).toEqual(["C# basics", "Issue #42"])
})

test("parseAliases: an absent or empty field is no aliases, and other keys are never read as one", () => {
  expect(parseAliases(`title: T\ntags: [alpha, beta]`)).toEqual([])
  expect(parseAliases(`aliases: []`)).toEqual([])
  expect(parseAliases(`aliases:`)).toEqual([])
  expect(parseAliases(`aliases:\ntags:\n  - alpha`)).toEqual([])
  expect(parseAliases(`old_aliases: [nope]`)).toEqual([])
})

test("parseAliases: non-ASCII aliases are preserved", () => {
  expect(parseAliases(`aliases: [部署權杖服務, "Déploiement, v2"]`)).toEqual(["部署權杖服務", "Déploiement, v2"])
})
