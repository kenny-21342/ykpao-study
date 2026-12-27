// Only these sittings and their matching mark schemes are available without a session.
export const guestPapers = [
  { subject: 'Physics', code: '0625' },
  { subject: 'Biology', code: '0610' },
  { subject: 'Chemistry', code: '0620' },
] as const;

export function guestFilename(code: string, type: 'qp' | 'ms') {
  return `${code}_s24_${type}_22.pdf`;
}

export function guestPaperPath(filename: string) {
  for (const { subject, code } of guestPapers) {
    for (const type of ['qp', 'ms'] as const) {
      const allowed = guestFilename(code, type);
      if (filename === allowed) return `my_raw_pdfs/igcse/${subject.toLowerCase()}-${code}/${allowed}`;
    }
  }
  return null;
}
