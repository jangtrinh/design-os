/**
 * `ui tell-lint` — the generated-UI tell family, across every language the
 * extractor registry can read.
 *
 * `taste-lint` asks whether a rubric law was broken. This asks whether a habit
 * was revealed. Most findings are advisory: they print, they never fail a build,
 * and among findings only errors move the exit code, the same policy as every other
 * floor. A named path that does not exist fails too.
 *
 * Read-only. Accepts a file, a directory or a glob, and reports what it could
 * NOT look at as loudly as what it could: skipped paths, undercount tiers,
 * unresolved reads, and rules that were NOT-EVALUATED for want of facts. A zero
 * from a half-read project is a claim nobody has earned.
 */
import { relative } from "node:path";
import type { ParsedArgs } from "../core/cli-args.js";
import type { CommandResult } from "../core/output.js";
import { errJson, errText, okJsonWithExit, forTerminal } from "../core/output.js";
import { resolveTargets, describeResolution } from "../core/lint-target.js";
import type { LintTarget } from "../core/lint-target.js";
import { MAX_DEPTH, MAX_ENTRIES } from "../core/project-scan.js";
import { lintFileByExtractor } from "../core/lint-file-by-extractor.js";
import type { FactCensus } from "../core/lint-file-by-extractor.js";
import { tellCoverage } from "../core/tell-lint.js";
import type { TellFinding } from "../core/tell-rules.js";
import { extractorById, EXTRACTOR_PROFILES } from "../core/design-facts/index.js";
import { countBySeverity } from "../core/finding-schema.js";
import { locateBrowser } from "../core/rendered/browser-session.js";
import { capturePage } from "../core/rendered/capture-page.js";
import { cdpUnavailableReason } from "../core/rendered/cdp-client.js";
import { lintRendered } from "../core/tell-rules-rendered.js";
import { splitUnresolvedSheets } from "../core/stylesheet-host-scope.js";
import type { RenderedFinding } from "../core/tell-rules-rendered.js";

const CMD = "tell-lint";

export const TELL_LINT_HELP = `ui tell-lint — generated-UI tells, in any language the registry can read

Usage:
  ui tell-lint <file|dir|glob>... [--no-advisory] [--json]
  ui tell-lint --coverage [--json]

A tell is an involuntary, machine-detectable sign that a surface was made without
design judgment (knowledge/design-tells.md). AI-generation fingerprints are the
salient subclass, not the definition.

Options:
  --render       Also run the 7 rendered rules by driving a browser ALREADY on
                 this machine (never downloads one). Without it they are
                 NOT-EVALUATED, never counted as passing.
  --browser <p>  Path to Chrome/Chromium/Edge. Defaults to $CHROME_PATH, then
                 $PUPPETEER_EXECUTABLE_PATH, then the platform's usual paths.
  --viewport WxH Viewport for the rendered pass (default 1280x800)
  --coverage     Print the rule x extractor matrix and exit
  --no-advisory  Hide advisory findings (they never affect the exit code anyway)
  --json         Emit a JSON envelope instead of human-readable output
  -h, --help     Show this help

Severity:
  error     unambiguous: gradient-text, justified-text, side-tab
  advisory  everything else — printed, never counted toward failure

Waivers travel with the file and require a reason:
  <!-- design-os-disable side-tab -- exported brand doc -->
  /* design-os-disable-line overused-font -- client mandate */
  // design-os-disable-next-line pulsing-dot -- genuinely live data

Rendered findings are stated under their engine: a finding is never "the page is
broken" but "broken under <engine> at <viewport>".

Exit code: 1 iff any error-severity finding or a named path that does not exist.
A glob that matched no file is named in the output and does not change the exit code.

Error codes:
  BAD_ARG         No <file|dir|glob> given
  FILE_NOT_FOUND  Nothing named exists. When something else does, it is still linted: the missing
                  one is listed under skipped and the exit code is 1
  READ_ERROR      A target could not be read`;

