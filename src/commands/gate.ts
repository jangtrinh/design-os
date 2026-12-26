/**
 * `ui gate <file.html>` — the composed floor judge. One call runs every linter
 * family plus the autofix dry-run cleanliness check, so a workflow's quality
 * gate is a single line that cannot drift from its siblings. Read-only.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { errJson, errText, okJsonWithExit } from "../core/output.js";
import type { CommandResult } from "../core/output.js";
import type { ParsedArgs } from "../core/cli-args.js";
import { runGate, gateCoverage, GATE_FAMILIES } from "../core/gate.js";
import type { GateFamily, GateOptions, GateResult } from "../core/gate.js";
import { countBySeverity } from "../core/finding-schema.js";
import { loadTokenHexes } from "./taste-lint.js";
import { inlineLinkedCss } from "../core/html-css-loader.js";
import { DSError, tryDiscoverDesignSystem } from "../core/design-system.js";
import { dsUsageCoverageContext, dsUsageDesignDir, dsUsageSkipReason, loadDsUsageGateInput, resolveDsUsageTokens } from "../core/ds-usage-gate.js";
import { withOutcome, lintOutcomeData } from "../core/memory-autorecord.js";
import { autoScoreTokenCoverage, scoreTokenCoverage } from "../core/token-coverage-io.js";
import type { TokenCoverageSource } from "../core/token-coverage-io.js";
import type { TokenCoverageResult } from "../core/token-coverage.js";
import { DEFAULT_TOKEN_COVERAGE_FLOOR } from "./token-coverage.js";
import { setFamilyAccentContext } from "../core/tell-rules-color.js";
import { hexToOKLCH } from "../core/color-convert.js";
import { applyOriginVerdict } from "../core/gate-origin-verdict.js";
import type { LabelledFinding, OriginSummary } from "../core/gate-origin-verdict.js";
import { originSummaryLines, parseOriginFlags } from "./gate-origin-flags.js";

const CMD = "gate";

export const GATE_HELP = `ui gate — composed floor judge (every linter family, one verdict)

Usage:
  ui gate <file.html> [--tokens <f>] [--dir <project>] [--family <slug>] [--skip <family>:<reason>[,...]]
          [--origin] [--src <paths>] [--kit <paths>] [--baseline <f> | --write-baseline <f>] [--json]
  ui gate coverage [--dir <project>] [--json]

Runs, in one call:
  layout    ui validate-layout   (structure + mobile + hover floors)
  a11y      ui a11y-lint         (Tier-1 WCAG floors)
  taste     ui taste-lint        (rubric machine floors; --tokens enables raw-hex)
  tell      ui tell-lint         (generated-UI tells; mostly advisory)
  content   ui content-lint      (UX-writing floors)
  ds-usage  ui ds-usage-lint     (hardcoded colour, ghost tokens, off-system fonts; plus the promoted
                                  token-ban rules of design/rules/_adherence.rules.json). Runs when
                                  the project's token file is known (--tokens, or the --dir /
                                  design-dir contract) or a promoted rules file exists; otherwise it
                                  is skipped with a printed reason, never passed silently. Other
                                  sections of the rules file are listed as not enforced.
  autofix   DRY-RUN cleanliness  (pending repairs = error "autofix-not-clean")

Plus, when a token file is auto-detected for the project (design-dir contract,
then brand/design/design.tokens.json): a REQUIRED \`ui token-coverage\` check —
does the page style with the project's own tokens? Default floor 0.8,
configurable with --token-coverage-floor. Absent a design system, this check
does not run (nothing to grade against). A design system that IS found but
whose token file is missing or unparsable fails the gate with
token-coverage/tokens-not-readable — never a silent weakening of a check that
COULD run. The JSON result's tokenCoverageSource says where the tokens came
from: {origin: "flag" | "auto" | "none", path?, error?}.

\`ui gate coverage\` lists every check the gate can run (the same catalog its
families are test-paired against) with per-project activity — the evidence a
router derives tractability from, never stale as floors ship.

The gate never rewrites the file — run \`ui autofix --write\` first, then gate.
A skipped family requires a reason and is reported in the result, so partial
gating is a declared decision, never a silent absence.

Options:
  --tokens <f>  DS token file; enables the taste Consistency raw-hex check, the ds-usage family AND
                grades the required token-coverage check against THIS file
                (PR-FU3-r2 A5 — never the repo's own auto-detected tokens)
  --family <slug>  Apply that persona family's \`gate_policy\` from
                knowledge/personas/families.json — a policy of "error" upgrades
                a check's default severity for this run, "exempt" drops it.
                Also legitimizes the family's declared \`color.accent\` hue for
                \`ai-color-palette\` (PR-FU5b A1): a hit within ±15° of it is
                reported as "family accent (<slug>)", not a generic AI tell.
                Absent --family, a token file with a top-level "persona"
                field naming a slug applies that family automatically.
  --dir <project>  Where to look for the design system when --tokens is absent
                (default: the file's folder). In \`gate coverage\` mode: default cwd.
  --skip <s>    Comma-separated <family>:<reason> pairs, e.g.
                --skip "layout: embeddable fragment,content: mirror evidence"
  --token-coverage-floor <n>  Minimum ui token-coverage score before the gate
                fails (default: 0.8; only applies when a token file is found)
  --origin      Label every finding authored / kit / framework / tool and fail only on
                AUTHORED errors. Framework = a custom property a framework emits by itself
                (Tailwind --tw-*, --spacing, --text-*, …; Radix --radix-*), or anything
                declared by a package the --src files import from node_modules (followed
                automatically). Kit = named only in the --kit sources. Tool = the
                autofixer's raw-HTML convention (img-onerror). Everything else — including anything the
                tool cannot attribute — is authored, so attribution never hides debt.
                Non-authored findings are still counted and printed as a roll-up.
  --src <paths> Comma-separated authored source files/folders (kit paths inside are
                excluded). A subject found here is authored, whatever it looks like.
  --kit <paths> Comma-separated UNMODIFIED kit source files/folders. Needs --src (a kit
                class an author also uses must stay authored). Implies --origin.
  --baseline <f>        Accepted findings (from --write-baseline): matching findings are
                        labelled "baselined" and do not fail the gate; new ones do.
  --write-baseline <f>  Write every current error/warning to <f> as the baseline, then
                        judge against it (so this run passes on findings, not on coverage).
  --json        Emit a JSON envelope instead of human-readable output

Body findings of a page whose whole body sits on one line (a captured app,
\`page.content()\`) are localised: each carries the element's nodeRef selector
and its original line.

Exit codes:
  0  No COUNTED error-severity finding in any run family (warnings allowed), and
     token-coverage (when it ran) is at or above its floor. Counted = not baselined,
     and with --origin also authored.
  1  Any counted error-severity finding, pending autofix repairs, token-coverage below
     its floor, or a user/file error

Error codes:
  BAD_ARG        Missing <file.html>, unknown --skip family, a skip without a
                 reason, or --token-coverage-floor not a number in [0,1]
  TOKENS_NOT_READABLE  --tokens path missing/unparsable — refused rather than silently weaker
  FAMILY_NOT_FOUND     --family names a slug not in knowledge/personas/families.json,
                       or that file cannot be found/parsed
  BAD_BASELINE   --baseline is missing, unparsable, or not a ui gate baseline
  FILE_NOT_FOUND The input file does not exist
  READ_ERROR     The input file cannot be read
`;

/**
 * knowledge/personas/families.json is a kernel asset (like the persona index
 * persona-loader.ts resolves the same way) — it ships beside this module, not
 * inside whatever project's HTML is being gated. Walk up from THIS module's
 * own location (dist/cli.js after bundling; src/commands/gate.ts in dev/test)
 * so both layouts resolve it, never from the target file's directory.
 */
