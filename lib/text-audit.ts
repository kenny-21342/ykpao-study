/**
 * Auditing a question's transcription against its scan.
 *
 * Pure: the prompt and the reading of the model's answer, so both can be tested
 * without a model or a database. `scripts/audit-bank-text.mts` does the I/O.
 */

export type TextAuditLevel = 'clean' | 'minor' | 'major';

export const TEXT_AUDIT_PROMPT = `You are auditing an automated transcription of an exam question. The image(s) show the printed question. Below is the transcription (markdown; LaTeX inside $..$; tables as HTML; each figure appears as an image placeholder standing for the diagram, graph or photo in the scan).

Decide whether a student could answer the question correctly using ONLY the transcription plus the figures. Check every number, unit, symbol, option letter and its wording, label reference (such as "Fig. 2.1"), and that no sub-part or answer option is missing or invented.

Do NOT report any of these -- they are expected:
- mark allocations such as [3] or (2 marks), and the "Total" line
- the question's own number (e.g. "2.") -- the app shows it separately
- answer lines, dotted lines or blank working space
- formatting choices (bold, spacing, table layout) that do not change the content
- text that belongs to a different question on the same page

Reply with JSON only: {"severity": "none" | "minor" | "major", "issues": ["short description", ...]}
- "major": a wrong or missing number, word, option or sub-part, or an invented one, such that the question could be misread or cannot be answered
- "minor": a harmless difference (a stray word, a trivial wording change)
- "none": faithful

TRANSCRIPTION:
`;

/** Read the model's reply. Anything unreadable is treated as unaudited (null), never as clean. */
export function parseTextAudit(reply: string): { level: TextAuditLevel; issues: string[] } | null {
  const start = reply.indexOf('{');
  const end = reply.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(reply.slice(start, end + 1));
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object') return null;
  const { severity, issues } = parsed as { severity?: unknown; issues?: unknown };
  const list = Array.isArray(issues) ? issues.filter((i): i is string => typeof i === 'string').map((i) => i.trim()).filter(Boolean) : [];
  if (severity === 'none') return { level: 'clean', issues: list };
  if (severity === 'minor') return { level: 'minor', issues: list };
  if (severity === 'major') return { level: 'major', issues: list };
  return null;
}

/**
 * Prompt for repairing a transcription the audit called major.
 *
 * The model gets the scan, the current text and the auditor's complaints, and
 * returns the whole corrected transcription. Figure placeholders such as
 * `![](asset:fig1)` stand for real images the app substitutes, so they must come
 * back unchanged; `samePlaceholders` enforces that on the reply.
 */
export function textRepairPrompt(transcription: string, issues: string[]): string {
  return `The image(s) show a printed exam question, read top to bottom. Below is an automated transcription of it, and the problems an auditor found when comparing the two.

Return the complete corrected transcription:
- Fix every listed problem, and any other place where the text differs from the scan.
- Keep everything that was already right exactly as it is, including formatting.
- Keep every image placeholder of the form ![](asset:NAME) exactly as written and in the same place. Do not add new ones.
- A figure, stave, graph or diagram with no placeholder: describe it in square brackets on its own line, specifically enough to answer from, with every printed label, unit and scale.
- Mark allocations such as [3] stay as printed. Maths in LaTeX ($...$). Do not answer the question.
- Output ONLY the transcription: no preamble, no notes, no code fences.

PROBLEMS FOUND:
${issues.map((issue) => `- ${issue}`).join('\n') || '- (none listed: re-check the whole transcription)'}

CURRENT TRANSCRIPTION:
${transcription}`;
}

const PLACEHOLDER = /!\[[^\]]*\]\(asset:([a-z0-9_-]+)\)/gi;

/** True when both texts carry the same figure placeholders, in the same order. */
export function samePlaceholders(before: string, after: string): boolean {
  const names = (text: string) => [...text.matchAll(PLACEHOLDER)].map((m) => m[1].toLowerCase()).join(',');
  return names(before) === names(after);
}

/** Strip a code fence or a "Here is..." line a model may wrap its reply in. */
export function cleanRepairReply(reply: string): string {
  let text = reply.trim();
  const fenced = text.match(/^```[a-z]*\n([\s\S]*?)\n```$/i);
  if (fenced) text = fenced[1].trim();
  return text.replace(/^(here is|here's)[^\n]*:\s*\n/i, '').trim();
}