export interface PerFile {
  file: string;
  extractor: string;
  tier: string;
  undercount: boolean;
  findings: TellFinding[];
  notEvaluated: Array<{ id: string; reason: string }>;
  /** Text whose background could not be resolved: the run is PARTIAL, not clean. */
  notComputable: number;
  unresolvedCount: number;
  waived: number;
  degraded?: string;
  /** What the reader actually saw. A zero finding count is only readable next to this. */
  census: FactCensus;
  unresolvedSheets: string[];
}

/** The rendered tier's findings, kept with the target whose capture produced them. */
export interface RenderedPerTarget {
  targetPath: string;
  findings: RenderedFinding[];
}

/**
 * Fold the rendered tier back into the per-file records, each finding landing on
 * the page it was captured from.
 *
 * `perFile` and `targetPaths` are parallel: index i of one describes index i of the
 * other. The pairing is kept out here rather than added to `PerFile` because
 * `PerFile` is the command's serialized JSON contract and an absolute local path
 * has no business in it.
 *
 * Anything that cannot be attributed is RETURNED, never dropped — a rendered
 * capture with no matching per-file record means the caller's two lists disagree,
 * and a silently swallowed finding is worse than a loud one.
 */
export function mergeRenderedFindings(
  perFile: PerFile[],
  targetPaths: readonly string[],
  byTarget: readonly RenderedPerTarget[],
): { unattributed: RenderedPerTarget[] } {
  const indexByPath = new Map<string, number>();
  targetPaths.forEach((p, i) => {
    if (!indexByPath.has(p)) indexByPath.set(p, i);
  });

  const unattributed: RenderedPerTarget[] = [];
  for (const entry of byTarget) {
    if (entry.findings.length === 0) continue;
    const i = indexByPath.get(entry.targetPath);
    const dest = i === undefined ? undefined : perFile[i];
    if (dest === undefined) {
      unattributed.push(entry);
      continue;
    }
    dest.findings.push(...(entry.findings as unknown as TellFinding[]));
  }
  return { unattributed };
}

/** Extract facts for one target. Only the HTML tier is implemented so far. */
function analyze(target: LintTarget, cwd: string): PerFile | undefined {
  const profile = extractorById(target.extractorId);
  if (profile === undefined) return undefined;
  const rel = relative(cwd, target.path) || target.path;

  // One dispatch, shared with the field corpus so the corpus provably judges the same
  // pipeline this command runs. See core/lint-file-by-extractor.ts.
  const r = lintFileByExtractor(target.path, target.extractorId, profile);

  return {
    file: rel,
    extractor: target.extractorId,
    tier: target.tier,
    undercount: target.undercount || r.undercount,
    findings: r.findings,
    notEvaluated: r.notEvaluated,
    unresolvedCount: r.unresolvedCount,
    waived: r.waived,
    notComputable: r.notComputable,
    degraded: r.degraded,
    census: r.census,
    unresolvedSheets: r.unresolvedSheets,
  };
}

/**
 * One line describing what the reader saw.
 *
 * Printed when a file yields no findings, which is exactly when a reader needs to know
 * whether the page is clean or the engine was blind.
 */
export function describeCensus(c: FactCensus): string {
  if (c.total === 0) return "saw NOTHING — 0 facts, so this zero means unread, not clean";
  const kinds = Object.entries(c.byKind)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([k, n]) => `${k} ${n}`)
    .join(", ");
  const where = c.nodes > 0 ? ` across ${c.nodes} element${c.nodes === 1 ? "" : "s"}` : "";
  return `saw ${c.total} fact${c.total === 1 ? "" : "s"}${where} — ${kinds}`;
}

