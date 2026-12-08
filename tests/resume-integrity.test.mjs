import assert from "node:assert/strict";
import { test } from "node:test";
import { verifyResumeIntegrity as verify } from "../lib/resume-integrity.ts";

const supported = ["supported", "source_match"];
const unrelated = ["unverified", "no_evidence"];
const weak = ["unverified", "weak_context"];
const ambiguous = ["unverified", "ambiguous_evidence"];
const changed = ["potential_conflict", "different_value"];

function check(category, original, tailored, expected, context) {
  const report = verify(original, tailored, context);
  assert.equal(report.availability, "checked");
  const findings = report.findings.filter((finding) => finding.category === category);
  assert.deepEqual(findings.map(({ status, reason }) => [status, reason]), expected);
  return findings;
}

test("unavailable document states carry no findings or claim counts", () => {
  for (const [original, tailored, reason] of [
    [undefined, "Skills: Java", "missing_source"],
    [null, "Skills: Java", "missing_source"],
    [" \n ", "Skills: Java", "empty_source"],
    ["Skills: Java", "", "empty_tailored"],
    ["Skills: Java", undefined, "empty_tailored"],
  ]) {
    assert.deepEqual(verify(original, tailored), {
      availability: "unavailable", reason, findings: [],
      counts: { category: { skill: 0, metric: 0, duration: 0 }, status: { supported: 0, unverified: 0, potential_conflict: 0 } },
    });
  }
});

for (const [name, source, claim, expected] of [
  ["case and explicit alias", "Skills: JAVASCRIPT, Node.js", "Skills: javascript, NODEJS", [supported, supported]],
  ["Java is distinct from JavaScript", "Skills: JavaScript", "Skills: Java", [unrelated]],
  ["Unicode and identifier boundaries", "Java is listed.", "Skills: éJava, JavaScripted, java_17, Java, Java2", [supported]],
  ["punctuated C variants and .NET", "Skills: C++, C#, .NET", "Skills: C, C++, C#, .NET", [unrelated, supported, supported, supported]],
  ["longest React match", "Skills: React Native", "Skills: React", [unrelated]],
  ["unlisted aliases and ambiguous words", "Skills: JavaScript, Node.js", "Node and JS go to plan C", []],
  ["ambiguous words inside skills prose", "Skills: C, Go, R", "Skills: Go to market strategy and plan C recovery", []],
  ["short named languages in a list", "Programming languages: C, Go, R", "Skills: c, GO, r", [supported, supported, supported]],
  ["explicit programming cue for short language", "Programmed in C", "Programmed in c", [supported]],
  ["explicit denial", "No experience with Kubernetes", "Used Kubernetes", [["potential_conflict", "opposite_polarity"]]],
  ["qualified denial is weak", "No production experience with Kubernetes", "Skills: Kubernetes", [weak]],
  ["learning is weak", "Currently learning Kubernetes", "Used Kubernetes", [weak]],
  ["a learning intention is not an affirmative claim", "Skills: Kubernetes", "Planning to learn Kubernetes", []],
  ["negation does not cross an explicit clause boundary", "No experience with Python, familiar with Docker", "Skills: Docker", [supported]],
  ["conflicting source polarity is ambiguous", "Skills: Java\nNo experience with Java", "Skills: Java", [ambiguous]],
  ["project skill needs project evidence", "Skills: Rust", "Project: Grove\nUsed Rust", [weak]],
  ["skills transfer across projects is weak", "Project: Elm\nUsed Rust", "Project: Grove\nUsed Rust", [weak]],
  ["a technologies subheading preserves project scope", "Project Elm\nTechnologies\nRust", "Project Grove\nTechnologies\nRust", [weak]],
  ["named activity cannot be moved without a heading", "Built Grove with Rust", "Built Elm with Rust", [weak]],
  ["responsibility inflation is weak", "Project: Tern\nAssisted with the Docker migration", "Project: Tern\nLed the Docker migration", [weak]],
  ["explicit denial of responsibility", "Project: Tern\nDid not lead the Docker migration", "Project: Tern\nLed the Docker migration", [["potential_conflict", "opposite_polarity"]]],
]) {
  test(`skill — ${name}`, () => check("skill", source, claim, expected));
}

