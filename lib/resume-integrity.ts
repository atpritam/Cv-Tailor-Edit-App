export type ClaimCategory = "skill" | "metric" | "duration";
export type VerificationStatus = "supported" | "unverified" | "potential_conflict";
export type IntegrityUnavailableReason = "missing_source" | "empty_source" | "empty_tailored" | "input_limit" | "candidate_limit" | "comparison_limit" | "invalid_context" |
  "image_transcription" | "pdf_no_text" | "no_completed_resume" | "unpaired_result" | "text_extraction_failed" | "verification_failed";
type Reason = "source_match" | "no_evidence" | "weak_context" | "ambiguous_evidence" | "different_value" | "different_direction" | "opposite_polarity";

/** Half-open UTF-16 offsets into the corresponding input. Use non-overlapping spans. */
export type ResumeContext = { start: number; end: number; section?: string; scope?: string; scopeKind?: "role" | "project"; requiresScope?: boolean };
export type Evidence = ResumeContext & { text: string; matchStart: number; matchEnd: number };
export type IntegrityFinding = {
  id: string;
  category: ClaimCategory;
  status: VerificationStatus;
  extractedClaim: string;
  claim: Evidence;
  reason: Reason;
  explanation: string;
  evidence: Evidence[];
};
export type IntegrityReport = {
  findings: IntegrityFinding[];
  counts: { category: Record<ClaimCategory, number>; status: Record<VerificationStatus, number> };
} & ({ availability: "checked" } | { availability: "unavailable"; reason: IntegrityUnavailableReason });

export function unavailableIntegrityReport(reason: IntegrityUnavailableReason): IntegrityReport {
  return { availability: "unavailable", reason, findings: [],
    counts: { category: { skill: 0, metric: 0, duration: 0 }, status: { supported: 0, unverified: 0, potential_conflict: 0 } } };
}

const MAX_INPUT = 100_000;
const MAX_CANDIDATES = 250;
const MAX_COMPARISONS = 20;
const MAX_CLAUSE = 2_000;
const MAX_EXCERPT = 180;

// Deliberately finite. In particular, Node, JS, Go and R can have nontechnical meanings.
const technologies = ["JavaScript", "TypeScript", "Java", "Python", "C++", "C#", "C", ".NET", "Node.js", "Go", "R",
  "Rust", "Ruby", "PHP", "SQL", "PostgreSQL", "MySQL", "MongoDB", "Redis", "React Native", "React", "Vue", "Angular",
  "Docker", "Kubernetes", "AWS", "Azure", "GCP", "Terraform", "Linux", "GitHub Actions", "Git", "Jenkins", "Kafka",
  "Spring Boot", "Django", "Flask", "Next.js", "GraphQL", "Power BI", "HTML", "CSS"];
