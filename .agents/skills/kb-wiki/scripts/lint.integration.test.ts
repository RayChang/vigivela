import { test, expect } from "bun:test"
import { mkdtemp, rm, mkdir, writeFile, cp, chmod, readdir } from "fs/promises"
import { existsSync } from "fs"
import { tmpdir } from "os"
import { resolve, join, dirname } from "path"

// Subprocess-level guards for lint.ts (and the shared missing-KB guard on map.ts):
// the pure check functions are unit-tested in lint.test.ts; these prove the wiring.

const scriptsDir = import.meta.dir
const lintPath = resolve(scriptsDir, "lint.ts")
const mapPath = resolve(scriptsDir, "map.ts")

async function run(script: string, cwd: string, args: string[] = []) {
  const proc = Bun.spawn(["bun", script, ...args], { cwd, stdout: "pipe", stderr: "pipe" })
  const exitCode = await proc.exited
  return {
    exitCode,
    stdout: await new Response(proc.stdout).text(),
    stderr: await new Response(proc.stderr).text(),
  }
}

// ─── Missing-KB guard: never scaffold a junk KB in a wrong cwd ──────────────

test("lint refuses to run where no kb/wiki exists and creates nothing", async () => {
  const d = await mkdtemp(join(tmpdir(), "kbguard-"))
  try {
    const { exitCode, stderr } = await run(lintPath, d)
    expect(exitCode).not.toBe(0)
    expect(stderr).toContain("No KB found")
    expect(existsSync(join(d, "kb"))).toBe(false)
  } finally {
    await rm(d, { recursive: true, force: true })
  }
})

test("map refuses to run where no kb/wiki exists and creates nothing", async () => {
  const d = await mkdtemp(join(tmpdir(), "kbguard-"))
  try {
    const { exitCode, stderr } = await run(mapPath, d)
    expect(exitCode).not.toBe(0)
    expect(stderr).toContain("No KB found")
    expect(existsSync(join(d, "kb"))).toBe(false)
  } finally {
    await rm(d, { recursive: true, force: true })
  }
})

// ─── Empty-category detection ───────────────────────────────────────────────

test("empty category dir and a _moc-only category are both flagged", async () => {
  const d = await mkdtemp(join(tmpdir(), "kblint-"))
  try {
    await mkdir(join(d, "kb/wiki/concepts"), { recursive: true })
    await mkdir(join(d, "kb/wiki/emptycat"), { recursive: true })
    await mkdir(join(d, "kb/wiki/moconly"), { recursive: true })
    await writeFile(
      join(d, "kb/wiki/concepts/x.md"),
      `---\ntitle: X\ncategory: concepts\ntags: [a]\n---\n\n# X\n\nBody long enough to be a summary for this page in the fixture KB here.\n`,
    )
    // A category whose pages were all deleted, leaving only the generated MOC behind
    await writeFile(join(d, "kb/wiki/moconly/_moc.md"), "# Moconly — Map of Content\n")
    const { exitCode, stdout } = await run(lintPath, d)
    expect(exitCode).toBe(0)
    expect(stdout).toContain(`Category "emptycat" has no pages`)
    expect(stdout).toContain(`Category "moconly" has no pages`)
    expect(stdout).not.toContain(`Category "concepts" has no pages`)
  } finally {
    await rm(d, { recursive: true, force: true })
  }
})

// ─── Structural lint must run with @anthropic-ai/sdk ABSENT ─────────────────
// lint.ts used to import ./lib/ai (→ @anthropic-ai/sdk) at the top level, so even
// structural checks crashed at launch when the SDK could not resolve — the exact bug
// class already fixed for map.ts. Same isolation recipe as map.integration.test.ts.

async function runNoSdk(projectDir: string, args: string[] = []) {
  const skillDir = await mkdtemp(join(tmpdir(), "kbskill-"))
  const cacheDir = await mkdtemp(join(tmpdir(), "kbcache-")) // empty → SDK not in cache
  try {
    await cp(dirname(lintPath), join(skillDir, "scripts"), { recursive: true })
    await writeFile(join(projectDir, "bunfig.toml"), `[install]\nauto = "disable"\n`)
    const proc = Bun.spawn(["bun", join(skillDir, "scripts", "lint.ts"), ...args], {
      cwd: projectDir,
      stdout: "pipe",
      stderr: "pipe",
      env: { ...process.env, BUN_INSTALL_CACHE_DIR: cacheDir },
    })
    const exitCode = await proc.exited
    return {
      exitCode,
      stdout: await new Response(proc.stdout).text(),
      stderr: await new Response(proc.stderr).text(),
    }
  } finally {
    await rm(skillDir, { recursive: true, force: true })
    await rm(cacheDir, { recursive: true, force: true })
  }
}

