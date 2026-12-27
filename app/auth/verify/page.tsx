'use client';
import { useTranslations } from '@/app/components/Language';

import { Suspense, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { Field } from '@/app/components/ui';
import AuthBackground from '@/app/components/AuthBackground';
import {
  GraduationCap,
  Mail,
  AlertCircle,
  CheckCircle2,
  Loader2,
} from 'lucide-react';

/** Shared chrome, so the fallback and the form cannot drift apart visually. */
function AuthPanel({ title, subtitle, children }: {
  title: string;
  subtitle: string;
  children: React.ReactNode;
}) {
  return (
    <div className="min-h-screen w-full flex relative bg-canvas">
      <AuthBackground />

      <div className="relative ml-auto w-full sm:w-[440px] lg:w-[480px] min-h-screen bg-surface flex flex-col justify-center px-8 sm:px-12 py-10">
        <div className="w-full">
          <div className="mb-8">
            <div className="inline-flex items-center justify-center w-16 h-16 bg-accent rounded-lg mb-4">
              <GraduationCap className="w-8 h-8 text-accent-fg" />
            </div>
            <h1 className="text-3xl font-bold text-primary mb-2">
              {title}
            </h1>
            <p className="text-secondary">{subtitle}</p>
          </div>
          {children}
        </div>
      </div>
    </div>
  );
}

type Status = 'idle' | 'checking' | 'done' | 'failed';

function VerifyView() {
  const tr = useTranslations();
  // Next 16 client-side-renders the tree up to the nearest Suspense boundary
  // when this hook is used, hence the wrapper in the default export.
  const params = useSearchParams();
  const token = params.get('token') ?? '';

  const [status, setStatus] = useState<Status>(token ? 'checking' : 'idle');
  const [error, setError] = useState('');

  // Resend form, shown when there is no token or the token failed.
  const [email, setEmail] = useState(params.get('email') ?? '');
  const [sending, setSending] = useState(false);
  const [sentMessage, setSentMessage] = useState('');

  // React 19 runs effects twice in development. The token is single-use, so a
  // second POST would redeem nothing and flip a successful confirmation into
  // "invalid or expired" -- the classic double-mount bug, and one that looks
  // like a broken link rather than a broken guard.
  const redeemed = useRef(false);

  useEffect(() => {
    if (!token || redeemed.current) return;
    redeemed.current = true;

    // No cancel-on-cleanup: in development React mounts, cleans up and
    // re-mounts, and the guard above stops the second run from posting again.
    // Cancelling here would discard the only request's answer and leave the
    // page on "Confirming" for good.
    (async () => {
      try {
        const res = await fetch('/api/auth/verify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ token }),
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok) {
          setStatus('done');
        } else {
          setError(data?.error ?? 'This confirmation link did not work.');
          setStatus('failed');
        }
      } catch {
        setError('We could not reach the server. Please try again in a moment.');
        setStatus('failed');
      }
    })();
  }, [token]);

  const handleResend = async (e: React.FormEvent) => {
    e.preventDefault();
    setSending(true);
    setSentMessage('');
    setError('');
    try {
      const res = await fetch('/api/auth/verify/resend', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim().toLowerCase() }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setSentMessage(data?.message ?? tr('Check your inbox.'));
      } else {
        setError(data?.error ?? tr('Something went wrong. Please try again.'));
      }
    } catch {
      setError(tr('We could not reach the server. Please try again in a moment.'));
    } finally {
      setSending(false);
    }
  };

  if (status === 'checking') {
    return (
      <AuthPanel title={tr("Confirming")} subtitle={tr("One moment while we check your link.")}>
        <div className="flex items-center space-x-3 text-secondary">
          <Loader2 className="w-5 h-5 animate-spin text-accent-text" />
          <span className="text-sm">{tr("Confirming your email address…")}</span>
        </div>
      </AuthPanel>
    );
  }

  if (status === 'done') {
    return (
      <AuthPanel title={tr("Email confirmed")} subtitle={tr("Your account is ready to use.")}>
        <div className="p-4 bg-accent-subtle border border-accent-border rounded-lg flex items-start space-x-3 mb-6">
          <CheckCircle2 className="w-5 h-5 text-accent-text flex-shrink-0 mt-0.5" />
          <p className="text-sm text-accent-text">
            {tr("Thanks — that address is confirmed. You can sign in now.")}
          </p>
        </div>
        <Link
          href="/auth/login"
          className="block w-full text-center py-3 px-4 rounded-lg font-semibold text-accent-fg bg-accent hover:bg-accent-hover transition"
        >
          {tr("Go to sign in")}
        </Link>
      </AuthPanel>
    );
  }

  // 'idle' (arrived without a token) and 'failed' share one screen: both need
  // the same thing next, which is a working link.
  return (
    <AuthPanel
      title={tr("Confirm your email")}
      subtitle={
        status === 'failed'
          ? tr('Sign in, or send yourself a new link.')
          : tr('Enter your address and we will send you a new link.')
      }
    >
      {error && (
        <div className="p-4 bg-danger-subtle border border-danger-border rounded-lg flex items-start space-x-3 mb-6">
          <AlertCircle className="w-5 h-5 text-danger flex-shrink-0 mt-0.5" />
          <p className="text-sm text-danger">{tr(error)}</p>
        </div>
      )}

      {/* A link works once: the token row is deleted as it is redeemed, so a
          second open (phone after laptop, a double tap) cannot be told apart
          from a bad link. Six students hit this on 3 Dec right after signing
          up, with their accounts already confirmed -- say so before offering a
          new link, so nobody concludes their sign-up failed. */}
      {status === 'failed' && !sentMessage && (
        <div className="p-4 bg-accent-subtle border border-accent-border rounded-lg mb-6 text-sm text-accent-text">
          <p className="font-semibold">{tr("Already opened this link once?")}</p>
          <p className="mt-1 leading-relaxed">
            {tr("Then your email is already confirmed — each link only works the first time. Just sign in.")}
          </p>
          <Link
            href="/auth/login"
            className="mt-3 block w-full text-center py-3 px-4 rounded-lg font-semibold text-accent-fg bg-accent hover:bg-accent-hover transition"
          >
            {tr("Go to sign in")}
          </Link>
        </div>
      )}

      {sentMessage ? (
        <div className="space-y-4">
          <div className="p-4 bg-accent-subtle border border-accent-border rounded-lg flex items-start space-x-3">
            <CheckCircle2 className="w-5 h-5 text-accent-text flex-shrink-0 mt-0.5" />
            <p className="text-sm text-accent-text">{tr(sentMessage)}</p>
          </div>
          {/* Verified 28 Sep 2026: SPF, DKIM and DMARC all PASS and Gmail
              still files this under Junk. Somebody on this page has already
              failed to find one email; sending a second without saying where
              it lands wastes their time twice. */}
          <div className="p-4 bg-warning-subtle border border-warning-border rounded-lg text-sm text-warning">
            <p className="font-semibold">{tr("Check your spam or junk folder.")}</p>
            <p className="mt-1 leading-relaxed">
              {tr("This site is new, so mail providers filter it there almost every time. Look for")}{' '}
              <span className="font-semibold">{tr("“Confirm your email for YKPao Study”")}</span>{' '}
              {tr("from")} <span className="font-semibold">no-reply@busypizza.bond</span> {tr("and mark it “Not spam”.")}
            </p>
          </div>
        </div>
      ) : (
        <form onSubmit={handleResend} className="space-y-5">
          <div>
            <Field label={tr("Email address")} required>
              {({ id }) => (
                <div className="relative">
                  <Mail className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-muted" />
                  <input
                    id={id}
                    type="email"
                    required
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="w-full pl-11 pr-4 py-3 rounded-lg border border-strong bg-surface text-primary placeholder:text-muted transition-colors focus-visible:outline-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-ring/25"
                    placeholder="you@example.com"
                  />
                </div>
              )}
            </Field>
          </div>

          <button
            type="submit"
            disabled={sending}
            className="w-full py-3 px-4 rounded-lg font-semibold text-accent-fg bg-accent hover:bg-accent-hover disabled:opacity-60 disabled:cursor-not-allowed transition"
          >
            {sending ? tr('Sending…') : tr('Send a new link')}
          </button>
        </form>
      )}

      <p className="mt-6 text-sm text-secondary">
        <Link href="/auth/login" className="font-medium text-accent-text hover:text-accent-text">
          {tr("Back to sign in")}
        </Link>
      </p>
    </AuthPanel>
  );
}

export default function VerifyPage() {
  const tr = useTranslations();
  return (
    <Suspense
      fallback={<AuthPanel title={tr("Confirm your email")} subtitle={tr("Loading…")}>{null}</AuthPanel>}
    >
      <VerifyView />
    </Suspense>
  );
}