for (const [name, source, claim, expected] of [
  ["identical", "Reduced checkout latency by 12%", "Reduced checkout latency by 12%", supported],
  ["decimal formatting and localized verb paraphrase", "Cut checkout latency 12.50%", "Reduced checkout latency by 12.5 percent", supported],
  ["changed value", "Cut checkout latency by 12%", "Reduced checkout latency by 20%", changed],
  ["named count and thousands punctuation", "Processed 1,000 invoices", "Handled 1000 invoices", supported],
  ["named count before the value", "Reduced open incidents by 100", "Cut open incidents by 100", supported],
  ["nonbreaking thousands space and decimal currency", "Saved EUR 12\u202f345.50 in cloud costs", "Saved 12345.5 EUR in cloud costs", supported],
  ["explicit euro symbol and currency code", "Saved €1,000 in cloud costs", "Saved EUR 1000 in cloud costs", supported],
  ["large decimals stay exact", "Saved USD 90,071,992,547,409.91 in costs", "Saved USD 90071992547409.92 in costs", changed],
  ["count qualification", "Resolved at least 1,000 tickets", "Resolved 1000+ tickets", supported],
  ["different currency", "Saved USD 1,000 in cloud costs", "Saved CAD 1000 in cloud costs", unrelated],
  ["shared value, different measured entity", "Cut checkout latency by 12%", "Cut churn by 12%", unrelated],
  ["opposite direction", "Decreased latency by 12%", "Increased latency by 12%", ["potential_conflict", "different_direction"]],
  ["percentage points are distinct", "Increased conversion by 2 percentage points", "Increased conversion by 2%", unrelated],
  ["comparing by against to", "Improved conversion by 2%", "Improved conversion to 2%", unrelated],
  ["different inline project context", "Reduced latency by 20% in Atlas", "Reduced latency by 20% in Grove", weak],
  ["different project scopes", "Project: Aspen\nHandled 1000 invoices", "Project: Cedar\nProcessed 1000 invoices", weak],
  ["title-case project headings", "Projects\nAspen\nHandled 1000 invoices", "Projects\nCedar\nHandled 1000 invoices", weak],
  ["different conventional role headings", "Software Engineer | Aspen\nCut latency by 5%", "Software Engineer | Cedar\nCut latency by 5%", weak],
  ["responsibility inflation", "Role: Support\nAssisted in processing 1000 tickets", "Role: Support\nProcessed 1000 tickets", weak],
  ["conflicting same-context source values", "Cut latency by 10%\nReduced latency by 20%", "Reduced latency by 20%", ambiguous],
  ["missing time frame leaves two plausible values", "Cut latency by 10% in 2023\nCut latency by 20% in 2024", "Cut latency by 20%", ambiguous],
  ["explicit time frame resolves two plausible values", "Cut latency by 10% in 2023\nCut latency by 20% in 2024", "Cut latency by 20% in 2024", supported],
]) {
  test(`metric — ${name}`, () => check("metric", source, claim, [expected]));
}

for (const [name, source, claim, expected] of [
  ["word to month equivalent", "Two years of experience", "24 months of experience", [supported]],
  ["decimal equivalent", "2.5 years of experience", "30 months of experience", [supported]],
  ["scoped hyphenated tenure", "Role: Developer\nTwo-year tenure", "Role: Developer\n24 months of experience", [supported]],
  ["altered duration", "Two years of experience", "30 months of experience", [changed]],
  ["approximation", "About 2 years of experience", "Approximately 24 months of experience", [supported]],
  ["lower bound", "At least two years of experience", "24 months+ of experience", [supported]],
  ["approximate source does not support exact claim", "About 2 years of experience", "24 months of experience", [weak]],
  ["technical tenure is not overall tenure", "2 years of experience with Python", "24 months of experience", [unrelated]],
  ["technology-specific tenure matches", "Used Python for 2 years", "24 months of experience using Python", [supported]],
  ["different descriptive experience", "Two years of backend engineering experience", "24 months of management experience", [unrelated]],
  ["different inline roles", "Worked as a developer for 2 years", "Worked as a manager for 24 months", [unrelated]],
  ["different scoped roles", "Role: Analyst\nTwo-year tenure", "Role: Developer\n24 months of experience", [weak]],
  ["project length does not establish career experience", "Project lasted two years", "24 months of experience", [unrelated]],
  ["uninterpreted ranges", "Two years of experience", "Worked for 2–3 years; 2 or 3 years of experience", []],
  ["compound duration is skipped", "Two years of experience", "Worked for 2 years and six months", []],
  ["time since an event is not an experience duration", "Used Python for 2 years", "Used Python two years ago", []],
]) {
  test(`duration — ${name}`, () => check("duration", source, claim, expected));
}

