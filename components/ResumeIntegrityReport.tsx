"use client";

import React, { useId } from "react";
import { ChevronDown } from "lucide-react";
import type { ClaimCategory, IntegrityFinding, IntegrityReport, IntegrityUnavailableReason, VerificationStatus } from "@/lib/resume-integrity";

const originalTextNeeded = "Verification needs original résumé text. Paste the original text or use a PDF with selectable text.";
const unavailableMessages: Record<IntegrityUnavailableReason, string> = {
  missing_source: originalTextNeeded,
  empty_source: "The original résumé is empty. Paste the original text or upload a PDF with selectable text.",
  image_transcription: originalTextNeeded,
  pdf_no_text: "No selectable résumé text was found in the PDF. Paste the original text or use another PDF.",
  unpaired_result: "Original source evidence is missing for this result. Tailor again using the original résumé text.",
  empty_tailored: "The tailored résumé has no text to check.",
  no_completed_resume: "Verification starts when a completed résumé is available.",
  input_limit: "This résumé exceeds the verification size limit.",
  candidate_limit: "This résumé has more claims than the check can evaluate.",
  comparison_limit: "There are too many possible source matches to complete this check.",
  invalid_context: "Verification could not identify reliable résumé sections.",
  text_extraction_failed: "Verification could not read the tailored résumé text.",
  verification_failed: "Verification could not complete for this version.",
};

const categories: Record<ClaimCategory, string> = {
  skill: "Technical skill",
  metric: "Numerical achievement",
  duration: "Experience duration",
};

const statuses = [
  { key: "potential_conflict", label: "Potential conflict", countLabel: "Potential conflicts", color: "text-destructive" },
  { key: "unverified", label: "Unverified", countLabel: "Unverified", color: "text-amber-800 dark:text-amber-300" },
  { key: "supported", label: "Supported", countLabel: "Supported", color: "text-emerald-800 dark:text-emerald-300" },
] as const;

const disclosureClass = "flex cursor-pointer list-none items-center justify-between gap-2 rounded-md py-2 text-sm font-medium hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden";

function activateDisclosure(event: React.KeyboardEvent<HTMLElement>) {
  if (event.key !== "Enter" && event.key !== " ") return;
  event.preventDefault();
  if (!event.repeat) event.currentTarget.click();
}

function FindingList({ findings, status }: { findings: IntegrityFinding[]; status: typeof statuses[number] }) {
  return (
    <ul className="space-y-2">
      {findings.map(({ id, category, claim, explanation, evidence }) => (
        <li key={id} className="wrap-anywhere rounded-xl border border-border bg-muted/30 p-3 text-sm">
          <p className="flex flex-wrap gap-x-2 gap-y-1 text-xs font-medium">
            <span className={status.color}>{status.label}</span>
            <span className="text-muted-foreground">{categories[category]}</span>
          </p>
          <p className="mt-2 font-medium">{claim.text}</p>
          {claim.scope && (
            <p className="mt-1 text-xs text-muted-foreground">
              {claim.scopeKind === "project" ? "Project" : claim.scopeKind === "role" ? "Role" : "Context"} · {claim.scope}
            </p>
          )}
          <p className="mt-1 text-muted-foreground">{explanation}</p>
          {evidence.length > 0 && (
            <div className="mt-3 space-y-1">
              <p className="text-xs font-medium">Original source evidence</p>
              {evidence.map((excerpt) => (
                <blockquote key={excerpt.matchStart} className="whitespace-pre-line border-l-2 border-border pl-2 text-sm">
                  {excerpt.text}
                </blockquote>
              ))}
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}

export function ResumeIntegrityReport({ report }: { report: IntegrityReport }) {
  const headingId = useId();
  const groups: Record<VerificationStatus, IntegrityFinding[]> = {
    potential_conflict: [],
    unverified: [],
    supported: [],
  };
  for (const finding of report.findings) groups[finding.status].push(finding);

  return (
    <section aria-labelledby={headingId} className="mt-6 min-w-0 space-y-3 rounded-2xl border border-border bg-card p-4 text-card-foreground sm:p-5">
      <h2 id={headingId} className="text-base font-semibold">Résumé Integrity</h2>
      <p className="text-sm text-muted-foreground">
        Checks selected claims against your original résumé. Supported means evidence was found in that document.
      </p>
      {report.availability === "unavailable" ? (
        <p role="status" className="text-sm">{unavailableMessages[report.reason]}</p>
      ) : (
        <>
          <ul aria-label="Finding counts" className="flex flex-wrap gap-2 text-xs font-medium">
            {statuses.map(({ key, countLabel, color }) => (
              <li key={key} className={`rounded-full bg-muted px-2.5 py-1 ${color}`}>
                {report.counts.status[key]} {countLabel}
              </li>
            ))}
          </ul>
          {report.findings.length === 0 ? (
            <p role="status" className="text-sm">No supported claim categories were recognized in this résumé.</p>
          ) : (
            <>
              {groups.potential_conflict.length === 0 && groups.unverified.length === 0 && (
                <p role="status" className="text-sm">
                  No issues found in the claims this check could evaluate. Other claims may still need review.
                </p>
              )}
              <details open className="group/report border-t border-border">
                <summary className={disclosureClass} onKeyDown={activateDisclosure}>
                  Findings
                  <ChevronDown aria-hidden="true" className="size-4 shrink-0 group-open/report:rotate-180" />
                </summary>
                <div className="space-y-3">
                  {statuses.map((status) => {
                    const findings = groups[status.key];
                    if (!findings.length) return null;
                    if (status.key !== "supported") return <FindingList key={status.key} findings={findings} status={status} />;
                    return (
                      <details key={status.key} className="group/supported border-t border-border">
                        <summary className={disclosureClass} onKeyDown={activateDisclosure}>
                          Supported claims ({findings.length})
                          <ChevronDown aria-hidden="true" className="size-4 shrink-0 group-open/supported:rotate-180" />
                        </summary>
                        <FindingList findings={findings} status={status} />
                      </details>
                    );
                  })}
                </div>
              </details>
            </>
          )}
        </>
      )}
    </section>
  );
}
