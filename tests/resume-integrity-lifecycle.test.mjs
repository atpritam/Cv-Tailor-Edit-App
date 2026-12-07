import assert from "node:assert/strict";
import { test } from "node:test";
import { extractResumeHtml } from "../lib/resume-html-text.ts";
import { verifyResumeIntegrity } from "../lib/resume-integrity.ts";
import { createRevision, editedSource, integrityInputs, pdfEvidenceText, uploadedSource } from "../lib/resume-source.ts";

const reduced = "Reduced checkout latency by 12%";
const ready = (source) => integrityInputs(source, reduced);
const text = (nodeValue) => ({ nodeType: 3, nodeValue });
function el(localName, attrs = {}, ...nodes) {
  const children = nodes.filter((node) => node.nodeType === 1);
  const element = { localName, nodeType: 1, childNodes: nodes, children, getAttribute: (attr) => attrs[attr] ?? null,
    hasAttribute: (attr) => Object.hasOwn(attrs, attr),
    querySelector(selector) {
      assert.equal(selector, '[data-field="role-company"]');
      return children.find((child) => child.getAttribute("data-field") === "role-company") ??
        children.map((child) => child.querySelector(selector)).find(Boolean);
    },
  };
  children.forEach((child) => { child.parentElement = element; });
  return element;
}

test("source provenance separates direct entry, uploads, image results and restoration", () => {
  const direct = editedSource(null, "", reduced);
  assert.equal(ready(direct).source, reduced);
  assert.equal(ready(editedSource(direct, reduced, "Skills: Rust")).source, "Skills: Rust");
  const pdf = pdfEvidenceText([{ str: "Project: Atlas", hasEOL: true }, { type: "beginMarkedContent" }, { str: reduced }]);
  assert.equal(pdf, `Project: Atlas\n${reduced} `);
  for (const [kind, original] of [["txt", reduced], ["pdf", pdf]]) {
    const upload = uploadedSource(kind, original);
    assert.equal(editedSource(upload, reduced, "Skills: Rust"), upload);
    assert.equal(ready(upload).source, original);
  }
  for (const evidence of [uploadedSource("image"), uploadedSource("image", reduced)]) {
    assert.equal(ready(editedSource(evidence, reduced, "Skills: Rust")).reason, "image_transcription");
    const cleared = editedSource(evidence, reduced, "");
    assert.equal(ready(editedSource(cleared, "", reduced)).source, reduced);
  }
  assert.equal(ready(uploadedSource("pdf", pdfEvidenceText([{ str: "  " }]))).reason, "pdf_no_text");
  assert.equal(ready(uploadedSource("txt", "")).reason, "empty_source");
  assert.equal(ready({ kind: "missing_source" }).reason, "missing_source");
  assert.equal(ready(undefined).reason, "unpaired_result");
});

test("replacement and reset reject stale parser completions, including after a failed replacement", async () => {
  const uploads = createRevision();
  let source = uploadedSource("txt", reduced);
  const oldUpload = uploads.next();
  const stale = Promise.resolve(uploadedSource("txt", "Skills: Docker")).then((evidence) => {
    if (uploads.isCurrent(oldUpload)) source = evidence;
  });
  const replacement = uploads.next();
  source = { kind: "missing_source" };
  await stale;
  assert.equal(ready(source).reason, "missing_source");
  assert.ok(uploads.isCurrent(replacement));
  uploads.next();
  assert.equal(uploads.isCurrent(replacement), false);
});

test("a bound snapshot is reused for initial, refined, undone and redone HTML; regeneration invalidates the old revision", () => {
  const requests = createRevision();
  const first = requests.next();
  const bound = editedSource(null, "", reduced);
  assert.equal(integrityInputs(bound, undefined).reason, "no_completed_resume");
  assert.equal(ready(editedSource(bound, reduced, "Skills: Rust")).source, "Skills: Rust");
  const refined = reduced.replace("12%", "20%");
  const statuses = [reduced, refined, reduced, refined].map((active) => {
    const pair = integrityInputs(bound, active);
    return verifyResumeIntegrity(pair.source, pair.html).findings[0].status;
  });
  assert.deepEqual(statuses, ["supported", "potential_conflict", "supported", "potential_conflict"]);
  const regenerate = requests.next();
  assert.equal(requests.isCurrent(first), false);
  assert.equal(integrityInputs(bound, undefined).reason, "no_completed_resume");
  assert.ok(requests.isCurrent(regenerate));
  assert.equal(ready(bound).source, reduced);
});

