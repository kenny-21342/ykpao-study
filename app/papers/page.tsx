import { serverTranslations } from '@/lib/i18n/server';
import { getSessionUser } from '@/lib/auth';
import GuestPreview from '@/app/components/GuestPreview';
import PaperBrowser from '@/app/components/PaperBrowser';

export const dynamic = 'force-dynamic';

export async function generateMetadata() {
  const tr = await serverTranslations();
  return {
    title: tr('Past Papers'),
  };
}

export default async function PapersPage() {
  const user = await getSessionUser();
  return (
    <main className="min-h-full">
      <div className="mx-auto max-w-6xl">
        {user ? <PaperBrowser /> : <GuestPreview tab="papers" />}
      </div>
    </main>
  );
}