test("contact details, dates, versions and bare numbers do not become claims", () => {
  const text = "Contact\nJava Smith\nEmail: rust@example.net\n555-555-0123\n42 Main Street\nSummary\n" +
    "https://example.org/Docker\npython.dev\n2020–2024\n1234\nMigrated from version 2.5 to 3.1\nManaged 42 Main Street";
  assert.deepEqual(verify(text, text).findings, []);
});

test("optional scope spans prevent evidence from moving across unnamed project blocks", () => {
  const text = "Reduced latency by 12%";
  const span = { start: 0, end: text.length, section: "Projects" };
  check("metric", text, text, [weak], {
    original: [{ ...span, scope: "Atlas" }], tailored: [{ ...span, scope: "Cedar" }],
  });
});

test("duplicates collapse, counts agree, and excerpts and matches map to original offsets", () => {
  const original = "Skills: Node.js\n\nProject: Grove\n  Cut latency by 12%\nCut latency by 12%";
  const tailored = "Skills: NodeJS, Node.js\nProject: Grove\n  Reduced latency by 12%\nReduced latency by 12%";
  const report = verify(original, tailored);
  assert.deepEqual(report, verify(original, tailored));
  assert.deepEqual(report.counts, { category: { skill: 1, metric: 1, duration: 0 },
    status: { supported: 2, unverified: 0, potential_conflict: 0 } });
  assert.equal(new Set(report.findings.map(({ id }) => id)).size, 2);
  assert.deepEqual(report.findings.map(({ extractedClaim }) => extractedClaim), ["NodeJS", "12%"]);
  for (const { claim, evidence } of report.findings) {
    for (const [doc, excerpt] of [[tailored, claim], ...evidence.map((item) => [original, item])]) {
      assert.equal(doc.slice(excerpt.start, excerpt.end), excerpt.text);
      assert.ok(excerpt.start <= excerpt.matchStart && excerpt.matchEnd <= excerpt.end);
    }
  }
  assert.equal(report.findings[1].evidence[0].scope, "Grove");
});

test("ambiguity returns two bounded excerpts and orders exact text first", () => {
  const claim = "Reduced latency by 20%";
  const result = check("metric", `Cut latency by 10%\n${claim}`, claim, [ambiguous])[0];
  assert.deepEqual(result.evidence.map(({ text }) => text), [claim, "Cut latency by 10%"]);
  const line = `Skills: ${" ".repeat(300)}Java`;
  const long = check("skill", line, line, [supported])[0];
  assert.ok(long.evidence[0].text.length <= 180 && long.evidence[0].text.endsWith("Java"));
});

test("size and relevance limits fail closed even with a matching early candidate", () => {
  const claim = "Cut latency by 12%";
  const many = "Skills: Java\n".repeat(251);
  for (const [source, output, reason] of [
    [" ".repeat(100_001), claim, "input_limit"],
    [claim, " ".repeat(100_001), "input_limit"],
    ["x".repeat(2_001), claim, "input_limit"],
    [`Skills: ${" ".repeat(99_980)}Java`, claim, "input_limit"],
    [many, claim, "candidate_limit"],
    [claim, many, "candidate_limit"],
    [`${claim}\n`.repeat(20) + "Cut latency by 13%", claim, "comparison_limit"],
  ]) {
    const report = verify(source, output);
    assert.equal(report.availability, "unavailable");
    assert.equal(report.reason, reason);
    assert.deepEqual(report.findings, []);
  }
  check("metric", `${claim}\n`.repeat(20), claim, [supported]);
});