const aliases = new Map(technologies.map((technology) => [technology.toLowerCase(), technology.toLowerCase()]));
aliases.set("nodejs", "node.js");
const skillPattern = new RegExp([...aliases.keys()].sort((a, b) => b.length - a.length)
  .map((token) => token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|"), "gi");
const identifier = new RegExp("[\\p{L}\\p{N}_+#]", "u");

const actions: Record<string, string> = {
  reduced: "down", cut: "down", decreased: "down", lowered: "down", increased: "up", raised: "up", boosted: "up",
  improved: "improved", processed: "processed", processing: "processed", handled: "processed", resolved: "resolved",
  closed: "closed", managed: "managed", served: "served", delivered: "delivered", migrated: "migrated",
  saved: "saved", generated: "generated", earned: "generated", achieved: "achieved",
};
const actionPattern = new RegExp(`\\b(?:${Object.keys(actions).join("|")})\\b`, "gi");
const clauseBreak = new RegExp(`[\\r\\n;!?•]+|\\.\\s+(?=[A-Z])|(?<!\\s)\\s+but\\s+|(?:,\\s*|(?<!\\s)\\s+and\\s+)(?=(?:${Object.keys(actions).join("|")}|used|learned|learning|familiar with|proficient in|no experience)\\b)`, "g");
const numberWords = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
const durations = new RegExp(`\\b(?:(about|approximately|at least|over|more than|under|less than)\\s+)?(\\d+(?:\\.\\d+)?|${numberWords.join("|")})(\\+)?[ -]+(months?|years?)\\b(\\+)?`, "gi");
const quantities = /(?<![\w.,+\-−–])(?:(USD|CAD|EUR|GBP|AUD|\$|€|£)\s*)?(\d+(?:[, \u00a0\u202f]\d+)*(?:\.\d+)?)(?![\w]|[.,]\d)(\+)?(?:\s*(percentage points?\b|percent(?:age)?\b|%|USD\b|CAD\b|EUR\b|GBP\b|AUD\b))?/gi;
const negative = /\b(?:no (?:[\w+#.]+ ){0,4}experience|never|did not|didn’t|didn't|cannot|unable to|not (?:used|using|familiar with|experienced in|skilled in)|without (?:using|experience|knowledge))\b|^not\b/i;
const learning = /\b(?:learn(?:ing|ed)|studying|beginner|interested in|want to|plan(?:ning)? to|exploring|courses? in|training only|avoided using|instead of)\b/i;
const aspirational = /\b(?:aim(?:ed|ing)?|goal|target(?:ed|ing)?|plan(?:ned|ning)?|expected|projected|estimated)\b/i;
const lower = (text: string) => text.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
const words = (text: string) => lower(text).match(/[\w+#.]+/g)?.map((word) => word.replace(/\.$/, "")) ?? [];
const contactSection = /^(?:contact(?: information| details)?|education|certifications?|links)(?:\s|:|$)/i;
const headings = /^(?:technical skills|skills|technologies|experience|work experience|professional experience|projects|summary|profile|about|education|certifications?|contact(?: information| details)?|links)\s*:?$/i;

type Clause = Omit<Evidence, "end" | "matchStart" | "matchEnd">;
type Candidate = Evidence & {
  category: ClaimCategory;
  key: string;
  value: string;
  detail: string;
  responsibility: string;
  polarity: "positive" | "negative" | "learning";
  wording: string;
};

function excerpt(clause: Clause, index: number, length: number): Evidence {
  const offset = Math.max(0, index - Math.max(0, (MAX_EXCERPT - length) >> 1));
  const text = clause.text.slice(offset, offset + MAX_EXCERPT);
  const start = clause.start + offset;
  return { text, start, end: start + text.length, matchStart: clause.start + index,
    matchEnd: clause.start + index + length, section: clause.section, scope: clause.scope, scopeKind: clause.scopeKind, requiresScope: clause.requiresScope };
}

function decimal(raw: string, multiplier = 1): string | undefined {
  const text = raw.replace(/[\u00a0\u202f]/g, " ");
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+|\d{1,3}(?: \d{3})+)(?:\.\d+)?$/.test(text) || text.length > 48) return;
  const [whole, fraction = ""] = text.replace(/[, ]/g, "").split(".");
  const digits = (BigInt(whole + fraction) * BigInt(multiplier)).toString().padStart(fraction.length + 1, "0");
  const point = digits.length - fraction.length;
  const rest = digits.slice(point).replace(/0+$/, "");
  return rest ? `${digits.slice(0, point)}.${rest}` : digits.slice(0, point);
}

function responsibility(text: string): string {
  if (/\b(?:assist(?:ed|ing)?|helped|contributed to|supported the)\b/i.test(text)) return "assisted";
  if (/\b(?:led|lead|owned|headed|spearheaded)\b/i.test(text)) return "led";
  if (/\b(?:use|used|using|developed|built|implemented|deployed|worked with|experience (?:with|using)|programmed|coded)\b/i.test(text)) return "used";
  return "";
}

function extract(text: string, hints: readonly ResumeContext[]): Candidate[] | IntegrityUnavailableReason {
  if (hints.length > MAX_CANDIDATES) return "input_limit";
  const spans = [...hints].sort((a, b) => a.start - b.start);
  if (spans.some(({ start, end, section, scope }, i) => !Number.isInteger(start) || !Number.isInteger(end) ||
    start < (spans[i - 1]?.end ?? 0) || end <= start || end > text.length ||
    (section?.length ?? 0) > MAX_EXCERPT || (scope?.length ?? 0) > MAX_EXCERPT)) return "invalid_context";
  const claims: Candidate[] = [];
  let part = 0, span = 0;
  let section: string | undefined, role: string | undefined, project: string | undefined;
  for (const boundary of [...text.matchAll(clauseBreak), { index: text.length, 0: "" }]) {
    const raw = text.slice(part, boundary.index);
    const start = part + raw.length - raw.trimStart().length;
    part = boundary.index + boundary[0].length;
    const trimmed = raw.trim();
    if (!trimmed) continue;
    if (trimmed.length > MAX_CLAUSE) return "input_limit";
    if (headings.test(trimmed)) {
      section = trimmed.replace(/:$/, "");
      if (lower(section) !== "technologies") role = project = undefined;
      continue;
    }
    const label = /^(role|project|employer|company)\s*:\s*(.+)$/i.exec(trimmed) ??
      /^(Project)\s+([A-Z][^.!?]+)$/.exec(trimmed);
    if (label) {
      if (lower(label[1]) === "project") project = label[2];
      else { role = label[2]; project = undefined; }
      continue;
    }
    if (lower(section ?? "") === "projects" && /^[A-Z][\w-]*(?: [A-Z0-9][\w-]*){0,5}$/.test(trimmed) && !aliases.has(lower(trimmed))) {
      project = trimmed;
      continue;
    }
    if (/^(?:senior |junior |staff |lead )?(?:[a-z-]+ ){0,4}(?:engineer|developer|analyst|manager|consultant)\s+\|\s+\S/i.test(trimmed)) {
      role = trimmed;
      project = undefined;
      continue;
    }
    while (spans[span]?.end <= start) span++;
    const hint = spans[span]?.start <= start && start + trimmed.length <= spans[span]?.end ? spans[span] : undefined;
    const clause: Clause = { text: trimmed, start, section: hint?.section ?? section,
      scope: hint?.requiresScope ? hint.scope : hint?.scope ?? ([role, project].filter(Boolean).join(" / ") || undefined),
      requiresScope: hint?.requiresScope,
      scopeKind: hint?.scope ? hint.scopeKind : project ? "project" : role ? "role" : undefined };
    if ((clause.scope?.length ?? 0) > MAX_EXCERPT) return "input_limit";
    if (contactSection.test(clause.section ?? "") || contactSection.test(trimmed) || /^\s*(?:phone|email|address|location|website)\s*:/i.test(trimmed)) continue;
    const clean = trimmed.replace(/(?:https?:\/\/|www\.)\S+|(?<![\w.+-])[\w.+-]+@[\w.-]+|(?<![\w.-])[\w.-]+\.(?:com|org|net|io|dev|edu|ca)(?:\/\S*)?(?![\w.]|-[\w])|(?:\+1[ -]?)?(?:\(\d{3}\)|\b\d{3})[ .-]\d{3}[ .-]\d{4}\b/gi,
      (value) => " ".repeat(value.length));
    const wording = lower(clean);
    const duty = responsibility(clean);
    if (clean !== trimmed && !duty && !/\b(?:skills?|tech(?:nologies)?|languages?|experience)\b/i.test(`${clause.section ?? ""} ${clean}`)) continue;
    const polarity = negative.test(clean) ? "negative" : learning.test(clean) || aspirational.test(clean) ? "learning" : "positive";
    function add(category: ClaimCategory, key: string, value: string, detail: string, index: number, length: number) {
      claims.push({ ...excerpt(clause, index, length), category, key, value, detail, responsibility: duty, polarity, wording });
    }

    const skills = [...clean.matchAll(skillPattern)].filter((match) => {
      const before = clean[match.index - 1] ?? "", after = clean[match.index + match[0].length] ?? "";
      const key = aliases.get(lower(match[0]));
      if (identifier.test(before) || identifier.test(after) || before === "." || (after === "." && /\w/.test(clean[match.index + match[0].length + 1] ?? ""))) return false;
      if (!/^(?:c|go|r)$/.test(key ?? "")) return true;
      const left = clean.slice(0, match.index), right = clean.slice(match.index + match[0].length);
      const list = /\b(?:skills?|languages?|technologies|tech)\b/i.test(`${clause.section ?? ""} ${left}`);
      return (list && /^\s*(?:[,/|.)]|$)/.test(right)) ||
        /\b(?:programmed|coded|developed) in\s*$/i.test(left) || /^\s+(?:programming|developer|development)\b/i.test(right);
    });
    for (const match of skills) {
      const key = aliases.get(lower(match[0]))!;
      const remaining = clean.slice(0, match.index) + " " + clean.slice(match.index + match[0].length);
      add("skill", key, key, duty ? activity(remaining) : "", match.index, match[0].length);
    }
    if (polarity === "positive") {
      for (const match of clean.matchAll(durations)) {
        const subject = durationSubject(clean, match, skills, clause.scope);
        const value = decimal(/^\d/.test(match[2]) ? match[2] : String(numberWords.indexOf(lower(match[2]))),
          /^year/i.test(match[4]) ? 12 : 1);
        if (subject && value !== undefined && !(match[1] && (match[3] || match[5]))) {
          add("duration", subject, value, qualifier(match[1] ?? match[3] ?? match[5]), match.index, match[0].length);
        }
      }
      for (const metric of extractMetrics(clean)) add("metric", metric.key, metric.value, metric.detail, metric.index, metric.length);
    }
    if (claims.length > MAX_CANDIDATES) return "candidate_limit";
  }
  return claims;
}

// Keep responsibility attached to the activity when the claim says who led or assisted.
function activity(text: string): string {
  return entity(lower(text).replace(/\b(?:led|lead|owned|headed|spearheaded|assisted|helped|contributed|built|use|used|using|developed|implemented|deployed|worked|programmed|coded|professionally)\b|\b(?:did not|didn't|didn’t|never)\b/g, ""));
}

function qualifier(text = ""): string {
  const value = lower(text);
  if (/^(?:about|approximately)$/.test(value)) return "approximate";
  if (/^(?:at least|\+)$/.test(value)) return "at_least";
  if (/^(?:more than|over)$/.test(value)) return "over";
  if (/^(?:under|less than)$/.test(value)) return "under";
  return value;
}

function durationSubject(text: string, match: RegExpExecArray, skills: RegExpExecArray[], scope?: string): string {
  const end = match.index + match[0].length;
  const before = text.slice(0, match.index), after = text.slice(end);
  if (/(?:\d[.,]?|\b(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|years?|months?)\s*(?:-|–|—|to|or|and|\/))\s*$/i.test(before) ||
      /^\s*(?:ago|old|later|(?:to|or|and|[-–—/])\s*(?:\d|one\b|two\b|three\b|four\b|five\b|six\b|seven\b|eight\b|nine\b|ten\b))/i.test(after)) return "";
  if (!/\b(?:experience|tenure|worked|working|using|used|employment|career|held (?:the |a )?role|project (?:lasted|spanned))\b/i.test(text)) return "";
  if (/\bproject (?:lasted|spanned)\s*$/i.test(before)) return "project duration";
  const names = [...new Set(skills.filter((skill) => {
    if (skill.index >= end) {
      return /^\s*(?:of\s+)?(?:experience\s+(?:with|using|in)\s+)?$/i.test(text.slice(end, skill.index));
    }
    return skill.index < match.index && /^\s*(?:(?:experience\s*)?for\s*)?$/i.test(text.slice(skill.index + skill[0].length, match.index));
  }).map((skill) => aliases.get(lower(skill[0]))))];
  if (names.length > 1) return "";
  if (names.length === 1) return `technology:${names[0]}`;
  const description = /^(.+?)\s+experience\b/i.exec(after.trim().replace(/^of\s+/i, ""))?.[1] ??
    /\b(?:experience|tenure)\s+(?:in|as|with|at|on)\s+(.+)$/i.exec(after)?.[1] ??
    /\b(?:worked|working|employed)\s+(?:as|at|on|for)\s+(.+?)\s+for\s*$/i.exec(before)?.[1] ??
    /\bexperience\s+(?:in|with|using)\s+(.+?)\s+(?:for\s*)?$/i.exec(before)?.[1];
  if (description) return `experience:${entity(description)}`;
  return scope ? "scoped experience" : "overall experience";
}

function entity(text: string): string {
  return words(text).filter((word) => !/^(?:a|an|the|of|in|with|by|for|and)$/.test(word)).join(" ");
}

function extractMetrics(text: string) {
  const metrics: { key: string; value: string; detail: string; index: number; length: number }[] = [];
  const verbs = [...text.matchAll(actionPattern)];
  if (verbs.length !== 1) return metrics;
  const verb = verbs[0], action = actions[lower(verb[0])], offset = verb.index + verb[0].length;
  const target = text.slice(offset);
  const matches = [...target.matchAll(quantities)];
  for (const match of matches) {
    const index = offset + match.index, end = index + match[0].length;
    const before = target.slice(0, match.index).trim(), after = text.slice(end).trim();
    if (/(?:\b(?:from|between|or)\b|[-–—/:])\s*$/i.test(before) || /^(?:[-–—/]|(?:to|or|and)\s+\d|years?\b|months?\b|am\b|pm\b)/i.test(after) ||
        /\b(?:version|v|from)\s+$/i.test(target.slice(0, match.index))) continue;
    const value = decimal(match[2]);
    if (value === undefined) continue;
    const prefix = lower(match[1] ?? ""), suffix = lower(match[4] ?? "");
    if (prefix && suffix && prefix !== suffix) continue;
    const unit = suffix.startsWith("percentage point") ? "percentage_points" :
      /^(?:percent(?:age)?|%)$/.test(suffix) ? "percent" : prefix === "€" ? "eur" : prefix || suffix || "count";
    const modifier = /\b(about|approximately|at least|over|more than|under|less than)\s*$/i.exec(before);
    if (modifier && match[3]) continue;
    const left = (modifier ? before.slice(0, modifier.index) : before).trim();
    const operator = /\b(by|to)\s*$/i.exec(left);
    const leftEntity = operator ? left.slice(0, operator.index) : left;
    const right = unit !== "count" && !leftEntity ? after.replace(/^(?:in|on)\s+(?!\d|q[1-4]\b)/i, "") : after;
    const context = /\b(?:per|each|during|since|using|across|for|in|on|at|with|from|by)\b|[,()]/i.exec(right);
    const named = (context ? right.slice(0, context.index) : right).trim();
    const measured = entity(leftEntity || named || (/^(?:saved|generated)$/.test(action) && unit !== "count" ? action : ""));
    if (!/[a-z]/.test(measured) || /\d/.test(measured)) continue;
    const counted = operator ? leftEntity.trim() : named;
    if (unit === "count" && (!/^[a-z][a-z-]*(?:\s+[a-z][a-z-]*){0,5}\.?$/i.test(counted) ||
        /^(?:and|or|to|through|versions?)\b|\b(?:street|avenue|boulevard|road|lane|suite|postal code|extension)\b/i.test(counted))) continue;
    const comparison = lower(operator?.[1] ?? (unit.startsWith("percent") ? "by" : ""));
    const family = /^(?:up|down|improved)$/.test(action) ? "change" : action;
    const contextText = leftEntity ? after : context ? right.slice(context.index) : "";
    const detail = [action, qualifier(modifier?.[1] ?? match[3]), lower(contextText.replace(/\|/g, " / ")).replace(/[.,]$/, "")].join("|");
    metrics.push({ key: JSON.stringify([family, measured, unit, comparison]), value, detail, index, length: match[0].length });
  }
  return metrics;
}

const explanations: Record<Reason, string> = {
  source_match: "The original résumé contains evidence for this claim.",
  no_evidence: "No matching evidence was found in the original résumé.",
  weak_context: "Related text does not establish the same context, qualification, or responsibility.",
  ambiguous_evidence: "Multiple source statements could apply and differ in relevant details.",
  different_value: "Comparable source evidence gives a different value.",
  different_direction: "Comparable source evidence describes the opposite direction of change.",
  opposite_polarity: "Comparable source evidence explicitly denies this claim.",
};

function sameScope(claim: Candidate, source: Candidate): boolean {
  if (claim.requiresScope && (!claim.scope || !source.scope)) return false;
  if (claim.category === "skill" && !claim.scope && !claim.responsibility) return true;
  if (lower(claim.scope ?? "") !== lower(source.scope ?? "")) return false;
  if (claim.scopeKind && source.scopeKind && claim.scopeKind !== source.scopeKind) return false;
  const workSection = /^(?:projects|(?:work |professional )?experience)$/i;
  return !!claim.scope || !workSection.test(claim.section ?? "") || !workSection.test(source.section ?? "") ||
    /^projects$/i.test(claim.section ?? "") === /^projects$/i.test(source.section ?? "");
}

function skillReason(claim: Candidate, source: Candidate): Reason {
  if (source.polarity === "learning") return "weak_context";
  if (source.polarity === "negative") {
    if (/\bnot only\b/i.test(source.wording)) return "weak_context";
    const broadDenial = source.wording.includes("no experience") || source.wording.includes(`no ${source.key} experience`);
    return lower(claim.scope ?? "") === lower(source.scope ?? "") &&
      ((broadDenial && (!claim.responsibility || claim.responsibility === "used")) ||
        (!!claim.responsibility && source.responsibility === claim.responsibility && claim.detail === source.detail))
      ? "opposite_polarity" : "weak_context";
  }
  if (!claim.responsibility) return "source_match";
  const sameActivity = source.detail === claim.detail || (claim.responsibility === "used" && !claim.detail);
  return source.responsibility === claim.responsibility && sameActivity ? "source_match" : "weak_context";
}

function compare(claim: Candidate, sources: Candidate[]): { reason: Reason; evidence: Evidence[] } | undefined {
  const comparable = sources.filter((source) => sameScope(claim, source));
  if (comparable.length > MAX_COMPARISONS) return;
  const toEvidence = ({ text, start, end, matchStart, matchEnd, section, scope, scopeKind }: Candidate): Evidence =>
    ({ text, start, end, matchStart, matchEnd, section, scope, scopeKind });
  if (!comparable.length) return { reason: sources.length ? "weak_context" : "no_evidence", evidence: [] };
  comparable.sort((a, b) => Number(b.wording === claim.wording) - Number(a.wording === claim.wording) || a.start - b.start);
  if (claim.category === "skill") {
    const evaluated = comparable.map((source) => ({ source, reason: skillReason(claim, source) }));
    const support = evaluated.find((item) => item.reason === "source_match");
    const conflict = evaluated.find((item) => item.reason === "opposite_polarity");
    if (support && conflict) return { reason: "ambiguous_evidence", evidence: [toEvidence(support.source), toEvidence(conflict.source)] };
    const best = support ?? conflict ?? evaluated[0];
    return { reason: best.reason, evidence: [toEvidence(best.source)] };
  }
  const compatible = comparable.filter((source) => source.responsibility === claim.responsibility);
  const [direction, qualification, context] = claim.category === "metric" ? claim.detail.split("|") : ["", claim.detail, ""];
  const eligible = compatible.filter((source) => {
    const [, , sourceContext] = source.detail.split("|");
    return !context || !sourceContext || context === sourceContext;
  });
  const best = eligible[0];
  if (!best) return { reason: "weak_context", evidence: [toEvidence(comparable[0])] };
  const alternative = eligible.find((source) => source.value !== best.value || source.detail !== best.detail);
  if (alternative) return { reason: "ambiguous_evidence", evidence: [toEvidence(best), toEvidence(alternative)] };
  const [sourceDirection, sourceQualification, sourceContext] =
    claim.category === "metric" ? best.detail.split("|") : ["", best.detail, ""];
  const oppositeDirection = (direction === "up" && sourceDirection === "down") || (direction === "down" && sourceDirection === "up");
  let reason: Reason = "source_match";
  if (qualification !== sourceQualification || context !== sourceContext) reason = "weak_context";
  else if (direction !== sourceDirection) reason = oppositeDirection ? "different_direction" : "weak_context";
  else if (claim.value !== best.value) reason = qualification ? "weak_context" : "different_value";
  return { reason, evidence: [toEvidence(best)] };
}

/** Compare original and tailored plain text. A match establishes document support only.
 * Use context spans starting at clause boundaries to supply qualified role/project names
 * when the source layout cannot be represented by headings. Offsets use UTF-16 code units.
 */
export function verifyResumeIntegrity(
  original: string | null | undefined,
  tailored: string | null | undefined,
  context: { original?: readonly ResumeContext[]; tailored?: readonly ResumeContext[] } = {},
): IntegrityReport {
  const counts = { category: { skill: 0, metric: 0, duration: 0 }, status: { supported: 0, unverified: 0, potential_conflict: 0 } };
  const unavailable = unavailableIntegrityReport;
  if (original == null) return unavailable("missing_source");
  if (original.length > MAX_INPUT || (tailored?.length ?? 0) > MAX_INPUT) return unavailable("input_limit");
  if (!original.trim()) return unavailable("empty_source");
  if (!tailored?.trim()) return unavailable("empty_tailored");
  const originals = extract(original, context.original ?? []);
  const generated = extract(tailored, context.tailored ?? []);
  if (typeof originals === "string") return unavailable(originals);
  if (typeof generated === "string") return unavailable(generated);
  const byClaim = new Map<string, Candidate[]>();
  const findings: IntegrityFinding[] = [];
  const seen = new Set<string>();
  for (const source of originals) {
    const key = `${source.category}:${source.key}`;
    const bucket = byClaim.get(key);
    if (bucket) bucket.push(source);
    else byClaim.set(key, [source]);
  }
  for (const candidate of generated) {
    if (candidate.polarity !== "positive") continue;
    const { category, key, value, detail, responsibility: duty, scope, scopeKind, text, start, end, matchStart, matchEnd, section } = candidate;
    const identity = JSON.stringify([category, key, value, detail, duty, lower(scope ?? ""), scopeKind, lower(section ?? ""), candidate.requiresScope]);
    if (seen.has(identity)) continue;
    seen.add(identity);
    const match = compare(candidate, byClaim.get(`${category}:${key}`) ?? []);
    if (!match) return unavailable("comparison_limit");
    const { reason, evidence } = match;
    const status: VerificationStatus = reason === "source_match" ? "supported" :
      reason === "different_value" || reason === "different_direction" || reason === "opposite_polarity"
        ? "potential_conflict" : "unverified";
    counts.category[category]++;
    counts.status[status]++;
    findings.push({ id: `${category}:${matchStart}:${matchEnd}`, category, status, extractedClaim: tailored.slice(matchStart, matchEnd),
      claim: { text, start, end, matchStart, matchEnd, section, scope, scopeKind }, reason, explanation: explanations[reason], evidence });
  }
  return { availability: "checked", findings, counts };
}
