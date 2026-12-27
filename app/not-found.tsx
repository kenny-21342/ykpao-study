'use client';
import { LanguagePicker, useTranslations } from '@/app/components/Language';
import Link from 'next/link';
import { Compass } from 'lucide-react';

/**
 * 404 page. Without this file Next.js renders its unstyled default, which
 * drops the student out of the app's look and gives them no way back.
 */
export default function NotFound() {
  const tr = useTranslations();
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4 text-foreground">
      <div className="w-full max-w-md rounded-lg border border-line bg-surface p-8 text-center">
        <div className="mx-auto mb-5 flex h-12 w-12 items-center justify-center rounded-full bg-accent-subtle">
          <Compass className="h-6 w-6 text-accent-text" />
        </div>

        <LanguagePicker />
        <h1 className="mb-2 text-xl font-bold text-primary">
          {tr("Page not found")}
        </h1>
        <p className="mb-6 text-sm leading-6 text-secondary">
          {tr("This link may be out of date, or the page may have moved.")}
        </p>

        <div className="flex flex-col gap-2 sm:flex-row sm:justify-center">
          <Link
            href="/"
            className="inline-flex min-h-11 items-center justify-center rounded-lg bg-accent px-5 text-sm font-semibold text-white transition-colors hover:bg-accent-hover"
          >
            {tr("Back to dashboard")}
          </Link>
          <Link
            href="/papers"
            className="inline-flex min-h-11 items-center justify-center rounded-lg border border-strong px-5 text-sm font-semibold text-secondary transition-colors hover:bg-surface-hover"
          >
            {tr("Browse past papers")}
          </Link>
        </div>
      </div>
    </div>
  );
}