async function seedMinimalKb(d: string) {
  await mkdir(join(d, "kb/wiki/concepts"), { recursive: true })
  await writeFile(
    join(d, "kb/wiki/concepts/x.md"),
    `---\ntitle: X\ncategory: concepts\ntags: [a]\n---\n\n# X\n\nBody long enough to be a summary for this page in the fixture KB here.\n`,
  )
}

test("lint (structural) runs with @anthropic-ai/sdk absent", async () => {
  const d = await mkdtemp(join(tmpdir(), "kblint-"))
  try {
    await seedMinimalKb(d)
    const { exitCode, stderr } = await runNoSdk(d)
    expect(stderr).not.toContain("Cannot find module")
    expect(exitCode).toBe(0)
    expect(existsSync(join(d, "kb/wiki"))).toBe(true)
  } finally {
    await rm(d, { recursive: true, force: true })
  }
})

test("lint --deep with the SDK absent fails actionably after completing structural checks", async () => {
  const d = await mkdtemp(join(tmpdir(), "kblint-"))
  try {
    await seedMinimalKb(d)
    const { exitCode, stdout, stderr } = await runNoSdk(d, ["--deep"])
    expect(exitCode).not.toBe(0)
    expect(stderr).toContain("@anthropic-ai/sdk")
    expect(stderr.toLowerCase()).toContain("--deep")
    // structural findings still reported despite the missing SDK
    expect(stdout).toContain("Wiki Health Check Report")
  } finally {
    await rm(d, { recursive: true, force: true })
  }
})

// ─── Raw-drift wiring: the hash is computed from the real file bytes ─────────

test("lint flags a raw source edited after ingest, and stays silent when the hash matches", async () => {
  const d = await mkdtemp(join(tmpdir(), "kblint-"))
  try {
    await seedMinimalKb(d)
    await mkdir(join(d, "kb/raw/sources"), { recursive: true })
    await mkdir(join(d, "kb/wiki/summaries"), { recursive: true })
    await writeFile(join(d, "kb/raw/sources/report.md"), "original text\n")
    const sha256 = new Bun.CryptoHasher("sha256").update("original text\n").digest("hex")
    await writeFile(
      join(d, "kb/wiki/summaries/report.md"),
      `---\nsource: report.md\nsha256: ${sha256}\ningested: 2026-10-06\ntags: [a]\n---\n\n# Report — Summary\n\n- takeaway\n`,
    )

    const clean = await run(lintPath, d)
    expect(clean.exitCode).toBe(0)
    expect(clean.stdout).not.toContain("raw-drift")

    await writeFile(join(d, "kb/raw/sources/report.md"), "edited after ingest\n")
    const drifted = await run(lintPath, d)
    expect(drifted.exitCode).toBe(0) // a warning, not an error
    expect(drifted.stdout).toContain("## raw-drift")
    expect(drifted.stdout).toContain("sha256 mismatch: raw/sources/report.md")
  } finally {
    await rm(d, { recursive: true, force: true })
  }
})

