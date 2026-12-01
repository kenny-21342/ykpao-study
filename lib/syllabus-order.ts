/**
 * Syllabus topics in the order the guide prints them.
 *
 * Official names carry their reference at the front ("A2.3 Viruses",
 * "SL 1.2 Arithmetic sequences", "3.2 Thermal physics"), so a natural sort
 * on the name puts them in guide order: 1.2 before 1.10, A before B. SL
 * sub-topics of a maths topic come before its AHL ones. Names without a
 * reference fall after the numbered ones, alphabetically.
 */
const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

function reference(name: string): string | null {
  const match = /^(?:(?:SL|AHL|HL)\s+)?([A-Z]?\d+(?:\.\d+)*|[A-Z](?:\.\d+)+|[A-Z]\d*\.\d+)\b/.exec(name.trim());
  return match ? match[1] : null;
}

export function compareSyllabusTopics(a: string, b: string): number {
  const ra = reference(a);
  const rb = reference(b);
  if (ra && !rb) return -1;
  if (!ra && rb) return 1;
  if (ra && rb) {
    const byRef = collator.compare(ra, rb);
    if (byRef !== 0) return byRef;
    // Same reference: SL before AHL.
    const ahlA = /^AHL\b/.test(a) ? 1 : 0;
    const ahlB = /^AHL\b/.test(b) ? 1 : 0;
    if (ahlA !== ahlB) return ahlA - ahlB;
  }
  return collator.compare(a, b);
}
