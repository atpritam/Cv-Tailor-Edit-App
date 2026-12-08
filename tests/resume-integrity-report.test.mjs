import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { URL } from "node:url";
import { parseHTML } from "linkedom/worker";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { verifyResumeIntegrity } from "../lib/resume-integrity.ts";

test("integrity report orders warnings, collapses support and escapes evidence", async () => {
  const file = new URL("../components/ResumeIntegrityReport.tsx", import.meta.url);
  const hooks = registerHooks({
    load(url, context, nextLoad) {
      if (url !== file.href) return nextLoad(url, context);
      const { outputText } = ts.transpileModule(readFileSync(file, "utf8"), {
        compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext },
      });
      return { format: "module", source: outputText, shortCircuit: true };
    },
  });
  const { ResumeIntegrityReport } = await import(file.href).finally(() => hooks.deregister());
  const original = "Skills: Rust\nProcessed 1,000 invoices with <mark>literal</mark>";
  const tailored = "Skills: Rust, Kubernetes\nProcessed 2000 invoices with <mark>literal</mark>";
  const report = verifyResumeIntegrity(original, tailored);
  const { document } = parseHTML(renderToStaticMarkup(createElement(ResumeIntegrityReport, { report })));
  const lists = [...document.querySelectorAll("details ul")];
  assert.match(lists[0].textContent, /^Potential conflict/);
  assert.match(lists[1].textContent, /^Unverified/);
  assert.equal(lists[2].closest("details").hasAttribute("open"), false);
  assert.match(lists[0].textContent, /Processed 2000 invoices/);
  assert.equal(document.querySelector("blockquote").textContent, "Processed 1,000 invoices with <mark>literal</mark>");
  assert.equal(document.querySelector("mark"), null);
});