test("an unreadable raw file never aborts lint: ignored when no hash is recorded, a warning when one is", async () => {
  // Regression: lint hashed every file under raw/sources/ up front, so one PDF without
  // read permission killed the run with a Fatal error and no report — in a KB where no
  // summary recorded a hash at all.
  const d = await mkdtemp(join(tmpdir(), "kblint-"))
  const locked = join(d, "kb/raw/sources/locked.pdf")
  try {
    await seedMinimalKb(d)
    await mkdir(join(d, "kb/raw/sources"), { recursive: true })
    await mkdir(join(d, "kb/wiki/summaries"), { recursive: true })
    await writeFile(locked, "binary")
    await chmod(locked, 0o000)
    await writeFile(
      join(d, "kb/wiki/summaries/locked.md"),
      `---\nsource: locked.pdf\ningested: 2026-10-06\ntags: [a]\n---\n\n# Locked — Summary\n\n- takeaway\n`,
    )

    const noHash = await run(lintPath, d)
    expect(noHash.stderr).not.toContain("Fatal")
    expect(noHash.exitCode).toBe(0)
    expect(noHash.stdout).toContain("Wiki Health Check Report")
    expect(noHash.stdout).not.toContain("raw-drift")

    await writeFile(
      join(d, "kb/wiki/summaries/locked.md"),
      `---\nsource: locked.pdf\nsha256: ${"a".repeat(64)}\ningested: 2026-10-06\ntags: [a]\n---\n\n# Locked — Summary\n\n- takeaway\n`,
    )
    const withHash = await run(lintPath, d)
    expect(withHash.stderr).not.toContain("Fatal")
    expect(withHash.exitCode).toBe(0)
    expect(withHash.stdout).toContain("Cannot read raw/sources/locked.pdf (EACCES)")
  } finally {
    await chmod(locked, 0o600).catch(() => {})
    await rm(d, { recursive: true, force: true })
  }
})

// ─── CRLF index: a rebuild must not discard curated one-liners ───────────────

test("map preserves hand-written one-liners when index.md was saved with CRLF line endings", async () => {
  // The one-liners in index.md are the KB's human-owned asset. A Windows editor
  // converting the file to CRLF used to make every entry unparseable, so the next
  // rebuild treated each page as new and overwrote them all.
  const d = await mkdtemp(join(tmpdir(), "kbmap-"))
  try {
    await seedMinimalKb(d)
    await writeFile(
      join(d, "kb/wiki/index.md"),
      "# Demo Wiki — Index\r\n\r\n## Concepts (1)\r\n- [[concepts/x]] — hand-written line that must survive\r\n",
    )
    const { exitCode } = await run(mapPath, d)
    expect(exitCode).toBe(0)
    const rebuilt = await Bun.file(join(d, "kb/wiki/index.md")).text()
    expect(rebuilt).toContain("- [[concepts/x]] — hand-written line that must survive")
  } finally {
    await rm(d, { recursive: true, force: true })
  }
})

// ─── Secret scan wiring: the report must not become a second copy of the secret ──

test("lint reports a credential in a wiki page without writing it into stdout or the report file", async () => {
  const d = await mkdtemp(join(tmpdir(), "kblint-"))
  // Assembled at runtime so this file holds no credential-shaped literal.
  const token = "gh" + "p_" + "a1B2".repeat(9)
  try {
    await seedMinimalKb(d)
    await writeFile(
      join(d, "kb/wiki/concepts/deploy.md"),
      `---\ntitle: Deploy\ncategory: concepts\ntags: [a]\n---\n\n# Deploy\n\nSee [[concepts/x]]. Authenticate with ${token} before pushing.\n`,
    )
    const { exitCode, stdout } = await run(lintPath, d)
    expect(exitCode).toBe(0) // a warning for human review, not an error
    expect(stdout).toContain("## secret")
    expect(stdout).toContain("Possible github-token at line 9")
    expect(stdout).not.toContain(token)

    const reports = (await readdir(join(d, "kb/wiki"))).filter((n) => n.startsWith("lint-report-"))
    expect(reports).toHaveLength(1)
    const report = await Bun.file(join(d, "kb/wiki", reports[0])).text()
    expect(report).toContain("Possible github-token")
    expect(report).not.toContain(token)
    // The run's own log entry is a wiki file too.
    for (const name of await readdir(join(d, "kb/wiki/log"))) {
      expect(await Bun.file(join(d, "kb/wiki/log", name)).text()).not.toContain(token)
    }
  } finally {
    await rm(d, { recursive: true, force: true })
  }
})

// ─── Schema-version wiring: the template is read from the skill's own assets/ ──

const versionedSchema = (version: number | null) =>
  `# Demo Knowledge Base — Schema\n\n${version === null ? "" : `> kb-wiki schema template v${version} — upgrade with Migrate.\n\n`}This file defines the conventions.\n`

