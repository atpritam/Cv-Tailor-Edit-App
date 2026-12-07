import assert from "node:assert/strict";
import { test } from "node:test";
import { verifyResumeIntegrity as verify } from "../lib/resume-integrity.ts";
import dataset from "./fixtures/integrity-evaluation.json" with { type: "json" };

const categories = ["skill", "metric", "duration"];
const statuses = ["supported", "unverified", "potential_conflict"];
const warning = (status) => statuses.slice(1).includes(status);

function score(gold, findings) {
  const unmatched = new Set(findings);
  const rows = gold.map((claim) => {
    const finding = [...unmatched].find(({ category, claim: extracted }) =>
      category === claim.category && extracted.scope === claim.scope?.[0] &&
      extracted.matchStart >= claim.start && extracted.matchEnd <= claim.end);
    unmatched.delete(finding);
    const expectedEvidence = claim.scope?.[1];
    const scopeCorrect = !!finding && (expectedEvidence
      ? finding.evidence.length > 0 && finding.evidence.every(({ scope }) => scope === claim.scope[0])
      : finding.evidence.length === 0);
    return { category: claim.category, claim, finding, scopeCorrect };
  });
  return rows.concat([...unmatched].map((finding) => ({ category: finding.category, finding })));
}

function summarize(rows) {
  const counts = { TP: 0, FP: 0, FN: 0, TN: 0, gold: 0, extracted: 0, exact: 0, scoped: 0, correctScope: 0 };
  for (const { claim, finding, scopeCorrect } of rows) {
    const expected = warning(claim?.status), actual = warning(finding?.status);
    if (actual) counts[expected ? "TP" : "FP"]++;
    else if (expected) counts.FN++;
    else if (claim) counts.TN++;
    if (!claim) continue;
    counts.gold++;
    counts.extracted += Number(!!finding);
    counts.exact += Number(finding?.status === claim.status);
    counts.scoped += Number(!!claim.scope);
    counts.correctScope += Number(!!claim.scope && scopeCorrect);
  }
  const { TP, FP, FN, gold, extracted, exact, scoped, correctScope } = counts;
  const rate = (count, total) => total ? `${(100 * count / total).toFixed(1)}%` : "N/A";
  return { ...counts, precision: rate(TP, TP + FP), recall: rate(TP, TP + FN), F1: rate(2 * TP, 2 * TP + FP + FN),
    exactStatus: rate(exact, gold), coverage: rate(extracted, gold), evidenceScope: rate(correctScope, scoped) };
}

function readClaims({ tailored, claims }) {
  const lines = tailored.split("\n");
  const gold = claims.map(([category, line, anchor, status, scope]) => {
    assert.ok(categories.includes(category) && statuses.includes(status));
    const text = lines[line - 1];
    assert.ok(anchor.length && text?.includes(anchor), `Missing anchor: ${anchor}`);
    const offset = text.indexOf(anchor);
    assert.equal(offset, text.lastIndexOf(anchor), `Ambiguous anchor: ${anchor}`);
    const start = lines.slice(0, line - 1).join("\n").length + Number(line > 1) + offset;
    return { category, start, end: start + anchor.length, status, scope, text };
  });
  assert.ok(gold.every((claim, i) => gold.slice(i + 1).every((other) =>
    claim.category !== other.category || claim.end <= other.start || other.end <= claim.start)), "Overlapping claim anchors");
  return gold;
}

test("evaluation scorer counts warnings, duplicate findings, and extraction misses", () => {
  const gold = ["potential_conflict", "supported", "unverified", "supported", "supported"].map((status, i) =>
    ({ category: "skill", start: i * 10, end: i * 10 + 3, status, scope: ["Studio", true] }));
  const finding = (i, status, scope = "Studio", evidenceScope = scope) => ({
    category: "skill", status, claim: { matchStart: i * 10, matchEnd: i * 10 + 3, scope }, evidence: [{ scope: evidenceScope }],
  });
  const findings = [finding(0, "unverified"), finding(0, "unverified"), finding(1, "unverified", "Studio", "Other"),
    finding(2, "unverified", "Other"), finding(4, "supported"), finding(5, "supported")];
  assert.deepEqual(summarize(score(gold, findings)), {
    TP: 1, FP: 3, FN: 1, TN: 2, gold: 5, extracted: 3, exact: 1, scoped: 5, correctScope: 2,
    precision: "25.0%", recall: "50.0%", F1: "33.3%", exactStatus: "20.0%", coverage: "60.0%", evidenceScope: "40.0%",
  });
  const supportedIssue = score([gold[2]], [finding(2, "supported", "Studio", "Other")]);
  assert.equal(summarize(supportedIssue).FN, 1);
  const transfer = { ...gold[2], scope: ["Studio", false] };
  const emptyEvidence = { ...finding(2, "unverified"), evidence: [] };
  assert.equal(summarize(score([transfer], [emptyEvidence])).evidenceScope, "100.0%");
  for (const metric of ["precision", "recall", "F1", "exactStatus", "coverage", "evidenceScope"]) {
    assert.equal(summarize([])[metric], "N/A");
  }
});

test("synthetic claim-level evaluation", (t) => {
  const rows = dataset.pairs.flatMap((pair) => {
    const gold = readClaims(pair);
    const report = verify(pair.original, pair.tailored);
    if (report.availability !== "checked") t.diagnostic(`${pair.id} unavailable: ${report.reason}`);
    return score(gold, report.findings).map((row) => ({ ...row, pair }));
  });
  for (const category of ["aggregate", ...categories]) {
    const selected = category === "aggregate" ? rows : rows.filter((row) => row.category === category);
    t.diagnostic(`${category} ${JSON.stringify(summarize(selected))}`);
  }
  for (const { claim, finding, pair, scopeCorrect } of rows) {
    if (claim?.status === finding?.status && (!claim?.scope || scopeCorrect)) continue;
    const expected = warning(claim?.status), actual = warning(finding?.status);
    const outcome = !expected && actual ? "FP" : expected && !actual ? "FN" : "other discrepancy";
    t.diagnostic(JSON.stringify({
      pair: pair.id, category: claim?.category ?? finding.category, outcome, original: pair.original,
      tailored: claim?.text ?? finding.claim.text, expected: claim?.status ?? "no labeled claim",
      actual: finding?.status ?? "no matching finding", reason: finding?.reason,
      claimScope: finding?.claim.scope, evidence: finding?.evidence.map(({ text, scope }) => ({ text, scope })),
      expectedScope: claim?.scope, scopeCorrect: claim?.scope ? scopeCorrect : undefined,
    }));
  }
});

test("unavailable sources evaluated outside claim-level metrics", (t) => {
  for (const [id, original, tailored, expected] of dataset.unavailable) {
    const report = verify(original, tailored);
    t.diagnostic(`${id}: ${report.availability} / ${report.reason}, ${report.findings.length} findings`);
    assert.equal(report.availability, "unavailable", id);
    assert.equal(report.reason, expected, id);
    assert.equal(report.findings.length, 0, id);
  }
});