function renderCoverage(json: boolean): CommandResult {
  const matrix = tellCoverage(EXTRACTOR_PROFILES);
  if (json) return okJsonWithExit(CMD, { matrix }, 0);
  const lines = [`ui tell-lint --coverage — ${matrix.length} rules x ${EXTRACTOR_PROFILES.length} extractors`, ""];
  for (const row of matrix) {
    const runs = row.byExtractor.filter((b) => b.runnable).map((b) => b.extractor);
    const blocked = row.byExtractor.filter((b) => !b.runnable);
    lines.push(`  ${row.id}`);
    lines.push(`    runs: ${runs.length > 0 ? runs.join(", ") : "(nowhere)"}`);
    for (const b of blocked) lines.push(`    NOT-EVALUATED ${b.reason}`);
  }
  return { stdout: lines.join("\n"), exitCode: 0 };
}

const quoted = (paths: string[]): string => paths.map((p) => `'${forTerminal(p)}'`).join(", ");

export async function runTellLint(args: ParsedArgs, cwd = process.cwd()): Promise<CommandResult> {
  const json = args.flags["json"] === true;
  if (args.flags["coverage"] === true) return renderCoverage(json);

  const inputs = args.positionals;
  if (inputs.length === 0) {
    return json
      ? errJson(CMD, "BAD_ARG", "missing <file|dir|glob>")
      : errText(`ui ${CMD} requires a <file|dir|glob> argument`);
  }

  const resolution = resolveTargets(inputs, cwd);
  if (resolution.missing.length === inputs.length) {
    const msg = `file not found: ${quoted(resolution.missing)}`;
    return json ? errJson(CMD, "FILE_NOT_FOUND", msg) : errText(`ui: ${msg}\n`);
  }
  const hideAdvisory = args.flags["no-advisory"] === true;

  const perFile: PerFile[] = [];
  // Parallel to `perFile`: the absolute path each record came from, so the rendered
  // tier can be folded back onto the right page without putting a local path in the
  // command's JSON contract.
  const targetPaths: string[] = [];
  for (const target of resolution.targets) {
    const r = analyze(target, cwd);
    if (r !== undefined) {
      perFile.push(r);
      targetPaths.push(target.path);
    }
  }

  // The rendered tier. Without --render its seven rules stay NOT-EVALUATED and
  // are never counted as passing; with it, a browser already on this machine is
  // driven and the findings ride in under their engine.
  let renderedNote: string | undefined;
  let renderedEngine: string | undefined;
  if (args.flags["render"] === true) {
    const viewport = parseViewport(args.flags["viewport"]);
    const pass = await runRenderedPass(resolution.targets, {
      browser: typeof args.flags["browser"] === "string" ? args.flags["browser"] : undefined,
      viewport,
    });
    renderedNote = pass.notEvaluated;
    renderedEngine = pass.engine;
    const { unattributed } = mergeRenderedFindings(perFile, targetPaths, pass.byTarget);
    if (unattributed.length > 0) {
      const n = unattributed.reduce((sum, u) => sum + u.findings.length, 0);
      const where = unattributed.map((u) => u.targetPath).join(", ");
      const lost = `${n} rendered finding(s) had no per-file record and were not attributed: ${where}`;
      renderedNote = renderedNote === undefined ? lost : `${renderedNote}; ${lost}`;
    }
  }

  const all = perFile.flatMap((f) => f.findings);
  const counts = countBySeverity(all);
  const exitCode = counts.errorCount > 0 || resolution.missing.length > 0 ? 1 : 0;

  if (json) {
    return okJsonWithExit(
      CMD,
      {
        files: perFile,
        skipped: resolution.skipped,
        truncated: resolution.truncated,
        droppedNote: resolution.droppedNote,
        ...counts,
      },
      exitCode,
    );
  }

  const lines: string[] = [`${CMD}: ${describeResolution(resolution)}`];
  if (resolution.truncated) lines.push(`  ! ${resolution.droppedNote}`);
  if (renderedEngine !== undefined) lines.push(`  rendered tier: ${renderedEngine}`);
  // Never silent: a rendered pass that could not run says so and names the fix.
  if (renderedNote !== undefined) lines.push(`  rendered tier NOT-EVALUATED — ${renderedNote}`);

  for (const f of perFile) {
    const shown = hideAdvisory ? f.findings.filter((x) => x.severity !== "advisory") : f.findings;
    const notes: string[] = [];
    const sheets = splitUnresolvedSheets(f.unresolvedSheets);
    // The flag itself carries the scope, not just the sentence after it. A page
    // whose only gap is a webfont loader IS an undercount and says so — but a
    // reader who cannot tell that from a missing layout sheet at a glance learns
    // to skip the word, and then it protects nothing.
    const fontScopedOnly = sheets.fontOnly.length > 0 && sheets.strict.length === 0 && f.degraded === undefined;
    if (f.undercount) notes.push(fontScopedOnly ? "UNDERCOUNT (font-scoped)" : "UNDERCOUNT");
    if (f.degraded !== undefined) notes.push(`DEGRADED: ${f.degraded}`);
    if (f.unresolvedCount > 0) notes.push(`${f.unresolvedCount} unresolved read(s)`);
    // Named, not just counted: "3 stylesheets did not load" is actionable where a
    // bare undercount flag is not.
    //
    // And scoped, because an unscoped caveat is one the reader learns to skip: on
    // 123 real pages this fired on 27% of them and about a third of those were a
    // webfont loader and nothing else. A font sheet can cost a family name, so
    // `overused-font` may under-fire; it cannot hide a layout. An unknown host can
    // hide anything and keeps the strict wording. Both are still counted and named.
    // Hrefs come out of the artifact, so they are author-controlled and go through
    // `forTerminal`: a raw newline in an href would forge a line that reads as the
    // engine speaking, and an ESC sequence would repaint the reader's terminal.
    if (sheets.strict.length > 0) {
      notes.push(
        `${sheets.strict.length} stylesheet(s) NOT LOADED (${sheets.strict.map((s) => forTerminal(s)).join(", ")}) — findings here are a floor, not a verdict`,
      );
    }
    if (sheets.fontOnly.length > 0) {
      notes.push(
        `${sheets.fontOnly.length} font stylesheet(s) not loaded (${sheets.fontOnly.map((s) => forTerminal(s)).join(", ")}) — family facts may be missing, so overused-font may under-fire`,
      );
    }
    if (f.waived > 0) notes.push(`${f.waived} waived in-file`);
    if (f.notEvaluated.length > 0) notes.push(`${f.notEvaluated.length} rule(s) NOT-EVALUATED`);
    // A background nobody could resolve means the contrast pass was PARTIAL.
    // Silence here would let a half-checked page read as a checked one.
    if (f.notComputable > 0) notes.push(`${f.notComputable} contrast pair(s) NOT COMPUTABLE`);

    if (shown.length === 0 && notes.length === 0) continue;
    lines.push("", `${f.file}  [${f.extractor} — ${f.tier}]${notes.length > 0 ? `  (${notes.join("; ")})` : ""}`);
    // A file with nothing to report is the one case where the reader needs to know
    // what the engine SAW. Clean and blind print identically otherwise, and two
    // defects on this branch lived in exactly that gap.
    if (shown.length === 0) lines.push(`  ${describeCensus(f.census)}`);
    for (const x of shown) {
      const mark = x.severity === "error" ? "✗" : x.severity === "warning" ? "!" : "·";
      // Two elements can trip one stylesheet line — the same rule, different
      // nodes. Printing the sentence twice with no locator reads as a bug in the
      // linter; printing the node makes it the finding it actually is.
      const where = x.nodeRef !== undefined ? ` ${x.nodeRef}` : "";
      lines.push(`  ${mark} [${x.checkId}]${x.line !== undefined ? ` line ${x.line}` : ""}${where}: ${x.message}`);
      if (x.fixHint !== undefined) lines.push(`      → ${x.fixHint}`);
    }
  }

  // Summarise by REASON, not one line per file. On a real project this was 239
  // lines of "no extractor claims .ts" burying eight findings — accurate output
  // nobody scrolls past is not output. The counts stay, so nothing is hidden.
  if (resolution.skipped.length > 0) {
    const byReason = new Map<string, number>();
    for (const s of resolution.skipped) byReason.set(s.reason, (byReason.get(s.reason) ?? 0) + 1);
    lines.push("");
    for (const [reason, n] of [...byReason.entries()].sort((a, b) => b[1] - a[1])) {
      lines.push(`  skipped ${n} file(s): ${reason}`);
    }
  }
  if (resolution.missing.length > 0) lines.push(`  ✗ not found: ${quoted(resolution.missing)}`);
  if (resolution.unmatchedGlobs.length > 0) {
    lines.push(
      `  ! matched no file: ${quoted(resolution.unmatchedGlobs)} ` +
        `(folders such as node_modules and dist are skipped; the walk stops at ${MAX_DEPTH} levels or ${MAX_ENTRIES} entries)`,
    );
  }

  lines.push(
    "",
    `${counts.errorCount} error, ${counts.warningCount} warning, ${counts.advisoryCount} advisory` +
      (hideAdvisory && counts.advisoryCount > 0 ? " (advisory hidden)" : ""),
  );
  return { stdout: lines.join("\n"), exitCode };
}

