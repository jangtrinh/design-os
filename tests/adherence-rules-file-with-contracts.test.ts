/**
 * A design system may keep its own contracts (screen contracts, slot budgets, token bans in its own
 * vocabulary) in `design/rules/_adherence.rules.json`, with no `rules` list because nothing was promoted.
 * That is zero promoted rules: every command that reads the file works, the gate names the sections it
 * does not enforce, and a promotion adds to the file without dropping what the project wrote there.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";

import { AdherenceRuleError, loadAdherenceRules, parseAdherenceRules } from "../src/core/adherence-rules.js";
import { GATE_FAMILIES } from "../src/core/gate.js";
import { acceptProposal } from "../src/core/negative-space-proposals.js";
import { readRuleNodes } from "../src/core/ontology/source-rules.js";
import { capture } from "./helpers/cli-capture.js";

const CONTRACTS = {
  version: "1.0.0",
  generatorSourceHash: "sha256-abc",
  tokenBans: { forbiddenFontFamilies: ["Roboto"], forbiddenHexes: [{ hex: "#6750A4", reason: "vendor default" }] },
  slotBudgets: { primaryCta: { maxChars: 18 } },
  screenContracts: { "Screen/Home": { userGoal: "Tìm lại việc đang làm", states: ["empty", "loading"] } },
};
const SECTIONS = "tokenBans, slotBudgets, screenContracts";
const TOKENS = { fontFamily: { sans: { $type: "fontFamily", $value: ["Inter", "sans-serif"] } }, colors: { brand: { $type: "color", $value: "#3b82f6" } } };
const NS_01 = { id: "NS-01", kind: "token-ban", severity: "error", message: "no mono in UI", source: "harvest", tokens: ["font-mono"] };
const page = (body: string): string =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>T</title></head><body><main><h1>T</h1>${body}</main></body></html>`;

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "adherence-contracts-")); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });
const put = (rel: string, body: unknown): string => {
  const p = join(dir, rel);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, typeof body === "string" ? body : JSON.stringify(body), "utf8");
  return p;
};
const RULES = "design/rules/_adherence.rules.json";
const PROPOSED = "design/rules/_adherence.proposed.json";
interface GateData { families: Record<string, { findings: { checkId: string }[] }>; skipped: string[] }
const gate = (file: string): GateData => (JSON.parse(capture(["gate", file, "--dir", dir, "--json"]).out) as { data: GateData }).data;

describe("a binding rules file that holds contracts and no rules list", () => {
  it("does not stop the gate: every family runs, and the sections it does not enforce are named", () => {
    put(RULES, CONTRACTS);
    put("design/design.tokens.json", TOKENS);
    const file = put("p.html", page("<p>Body</p>"));
    const g = gate(file);
    expect(Object.keys(g.families).sort()).toEqual([...GATE_FAMILIES].sort());
    const notice = g.skipped.filter((s) => s.startsWith("ds-usage/rules-file:"));
    expect(notice).toHaveLength(1);
    expect(notice[0]).toContain(join(dir, RULES));
    expect(notice[0]).toContain("no 'rules' list");
    expect(notice[0]).toContain(SECTIONS);
    expect(capture(["gate", file, "--dir", dir]).out).toContain("skipped ds-usage/rules-file:");
  });

  it("with no token file either, the family's skip reason names the sections", () => {
    put(RULES, CONTRACTS);
    const reason = gate(put("p.html", page("<p>Body</p>"))).skipped.find((s) => s.startsWith("ds-usage:")) ?? "";
    expect(reason).toContain("no token file");
    expect(reason).toContain(SECTIONS);
  });

  it("gate coverage says the same, in text and in JSON, and reports no unreadable input", () => {
    put(RULES, CONTRACTS);
    put("design/design.tokens.json", TOKENS);
    const text = capture(["gate", "coverage", "--dir", dir]).out;
    expect(text).toContain(SECTIONS);
    expect(text).not.toContain("inputs unreadable");
    const data = (JSON.parse(capture(["gate", "coverage", "--dir", dir, "--json"]).out) as { data: Record<string, unknown> }).data;
    expect(data["dsUsageNotEnforced"]).toContain(SECTIONS);
    expect(data["families"]).toMatchObject({ "ds-usage": { total: 4, active: 4 } });
  });

  it("the ontology reads zero adherence rules from it and says why", () => {
    put(RULES, CONTRACTS);
    const r = readRuleNodes(dir);
    expect(r.nodes).toEqual([]);
    expect(r.report.note).toContain("adherence: no 'rules' list in design/rules/_adherence.rules.json");
  });

  it("the ontology says 'no promoted rule file' only when the file is absent", () => {
    expect(readRuleNodes(dir).report.note).toContain("adherence: no promoted rule file");
    put(RULES, { ...CONTRACTS, rules: [] });
    expect(readRuleNodes(dir).report.note).toContain("adherence: 0 promoted");
  });

  it("ds soul check does not call it unreadable", () => {
    put(RULES, CONTRACTS);
    put("design/soul.md", "---\nstatus: ratified\n---\n\n# Soul\n\n## Never\n\n- No purple.\n\n## Always\n\n- Real photos.\n\n## Voice\n\n- Plain.\n");
    expect(capture(["ds", "soul", "check", "--dir", dir]).out).not.toContain("soul-rules-unreadable");
  });
});

describe("promoting a rule into a file that holds contracts", () => {
  it("adds the rule and keeps every other key; the gate enforces the rule and still names the sections", () => {
    put(RULES, CONTRACTS);
    put(PROPOSED, { rules: [NS_01] });
    put("design/design.tokens.json", TOKENS);
    expect(capture(["ds", "harvest-bans", "--accept", "NS-01", "--dir", dir]).code).toBe(0);
    expect(JSON.parse(readFileSync(join(dir, RULES), "utf8"))).toEqual({ ...CONTRACTS, rules: [NS_01] });
    const g = gate(put("p.html", page(`<p class="font-mono">Body</p>`)));
    expect(g.families["ds-usage"]?.findings.map((f) => f.checkId)).toContain("token-ban/NS-01");
    const notice = g.skipped.find((s) => s.startsWith("ds-usage/rules-file:")) ?? "";
    expect(notice).toContain(SECTIONS);
    expect(notice).not.toContain("no 'rules' list");
  });

  it("a failed second write puts the original file back byte for byte", () => {
    const before = `${JSON.stringify(CONTRACTS, null, 4)}\n`;
    put(RULES, before);
    put(PROPOSED, { rules: [NS_01] });
    const write = (path: string, text: string): void => {
      if (path.endsWith("_adherence.proposed.json")) throw new Error("disk full");
      writeFileSync(path, text, "utf8");
    };
    expect(() => acceptProposal(join(dir, "design"), "NS-01", { write })).toThrow("disk full");
    expect(readFileSync(join(dir, RULES), "utf8")).toBe(before);
  });
});

describe("what still counts as a broken file or a visible gap", () => {
  it("a misspelled 'rules' key is named, so a dropped list is never a silent pass", () => {
    put(RULES, { rule: [NS_01] });
    put("design/design.tokens.json", TOKENS);
    const notice = gate(put("p.html", page("<p>Body</p>"))).skipped.find((s) => s.startsWith("ds-usage/rules-file:")) ?? "";
    expect(notice).toContain("no 'rules' list");
    expect(notice).toContain("not enforced: rule.");
  });

  it("a file with a rules list and no other section has no notice; plain metadata is not a section", () => {
    put(RULES, { version: "1", rules: [NS_01] });
    expect(loadAdherenceRules(join(dir, "design")).notEnforced).toBeUndefined();
  });

  it("the proposed file must have the list: only the harvest writes it, and it rewrites the whole file", () => {
    let error: unknown;
    try { parseAdherenceRules(JSON.stringify(CONTRACTS), "p.json", "proposed"); } catch (e) { error = e; }
    expect(error).toBeInstanceOf(AdherenceRuleError);
    expect((error as AdherenceRuleError).code).toBe("ADHERENCE_BAD_FIELD");
  });
});