function resolveFamiliesFile(): string | undefined {
  let cur = dirname(fileURLToPath(import.meta.url));
  for (let level = 0; level < 6; level++) {
    const p = join(cur, "knowledge", "personas", "families.json");
    if (existsSync(p)) return p;
    const parent = dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  return undefined;
}

/** A top-level "persona" string field on a --tokens file names its family
 * (PR-FU3-r2 A8's auto-detect path), tolerantly — never throws. */
function readPersonaField(tokensPath: string): string | undefined {
  try {
    const doc = JSON.parse(readFileSync(tokensPath, "utf8")) as Record<string, unknown>;
    return typeof doc["persona"] === "string" ? doc["persona"] : undefined;
  } catch {
    return undefined;
  }
}

interface FamilyRecord {
  slug: string;
  gate_policy?: Record<string, string>;
  starting_tokens?: { tokens?: { color?: { accent?: { $value?: unknown } } } };
}

/**
 * A family's declared `color.accent.$value` hex, or undefined when absent/malformed
 * (`accent: "optional"` families carry none — silently no legitimacy context, never
 * an error, since --family without an accent is a normal, supported case).
 */
function familyAccentHueDeg(fam: FamilyRecord): number | undefined {
  const hex = fam.starting_tokens?.tokens?.color?.accent?.$value;
  if (typeof hex !== "string") return undefined;
  try {
    return hexToOKLCH(hex).h;
  } catch {
    return undefined;
  }
}

/**
 * Apply a family's `gate_policy` to an already-run GateResult: "error"
 * upgrades a check's severity for THIS run only; "exempt" drops the finding
 * entirely. Every count is recomputed from the mutated findings — never
 * derived by subtraction (finding-schema.ts's own rule) — so a family
 * without --family stays byte-identical to today's default severity (A8).
 */
function applyGatePolicy(result: GateResult, policy: Record<string, string>): GateResult {
  const families: GateResult["families"] = { ...result.families };
  for (const fam of GATE_FAMILIES) {
    const r = families[fam];
    if (r === undefined) continue;
    const findings = r.findings.flatMap((f) => {
      const action = policy[f.checkId];
      if (action === "exempt") return [];
      if (action === "error" && f.severity !== "error") return [{ ...f, severity: "error" as const }];
      return [f];
    });
    families[fam] = { ...r, ...countBySeverity(findings), findings };
  }
  let errorCount = 0, warningCount = 0, advisoryCount = 0;
  for (const fam of GATE_FAMILIES) {
    const r = families[fam];
    if (r === undefined) continue;
    errorCount += r.errorCount;
    warningCount += r.warningCount;
    advisoryCount += r.advisoryCount;
  }
  return { ...result, families, errorCount, warningCount, advisoryCount, pass: errorCount === 0 };
}

/** Parse "--skip fam: reason, fam2: reason2" into the options map, or an error string. */
function parseSkip(raw: string): GateOptions["skip"] | string {
  const out: NonNullable<GateOptions["skip"]> = {};
  for (const part of raw.split(",")) {
    const idx = part.indexOf(":");
    const fam = (idx === -1 ? part : part.slice(0, idx)).trim() as GateFamily;
    const reason = idx === -1 ? "" : part.slice(idx + 1).trim();
    if (!GATE_FAMILIES.includes(fam)) return `unknown gate family '${fam}' (families: ${GATE_FAMILIES.join(", ")})`;
    if (reason === "") return `--skip ${fam} needs a reason ("${fam}: <why>") — a silent skip is the failure mode this command exists to end`;
    out[fam] = reason;
  }
  return out;
}

export const gateCommand = {
  name: CMD,
  summary: "Composed floor judge — every linter family plus autofix dry-run, one verdict",
  hasSubcommands: false,
  help: GATE_HELP,

  run(parsed: ParsedArgs): CommandResult {
    const useJson = parsed.json;
    // `--origin` is a bare flag; `ui gate --origin page.html` must not swallow the file as its value.
    const originValue = parsed.flags["origin"];
    const file = parsed.positionals[0] ?? (typeof originValue === "string" ? originValue : undefined);
    if (file === "coverage") {
      const dir = typeof parsed.flags["dir"] === "string" ? (parsed.flags["dir"] as string) : process.cwd();
      // Resolve the DS the way every DS command does (walks up to .git) — a
      // flat join would report "no tokens" from any subdirectory of a real
      // project and silently deactivate the tokens-gated check.
      const ds = tryDiscoverDesignSystem(dir);
      // The ds-usage inputs are read by the helper `ui gate` uses, so coverage cannot claim a check the run skips.
      const dsUsageContext = dsUsageCoverageContext(resolve(dir));
      const project = {
        tokensPresent: existsSync(ds !== undefined ? ds.tokens : join(dir, "design", "design.tokens.json")),
        dsUsageTokensPresent: dsUsageContext.tokensPresent,
        dsPresent: ds !== undefined,
        ...(dsUsageContext.fontTokenPresent !== undefined && { fontTokenPresent: dsUsageContext.fontTokenPresent }),
        promotedRules: dsUsageContext.promotedRules,
      };
      const cov = gateCoverage(project);
      if (useJson) {
        return okJsonWithExit(CMD, {
          ...cov,
          ...(dsUsageContext.error !== undefined && { dsUsageError: dsUsageContext.error }),
          ...(dsUsageContext.notEnforced !== undefined && { dsUsageNotEnforced: dsUsageContext.notEnforced }),
        }, 0);
      }
      const lines = [
        `gate coverage — ${cov.checks.filter((c) => c.active).length}/${cov.checks.length} checks active (tokens: ${project.tokensPresent ? "present" : "absent"}, ds: ${project.dsPresent ? "present" : "absent"})`,
        ...GATE_FAMILIES.map((f) => `  ${f}: ${cov.families[f].active}/${cov.families[f].total} active`),
        ...cov.extra.map((x) => `  also: ${x}`),
        ...(dsUsageContext.error !== undefined ? [`  ds-usage inputs unreadable, so the family does not run: ${dsUsageContext.error}`] : []),
        ...(dsUsageContext.notEnforced !== undefined ? [`  ds-usage/rules-file: ${dsUsageContext.notEnforced}`] : []),
        ...cov.checks.filter((c) => !c.active).map((c) => `  inactive: ${c.id} (requires ${c.requires})`),
        ...cov.checks.filter((c) => c.inactiveReason !== undefined).map((c) => `  inactive: ${c.id} (${c.inactiveReason})`),
      ];
      return { exitCode: 0, stdout: lines.join("\n") + "\n" };
    }
    if (file === undefined) {
      const msg = "ui gate requires <file.html>";
      return useJson ? errJson(CMD, "BAD_ARG", msg) : errText(`ui: ${msg}\n`);
    }
    let html: string;
    try {
      html = readFileSync(file, "utf8");
    } catch (e) {
      const isNotFound = e instanceof Error && "code" in e && (e as NodeJS.ErrnoException).code === "ENOENT";
      const code = isNotFound ? "FILE_NOT_FOUND" : "READ_ERROR";
      const msg = isNotFound ? `file not found: '${file}'` : `cannot read '${file}': ${e instanceof Error ? e.message : String(e)}`;
      return useJson ? errJson(CMD, code, msg) : errText(`ui: ${msg}\n`);
    }
    // A1: judge the union of inline + LOCAL linked CSS exactly as if inlined;
    // an unreadable linked stylesheet is an error finding, never silence —
    // every family below reads `html` post-inlining, so a violation living
    // only in a linked stylesheet is no longer invisible to the gate.
    const loaded = inlineLinkedCss(file, html);
    html = loaded.html;

    const skipFlag = parsed.flags["skip"];
    let skip: GateOptions["skip"];
    if (typeof skipFlag === "string") {
      const parsedSkip = parseSkip(skipFlag);
      if (typeof parsedSkip === "string") {
        return useJson ? errJson(CMD, "BAD_ARG", parsedSkip) : errText(`ui: ${parsedSkip}\n`);
      }
      skip = parsedSkip;
    }
    // A project folder that is not there would silently read as "no design system": refuse it instead.
    const dirFlag = parsed.flags["dir"];
    if (typeof dirFlag === "string" && !existsSync(dirFlag)) {
      const msg = `--dir '${dirFlag}' does not exist — pass the project folder that holds design/`;
      return useJson ? errJson(CMD, "BAD_ARG", msg) : errText(`ui: ${msg}\n`);
    }
    const originFlags = parseOriginFlags(parsed);
    if (typeof originFlags === "string") return useJson ? errJson(CMD, "BAD_ARG", originFlags) : errText(`ui: ${originFlags}\n`);

    const tokensFlag = parsed.flags["tokens"];
    let knownHexes: Set<string> | undefined;
    if (typeof tokensFlag === "string") {
      knownHexes = loadTokenHexes(tokensFlag);
      // Fail LOUD: taste-lint tolerates a missing token file (optional context),
      // but on the mandatory gate line a typo'd path would silently disable the
      // raw-hex Consistency check — a quieter gate that looks like a passing one.
      if (knownHexes === undefined) {
        const msg = `--tokens '${tokensFlag}' is not a readable token file (missing, unparsable, or holds no color tokens) — fix the path or drop the flag; a gate must never weaken silently`;
        return useJson ? errJson(CMD, "TOKENS_NOT_READABLE", msg) : errText(`ui: ${msg}\n`);
      }
    }

    const tcFloorFlag = parsed.flags["token-coverage-floor"];
    let tokenCoverageFloor = DEFAULT_TOKEN_COVERAGE_FLOOR;
    if (typeof tcFloorFlag === "string") {
      const n = Number(tcFloorFlag);
      if (!Number.isFinite(n) || n < 0 || n > 1) {
        const msg = `--token-coverage-floor must be a number in [0,1], got '${tcFloorFlag}'`;
        return useJson ? errJson(CMD, "BAD_ARG", msg) : errText(`ui: ${msg}\n`);
      }
      tokenCoverageFloor = n;
    }

    // A5: an EXPLICIT --tokens value grades coverage against THAT file, never
    // the repo's own auto-detected tokens (today's bug: the same page scored
    // 0.419 either way). Absent --tokens, fall back to auto-detection (A2) —
    // absent one, there is nothing to grade against, a declared "did not run"
    // (below), never a check pretending to pass. A bad --tokens path is the
    // caller's job to fail loud, matching the raw-hex check just above.
    let tokenCoverage: TokenCoverageResult | undefined;
    let tokenCoverageSource: TokenCoverageSource;
    if (typeof tokensFlag === "string") {
      tokenCoverageSource = { origin: "flag", path: tokensFlag };
      try {
        tokenCoverage = scoreTokenCoverage(file, html, tokensFlag);
      } catch (e) {
        const msg = `--tokens '${tokensFlag}' is not a scorable token file for token-coverage: ${e instanceof Error ? e.message : String(e)}`;
        return useJson ? errJson(CMD, "TOKENS_NOT_READABLE", msg) : errText(`ui: ${msg}\n`);
      }
    } else {
      const auto = autoScoreTokenCoverage(file, html, typeof dirFlag === "string" ? resolve(dirFlag) : undefined);
      tokenCoverage = auto.coverage;
      tokenCoverageSource = auto.source;
    }
    // A detected design system whose tokens cannot be scored is a failed check, not an absent one.
    const tokensUnreadable = tokenCoverageSource.error !== undefined;
    const tokenCoverageFails = tokenCoverage !== undefined && tokenCoverage.overall.coverage < tokenCoverageFloor;

    // ds-usage family input. Tokens: the explicit --tokens file, else the auto-detected one when it is
    // readable (an unreadable one already fails the gate above). Promoted rules: the project's
    // design/rules/_adherence.rules.json, found from --dir or from the page's folder like the design
    // system itself. They are the project's binding law, independent of which token file grades colour.
    const projectStart = typeof dirFlag === "string" ? resolve(dirFlag) : dirname(resolve(file));
    const tokensForDsUsage = resolveDsUsageTokens({
      tokensFlag: typeof tokensFlag === "string" ? tokensFlag : undefined,
      projectStart,
      autoUnreadable: tokensUnreadable,
    });
    let dsUsage: GateOptions["dsUsage"];
    try {
      dsUsage = loadDsUsageGateInput({ tokensPath: tokensForDsUsage, designDir: dsUsageDesignDir(projectStart) });
    } catch (e) {
      const code = e instanceof DSError ? e.code : "TOKENS_NOT_READABLE";
      const msg = `the ds-usage family could not load its inputs: ${e instanceof Error ? e.message : String(e)}`;
      return useJson ? errJson(CMD, code, msg) : errText(`ui: ${msg}\n`);
    }

    // A detected token file that cannot be read already fails the gate (token-coverage/tokens-not-readable).
    // The family's skip line must say THAT, not "no design.tokens.json": the file is there, it is broken.
    if (dsUsage === undefined) {
      skip = { ...skip, "ds-usage": skip?.["ds-usage"] ?? (tokensUnreadable
        ? "the project's token file is unreadable (see token-coverage/tokens-not-readable), so there is nothing to judge against"
        : dsUsageSkipReason(projectStart)) };
    }

    // A8: --family <slug> (or a top-level "persona" field on --tokens) applies
    // that family's gate_policy from knowledge/personas/families.json. Absent
    // both, a check's default severity stands untouched.
    const familyFlag = parsed.flags["family"];
    let familySlug: string | undefined = typeof familyFlag === "string" ? familyFlag : undefined;
    if (familySlug === undefined && typeof tokensFlag === "string") {
      familySlug = readPersonaField(tokensFlag);
    }
    let familyPolicy: Record<string, string> | undefined;
    let familyAccentHue: number | undefined;
    if (familySlug !== undefined) {
      const familiesPath = resolveFamiliesFile();
      if (familiesPath === undefined) {
        const msg = `--family '${familySlug}' given but knowledge/personas/families.json could not be found from '${file}'`;
        return useJson ? errJson(CMD, "FAMILY_NOT_FOUND", msg) : errText(`ui: ${msg}\n`);
      }
      let doc: { families?: FamilyRecord[] };
      try {
        doc = JSON.parse(readFileSync(familiesPath, "utf8")) as { families?: FamilyRecord[] };
      } catch (e) {
        const msg = `'${familiesPath}' is not readable/parsable JSON: ${e instanceof Error ? e.message : String(e)}`;
        return useJson ? errJson(CMD, "FAMILY_NOT_FOUND", msg) : errText(`ui: ${msg}\n`);
      }
      const fam = (doc.families ?? []).find((f) => f.slug === familySlug);
      if (fam === undefined) {
        const msg = `--family '${familySlug}' is not a family slug in '${familiesPath}'`;
        return useJson ? errJson(CMD, "FAMILY_NOT_FOUND", msg) : errText(`ui: ${msg}\n`);
      }
      familyPolicy = fam.gate_policy ?? {};
      familyAccentHue = familyAccentHueDeg(fam);
    }

    // A1 (PR-FU5b): the family's declared accent hue, if any, legitimizes a
    // matching `ai-color-palette` hit for THIS run only — set immediately
    // before the tell family runs inside runGate and cleared right after, so
    // no state survives a throw or leaks into an unrelated call.
    setFamilyAccentContext(
      familySlug !== undefined && familyAccentHue !== undefined ? { slug: familySlug, hueDeg: familyAccentHue } : undefined,
    );
    let result: GateResult;
    try {
      result = runGate(html, { knownHexes, skip, dsUsage });
    } finally {
      setFamilyAccentContext(undefined);
    }
    if (familyPolicy !== undefined) result = applyGatePolicy(result, familyPolicy);
    let originSummary: OriginSummary | undefined;
    if (originFlags.originMode || originFlags.baselinePath !== undefined || originFlags.writeBaselinePath !== undefined) {
      try {
        ({ result, summary: originSummary } = applyOriginVerdict(result, { ...originFlags, html, file }));
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        return useJson ? errJson(CMD, "BAD_BASELINE", msg) : errText(`ui: ${msg}\n`);
      }
    }
    const familiesPass = originSummary !== undefined ? originSummary.countedErrors === 0 : result.pass;
    result.errorCount += loaded.errors.length + (tokensUnreadable ? 1 : 0);
    const pass = familiesPass && loaded.errors.length === 0 && !tokenCoverageFails && !tokensUnreadable;
    const exitCode = pass ? 0 : 1;

    const lines: string[] = [`gate: ${file} — ${result.errorCount} error(s), ${result.warningCount} warning(s)${originSummary !== undefined ? ` — ${originSummary.countedErrors} counted` : ""}${pass ? " — PASS" : ""}`];
    if (originSummary !== undefined) lines.push(...originSummaryLines(originSummary));
    for (const e of loaded.errors) lines.push(`  ✗ [${e.checkId}]: ${e.message}`);
    if (tokensUnreadable) {
      lines.push(`  ✗ [token-coverage/tokens-not-readable]: ${tokenCoverageSource.path ?? "the token file"} — ${tokenCoverageSource.error ?? ""}`);
    }
    if (tokenCoverage !== undefined) {
      const pct = Math.round(tokenCoverage.overall.coverage * 100);
      lines.push(`  token-coverage: ${pct}% (floor ${Math.round(tokenCoverageFloor * 100)}%)${tokenCoverageFails ? " — FAIL" : ""}`);
    }
    for (const fam of GATE_FAMILIES) {
      const r = result.families[fam];
      if (r === undefined) continue;
      if (r.findings.length === 0) { lines.push(`  ${fam}: clean`); continue; }
      lines.push(`  ${fam}: ${r.errorCount} error(s), ${r.warningCount} warning(s)`);
      for (const f of r.findings as LabelledFinding[]) {
        // In origin mode the per-finding list is the authored, un-baselined work; the rest is the roll-up above.
        if (originSummary?.mode === "authored" && (f.origin !== "authored" || f.baselined === true)) continue;
        const tag = f.baselined === true ? " (baselined)" : "";
        const where = `${f.line !== undefined ? ` line ${f.line}` : ""}${f.nodeRef !== undefined ? ` ${f.nodeRef}` : ""}`;
        lines.push(`    ${f.severity === "error" ? "✗" : "!"} [${f.checkId}]${where}${tag}: ${f.message}`);
      }
    }
    for (const fam of GATE_FAMILIES) for (const n of result.families[fam]?.notes ?? []) lines.push(`  note ${fam}: ${n}`);
    for (const s of result.skipped) lines.push(`  skipped ${s}`);
    // A family that RAN but read only part of the artifact. Printed beside the
    // skips because a partial verdict and an absent one are both "not a clean bill".
    for (const s of result.partial) lines.push(`  PARTIAL ${s}`);

    // The unreadable-tokens failure as a real finding, so JSON consumers and the outcome record see it too.
    const tokenCoverageFindings = tokensUnreadable
      ? [{
        family: "token-coverage", checkId: "token-coverage/tokens-not-readable", severity: "error" as const,
        message: `${tokenCoverageSource.path ?? "the token file"} — ${tokenCoverageSource.error ?? ""}`,
        actual: tokenCoverageSource.path, fixHint: "fix the project's token file",
      }]
      : [];
    const data = { file, ...result, pass, ...(originSummary !== undefined && { origin: originSummary }), tokenCoverage, tokenCoverageSource, tokenCoverageFindings, tokenCoverageFloor, linkedCssErrors: loaded.errors };
    const out = useJson ? okJsonWithExit(CMD, data, exitCode) : { exitCode, stdout: lines.join("\n") + "\n" };
    return withOutcome(out, parsed, { type: "lint_run", actor: "ui gate", projectDir: file, data: lintOutcomeData("gate", file, { findings: [...Object.values(result.families).flatMap((r) => r.findings), ...tokenCoverageFindings], errorCount: result.errorCount, warningCount: result.warningCount }) });
  },
};