/** Run lint from a throwaway skill copy whose assets/schema.md is `template` (null = no assets/). */
async function runWithTemplate(projectDir: string, template: string | null) {
  const skillDir = await mkdtemp(join(tmpdir(), "kbskill-"))
  try {
    await cp(dirname(lintPath), join(skillDir, "scripts"), { recursive: true })
    if (template !== null) {
      await mkdir(join(skillDir, "assets"), { recursive: true })
      await writeFile(join(skillDir, "assets/schema.md"), template)
    }
    return await run(join(skillDir, "scripts", "lint.ts"), projectDir)
  } finally {
    await rm(skillDir, { recursive: true, force: true })
  }
}

test("lint reports a project schema older than the installed skill's template, and only then", async () => {
  const d = await mkdtemp(join(tmpdir(), "kblint-"))
  try {
    await seedMinimalKb(d)
    await writeFile(join(d, "kb/schema.md"), versionedSchema(null))

    const stale = await runWithTemplate(d, versionedSchema(2))
    expect(stale.exitCode).toBe(0) // a nudge, not a failure
    expect(stale.stdout).toContain("## schema-version")
    expect(stale.stdout).toContain("predates template versioning")

    await writeFile(join(d, "kb/schema.md"), versionedSchema(2))
    const current = await runWithTemplate(d, versionedSchema(2))
    expect(current.exitCode).toBe(0)
    expect(current.stdout).not.toContain("schema-version")

    // A skill copy with no assets/ has no template to compare against.
    await writeFile(join(d, "kb/schema.md"), versionedSchema(null))
    const noTemplate = await runWithTemplate(d, null)
    expect(noTemplate.exitCode).toBe(0)
    expect(noTemplate.stdout).not.toContain("schema-version")
  } finally {
    await rm(d, { recursive: true, force: true })
  }
})

// ─── Back-compat: a KB written before these checks existed ──────────────────

test("a legacy KB that uses none of the new fields gets none of the new findings", async () => {
  // The contract every optional field in this skill follows: absent means skipped.
  // No kb/schema.md here, so there is no schema for schema-version to call stale.
  const d = await mkdtemp(join(tmpdir(), "kblint-"))
  try {
    await mkdir(join(d, "kb/wiki/concepts"), { recursive: true })
    await mkdir(join(d, "kb/wiki/lessons"), { recursive: true })
    await mkdir(join(d, "kb/wiki/summaries"), { recursive: true })
    await mkdir(join(d, "kb/raw/sources"), { recursive: true })
    const legacyPage = (title: string, body: string) =>
      `---\ntitle: ${title}\ncategory: concepts\ntags: [auth]\nstatus: developing\nsources: [notes.md]\ncreated: 2026-01-10\nupdated: 2026-02-01\n---\n\n# ${title}\n\n${body}\n\n## See Also\n- [[concepts/auth]]\n- [[lessons/auth]]\n`
    await writeFile(
      join(d, "kb/wiki/concepts/auth.md"),
      legacyPage("Auth", "Sessions use a signed cookie → raw/sources/notes.md. Set the API key in the environment.\n\n- **Open** questions about rotation remain.\n- [ ] a task list item"),
    )
    // Same title in another category: common, and never a finding.
    await writeFile(join(d, "kb/wiki/lessons/auth.md"), legacyPage("Auth", "Rotate the signing key yearly."))
    await writeFile(
      join(d, "kb/wiki/summaries/notes.md"),
      "---\nsource: notes.md\ningested: 2026-01-10\ntags: [auth]\n---\n\n# Notes — Summary\n\n- Sessions use a signed cookie\n\n## Key Terms\n- cookie — a signed session token\n\n## Pages Touched\n- [[concepts/auth]]\n",
    )
    await writeFile(join(d, "kb/wiki/index.md"), "# Demo Wiki — Index\n\n## Concepts (1)\n- [[concepts/auth]] — how sessions work\n")
    await writeFile(join(d, "kb/wiki/log.md"), "# Wiki — Log\n\n---\n\n## [2026-01-10] ingest | Processed 1 source(s)\n- Sources: notes.md\n")
    await writeFile(join(d, "kb/raw/sources/notes.md"), "Sessions use a signed cookie. See https://example.com/docs for the token format.\n")

    const { exitCode, stdout } = await run(lintPath, d)
    expect(exitCode).toBe(0)
    expect(stdout).toContain("Wiki Health Check Report")
    for (const category of ["secret", "open-question", "alias", "current-picture", "schema-version"]) {
      expect(stdout).not.toContain(`## ${category}`)
    }
  } finally {
    await rm(d, { recursive: true, force: true })
  }
})