export const tellLintCommand = {
  name: CMD,
  summary: "Generated-UI tells, in any language the extractor registry can read",
  hasSubcommands: false,
  help: TELL_LINT_HELP,
  run(parsed: ParsedArgs): Promise<CommandResult> {
    return runTellLint(parsed);
  },
};

/**
 * The rendered pass: drive a browser that is already installed, judge the
 * capture, and say plainly when it could not run.
 *
 * Kept apart from `analyze` because it is the only async, only impure and only
 * environment-dependent part of the command. A missing browser makes the tier
 * NOT-EVALUATED with the variable to set — never a silent pass, and never an
 * install.
 */
export async function runRenderedPass(
  targets: readonly LintTarget[],
  opts: { browser?: string; viewport?: { width: number; height: number } },
): Promise<{ byTarget: RenderedPerTarget[]; notEvaluated?: string; engine?: string }> {
  // Two independent reasons the tier cannot run, and BOTH are reported by name rather
  // than counted as clean. The runtime check exists because `WebSocket` only became a
  // Node global in 22 while this package supports >=20 — found by CI, not by a laptop.
  const runtimeBlocked = cdpUnavailableReason();
  if (runtimeBlocked !== undefined) return { byTarget: [], notEvaluated: runtimeBlocked };

  const located = locateBrowser(opts.browser);
  if (located.path === undefined) return { byTarget: [], notEvaluated: located.reason };

  const byTarget: RenderedPerTarget[] = [];
  let engine: string | undefined;
  for (const target of targets) {
    if (target.extractorId !== "html-cascade") continue;
    try {
      const capture = await capturePage({
        browserPath: located.path,
        target: target.path,
        viewport: opts.viewport,
      });
      engine = capture.engine.browser;
      // Kept with its target: a multi-page run must not report page B against page A.
      byTarget.push({ targetPath: target.path, findings: lintRendered(capture) });
    } catch (err) {
      // A browser or protocol failure mid-run must not take the whole command down and
      // must not read as a clean page. Report the tier NOT-EVALUATED, naming the cause.
      // Captures already taken keep their attribution rather than being discarded.
      return { byTarget, notEvaluated: `rendered capture failed: ${(err as Error).message}` };
    }
  }
  return { byTarget, engine };
}

/** `--viewport 390x844` → a size, or undefined when unparseable. */
function parseViewport(raw: unknown): { width: number; height: number } | undefined {
  if (typeof raw !== "string") return undefined;
  const m = /^(\d+)x(\d+)$/.exec(raw.trim());
  if (m === null) return undefined;
  return { width: Number.parseInt(m[1] as string, 10), height: Number.parseInt(m[2] as string, 10) };
}
