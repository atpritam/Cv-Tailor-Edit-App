import type { ResumeContext } from "./resume-integrity";

const MAX_HTML = 300_000;
const MAX_TEXT = 100_000;
const BLOCK = /^(?:address|article|aside|blockquote|dd|div|dl|dt|footer|h[1-6]|header|hr|li|main|ol|p|pre|section|table|td|th|tr|ul)$/;
const OMIT = /^(?:head|script|style|template|iframe|object|embed|svg|math|canvas|audio|video|noscript|textarea|select|input|button)$/;
type Scope = Omit<ResumeContext, "start" | "end">;

function excluded(el: Element) {
  return OMIT.test(el.localName) || el.hasAttribute("hidden") || el.getAttribute("aria-hidden")?.trim().toLowerCase() === "true" ||
    /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*(?:hidden|collapse)|content-visibility\s*:\s*hidden|opacity\s*:\s*0(?:\.0+)?)\s*(?:!important\s*)?(?:;|$)/i.test(el.getAttribute("style") ?? "") ||
    /^(?:contact-info|contact-details|project-link)$/.test(el.getAttribute("data-block") ?? "");
}

function visibleLabel(node: Node, depth = 0): string {
  if (node.nodeType === 3) return node.nodeValue ?? "";
  if (node.nodeType !== 1 || depth > 80 || excluded(node as Element)) return "";
  return Array.from(node.childNodes, (child) => visibleLabel(child, depth + 1)).join("");
}

/** Read inert parsed nodes for verification only. The supplied parser must never mount the HTML. */
export function extractResumeHtml(html: string, parse: (html: string) => Node):
  { text: string; context: ResumeContext[] } | { reason: "input_limit" | "text_extraction_failed" } {
  if (html.length > MAX_HTML) return { reason: "input_limit" };
  let text = "", exceeded = false;
  const context: ResumeContext[] = [];
  let previous: Scope | undefined;
  const line = () => { if (text && !text.endsWith("\n")) text += "\n"; };

  function walk(node: Node, scope: Scope, depth: number, preformatted = false) {
    if (exceeded || depth > 80) { exceeded = true; return; }
    if (node.nodeType === 3) {
      const value = node.nodeValue ?? "";
      const part = preformatted ? value : value.replace(/[\t\n\f\r ]+/g, " ");
      const chunk = !preformatted && (!text || /\s$/.test(text)) ? part.trimStart() : part;
      if (!chunk) return;
      const start = text.length;
      if (start + chunk.length > MAX_TEXT) { exceeded = true; return; }
      text += chunk;
      if (scope.section || scope.scope || scope.requiresScope) {
        if (previous === scope && context.length) context[context.length - 1].end = text.length;
        else context.push({ ...scope, start, end: text.length });
      }
      previous = scope;
      return;
    }
    if (node.nodeType !== 1 && node.nodeType !== 9 && node.nodeType !== 11) return;
    const el = node.nodeType === 1 ? node as Element : undefined;
    if (el && excluded(el)) return;
    const tag = el?.localName ?? "";
    const block = el?.getAttribute("data-block") ?? "", field = el?.getAttribute("data-field") ?? "";
    if (tag === "br") { line(); return; }
    if (field === "role-company" || field === "time") return;
    if (BLOCK.test(tag)) line();
    if (el && (tag === "section" || /^(?:about|skills|experience|projects|education|contact)$/.test(block))) {
      const heading = Array.from(el.children).find((child) => /^h[1-6]$/.test(child.localName));
      const section = ((heading ? visibleLabel(heading).trim() : "") || block).slice(0, 180);
      scope = {
        ...scope,
        section,
        requiresScope: scope.requiresScope || /^(?:experience|projects)$/.test(block) ||
          /^(?:projects|(?:work |professional )?experience)$/i.test(section),
      };
    }
    if (el && block === "project") {
      const label = el.querySelector('[data-field="role-company"]') ?? Array.from(el.children).find((child) => /^h[2-6]$/.test(child.localName));
      let visible = !!label;
      for (let parent = label?.parentElement; parent && parent !== el; parent = parent.parentElement) visible &&= !excluded(parent);
      const title = visible && label ? visibleLabel(label).replace(/\s+/g, " ").trim().replace(/\s*\|\s*/g, " | ") : "";
      const project = /\(project\)$/i.test(title) || !title.includes("|");
      const name = project ? title.split("|").pop()?.replace(/^\s*project\s*:\s*|\s*\(project\)$/gi, "").trim() : title;
      scope = { ...scope, scope: name && name.length <= 180 ? name : undefined, scopeKind: project ? "project" : "role", requiresScope: true };
    }
    if (field === "tech") scope = { ...scope, section: "Technologies" };
    for (const child of Array.from(node.childNodes)) walk(child, scope, depth + 1, preformatted || tag === "pre");
    if (BLOCK.test(tag)) line();
  }

  try {
    walk(parse(html), {}, 0);
    return exceeded || text.length > MAX_TEXT ? { reason: "input_limit" } : { text, context };
  } catch {
    return { reason: "text_extraction_failed" };
  }
}