test("detached traversal preserves decoded inline text, sections, blocks and bullet boundaries", () => {
  const root = el("section", { "data-block": "experience" }, el("h2", {}, text("Experience")),
    el("div", { "data-block": "project" },
      el("p", { "data-field": "role-company" }, text("Developer | Atlas (Project)")),
      el("ul", {}, el("li", {}, text("Reduced checkout  latency by "), el("strong", {}, text("20")), text("%"))),
      el("p", {}, el("a", { href: "https://invalid.test/Python", onclick: "throw new Error()" }, text("Research & Development")),
        el("br", {}), text("Built with Rust")),
      ...["script", "style", "template", "iframe", "embed", "svg"].map((tag) => el(tag, {}, text("Ignored"))),
      el("p", { hidden: "" }, text("Ignored")), el("p", { "aria-hidden": "true" }, text("Ignored")),
      el("p", { style: "color: red; display: none !important" }, text("Ignored"))));
  const parsed = extractResumeHtml("<synthetic fixture tree>", () => root);
  assert.equal(parsed.text, "Experience\nReduced checkout latency by 20%\nResearch & Development\nBuilt with Rust\n");
  for (const span of parsed.context) assert.ok(span.end > span.start && span.end <= parsed.text.length);
  const original = `Skills: Rust\nProject: Atlas\n${reduced}`;
  const report = verifyResumeIntegrity(original, parsed.text, { tailored: parsed.context });
  assert.deepEqual(report.findings.map(({ status }) => status), ["potential_conflict", "unverified"]);
  const [metric] = report.findings;
  assert.equal(metric.claim.text, "Reduced checkout latency by 20%");
  assert.equal(metric.claim.scope, "Atlas");
  assert.equal(metric.extractedClaim, "20%");
  assert.equal(metric.evidence[0].text, reduced);
  for (const source of [`Project: Grove\n${reduced}`, reduced, `${reduced}\n${reduced.replace("12%", "20%")}`]) {
    assert.equal(verifyResumeIntegrity(source, parsed.text, { tailored: parsed.context }).findings[0].status, "unverified");
  }
  const unlabeled = extractResumeHtml("<unlabeled project>", () =>
    el("div", { "data-block": "project", "data-index": "1" }, el("p", {}, text(reduced))));
  assert.equal(verifyResumeIntegrity(reduced, unlabeled.text, { tailored: unlabeled.context }).findings[0].status, "unverified");
});

test("adapter limits raw HTML before parsing and rejects oversized extracted text", () => {
  assert.deepEqual(extractResumeHtml("x".repeat(300_001), () => assert.fail("must not parse")), { reason: "input_limit" });
  assert.deepEqual(extractResumeHtml("small", () => el("p", {}, text("x".repeat(100_001)))), { reason: "input_limit" });
  assert.deepEqual(extractResumeHtml("small", () => { throw new Error("synthetic parse failure"); }), { reason: "text_extraction_failed" });
  assert.equal(extractResumeHtml("<pre>", () => el("pre", {}, text("Rust\nC#"))).text, "Rust\nC#\n");
});

test("display headings and nested sections preserve required work and project scope", () => {
  const body = el("section", {}, el("h3", {}, text("Highlights")), el("p", {}, text(reduced)));
  const project = el("div", { "data-block": "project" },
    el("p", { "data-field": "role-company" }, text("Developer | Atlas (Project)")), body);
  const experience = el("section", { "data-block": "experience" },
    el("h2", {}, text("Work History")), el("p", {}, text(reduced)));
  for (const root of [project, experience]) {
    const parsed = extractResumeHtml("<fixture>", () => root);
    const report = verifyResumeIntegrity(reduced, parsed.text, { tailored: parsed.context });
    assert.equal(report.findings[0].status, "unverified");
  }
  const scoped = extractResumeHtml("<fixture>", () => project);
  const report = verifyResumeIntegrity(`Project: Atlas\n${reduced}`, scoped.text, { tailored: scoped.context });
  assert.equal(report.findings[0].status, "supported");
});

test("locked parser decodes entities without running scripts", async (t) => {
  const worker = await import("linkedom/worker").catch((error) => {
    if (error.code !== "ERR_MODULE_NOT_FOUND") throw error;
    return null;
  });
  if (!worker) return t.skip("linkedom is not installed in this checkout");
  const html = "<p>Rust &amp; C&#35;</p><script>throw new Error('must not run')</script>";
  const parsed = extractResumeHtml(html, (markup) => worker.parseHTML(`<html><body>${markup}</body></html>`).document.body);
  assert.equal(parsed.text, "Rust & C#\n");
});
