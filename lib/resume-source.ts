import type { IntegrityUnavailableReason } from "./resume-integrity";

export type OriginalResume = Readonly<
  | { kind: "direct" | "txt" | "pdf"; text: string }
  | { kind: "image_transcription" | "pdf_no_text" | "missing_source" }
>;

// undefined represents a restored result with no source binding. null represents a run without evidence.
export type BoundResumeSource = OriginalResume | null | undefined;

export function uploadedSource(kind: "txt" | "pdf" | "image", text = ""): OriginalResume {
  if (kind === "image") return { kind: "image_transcription" };
  if (kind === "pdf" && !new RegExp("[\\p{L}\\p{N}]", "u").test(text)) return { kind: "pdf_no_text" };
  return { kind, text };
}

export function pdfEvidenceText(items: readonly ({ str: string; hasEOL?: boolean } | { type: string })[]) {
  return items.map((item) => "str" in item ? item.str + (item.hasEOL ? "\n" : " ") : "").join("");
}

export function editedSource(source: OriginalResume | null, previous: string, text: string): OriginalResume {
  return !previous.trim() || !text.trim() || !source || source.kind === "direct" ? { kind: "direct", text } : source;
}

export function createRevision() {
  let current = 0;
  return { next: () => ++current, isCurrent: (revision: number) => revision === current };
}

export function integrityInputs(source: BoundResumeSource, completedHtml: string | undefined):
  { reason: IntegrityUnavailableReason } | { source: string; html: string } {
  if (typeof completedHtml !== "string" || !completedHtml.trim()) return { reason: "no_completed_resume" };
  if (source === undefined) return { reason: "unpaired_result" };
  if (!source) return { reason: "missing_source" };
  if (!("text" in source)) return { reason: source.kind };
  return source.text.trim() ? { source: source.text, html: completedHtml } : { reason: "empty_source" };
}
