import { guestPaperPath } from '@/lib/guest-papers';
import { readPaperFile } from '@/lib/paper-files';

export async function GET(_request: Request, { params }: { params: Promise<{ filename: string }> }) {
  const { filename } = await params;
  const path = guestPaperPath(filename);
  if (!path) return new Response(null, { status: 404 });

  const file = await readPaperFile(path);
  if (!file) return new Response('Paper unavailable', { status: 404 });

  return new Response(new Uint8Array(file.bytes), {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `inline; filename="${filename}"`,
      'Cache-Control': 'public, max-age=3600, s-maxage=86400',
    },
  });
}
