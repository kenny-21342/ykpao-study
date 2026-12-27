import { serverTranslations } from '@/lib/i18n/server';
import type { Metadata } from 'next';
import { getSessionUser } from '@/lib/auth';
import { appOrigin } from '@/lib/email';
import HomeShell from './components/HomeShell';

export async function generateMetadata(): Promise<Metadata> {
  const tr = await serverTranslations();
  return {
    title: tr('YKPao Study — past papers, already cut into questions'),
    description:
      tr('A revision platform built around the IGCSE, A-level and IB archive: every question separated from its paper, paired with its mark scheme, and ready to practise, mark and come back to.'),
    alternates: { canonical: '/' },
    openGraph: {
      type: 'website',
      siteName: 'YKPao Study',
      title: tr('YKPao Study — past papers, already cut into questions'),
      description:
        tr('Practise real exam questions, get written answers marked against the mark scheme, and revisit what you got wrong on a spaced schedule.'),
      url: appOrigin(),
      images: [{ url: '/icon-192.png', width: 192, height: 192, alt: 'YKPao Study' }],
    },
    twitter: {
      card: 'summary',
      title: tr('YKPao Study — past papers, already cut into questions'),
      description:
        tr('Practise real exam questions, get written answers marked against the mark scheme, and revisit what you got wrong on a spaced schedule.'),
    },
  };
}

export default async function Home() {
  const user = await getSessionUser();
  return <HomeShell guest={!user} />;
}
