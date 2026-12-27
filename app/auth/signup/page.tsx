'use client';
import { useTranslations } from '@/app/components/Language';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { Field } from '@/app/components/ui';
import AuthBackground from '@/app/components/AuthBackground';
import { signIn, getProviders } from 'next-auth/react';
import { GraduationCap, Mail, Lock, User as UserIcon, AlertCircle, CheckCircle, MailCheck } from 'lucide-react';

// Kept in sync with the zod schema in app/api/auth/signup/route.ts.
const MIN_PASSWORD_LENGTH = 8;

/** Rough strength estimate: length plus character-class variety. */
function scorePassword(password: string): 'weak' | 'medium' | 'strong' {
  if (password.length < MIN_PASSWORD_LENGTH) return 'weak';
  const classes = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^a-zA-Z0-9]/].filter((re) =>
    re.test(password),
  ).length;
  if (password.length >= 12 && classes >= 3) return 'strong';
  if (password.length >= 10 || classes >= 3) return 'medium';
  return 'weak';
}

/**
 * A near miss of the school's mail domain. On 3 Dec a student signed up as
 * `…@ykpaoschool.com`; the confirmation bounced and the account could never be
 * activated. Only addresses that already mention "ykpao" are second-guessed,
 * so personal Gmail/163/Outlook addresses are left alone.
 */
const SCHOOL_DOMAINS = ['ykpaoschool.cn', 'stu.ykpaoschool.cn'];
function schoolDomainSuggestion(email: string): string | null {
  const at = email.trim().toLowerCase().lastIndexOf('@');
  if (at < 1) return null;
  const local = email.trim().slice(0, at);
  const domain = email.trim().toLowerCase().slice(at + 1);
  if (!domain.includes('ykpao') || SCHOOL_DOMAINS.includes(domain)) return null;
  return `${local}@${domain.startsWith('stu.') ? 'stu.' : ''}ykpaoschool.cn`;
}

export default function SignupPage() {
  const tr = useTranslations();
  const [formData, setFormData] = useState({
    name: '',
    email: '',
    password: '',
    confirmPassword: '',
  });
  const [error, setError] = useState('');
  // Set when the address is already registered, so we can offer a way onward
  // instead of leaving the student staring at a dead end.
  const [emailTaken, setEmailTaken] = useState(false);
  // Set once the account exists. The form is replaced by a "check your inbox"
  // panel rather than redirecting: there is nowhere useful to send them until
  // the address is confirmed.
  const [created, setCreated] = useState<{ email: string; emailSent: boolean } | null>(null);
  const [loading, setLoading] = useState(false);
  // Which fields the student has finished with, so inline errors appear on
  // blur rather than only after a failed submit.
  const [touched, setTouched] = useState({ password: false, confirmPassword: false });
  // Only offer OAuth the server can actually complete — see the login page.
  const [oauthProviders, setOauthProviders] = useState<string[]>([]);

  useEffect(() => {
    let cancelled = false;
    getProviders()
      .then((providers) => {
        if (cancelled || !providers) return;
        setOauthProviders(
          Object.values(providers)
            .filter((p) => p.type === 'oauth')
            .map((p) => p.id),
        );
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const passwordProblem =
    formData.password.length > 0 && formData.password.length < MIN_PASSWORD_LENGTH
      ? `${tr('Use at least')} ${MIN_PASSWORD_LENGTH} ${tr('characters')}`
      : null;
  const confirmProblem =
    formData.confirmPassword.length > 0 && formData.password !== formData.confirmPassword
      ? 'Passwords do not match'
      : null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    setEmailTaken(false);
    setTouched({ password: true, confirmPassword: true });

    if (formData.password !== formData.confirmPassword) {
      setError(tr('Passwords do not match'));
      setLoading(false);
      return;
    }

    if (formData.password.length < MIN_PASSWORD_LENGTH) {
      setError(`${tr("Password must be at least ")}${MIN_PASSWORD_LENGTH}${tr(" characters")}`);
      setLoading(false);
      return;
    }

    try {
      const res = await fetch('/api/auth/signup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: formData.name,
          email: formData.email,
          password: formData.password,
        }),
      });

      const data = await res.json();

      if (!res.ok) {
        // 409 is the "already registered" case; offer a route to sign in.
        if (res.status === 409) setEmailTaken(true);
        setError(data.error || tr('Something went wrong'));
        setLoading(false);
        return;
      }

      // No auto sign-in any more: the account starts unconfirmed and the
      // credentials provider refuses it a session until the emailed link is
      // clicked. Attempting it here would fail every single time and read to
      // the student as a broken signup rather than a step they still owe.
      setCreated({ email: formData.email.trim().toLowerCase(), emailSent: data.emailSent !== false });
      setLoading(false);
    } catch {
      setError(tr('Failed to create account'));
      setLoading(false);
    }
  };

  const handleGoogleSignIn = () => {
    void signIn('google', { callbackUrl: `${window.location.origin}/` });
  };

  const passwordStrength = scorePassword(formData.password);

  // The account exists but cannot be signed into yet. This replaces the form
  // entirely rather than sitting above it -- resubmitting would only produce
  // the 409 "already registered" error, which reads as a failure.
  if (created) {
    return (
      <div className="min-h-screen w-full flex relative bg-canvas">
        <AuthBackground />
        <div className="relative ml-auto w-full sm:w-[440px] lg:w-[480px] min-h-screen bg-surface flex flex-col justify-center px-8 sm:px-12 py-10">
          <div className="w-full">
            <div className="mb-8">
              <div className="inline-flex items-center justify-center w-16 h-16 bg-accent rounded-lg mb-4">
                <MailCheck className="w-8 h-8 text-accent-fg" />
              </div>
              <h1 className="text-3xl font-bold text-primary mb-2">
                {tr("Check your inbox")}
              </h1>
              <p className="text-secondary">{tr("One last step before you can sign in.")}</p>
            </div>

            {created.emailSent ? (
              <div className="p-4 bg-accent-subtle border border-accent-border rounded-lg text-sm text-accent-text mb-6">
                {tr("We sent a confirmation link to")}{' '}
                <span className="font-semibold">{created.email}</span>{tr(". Open it to activate your account. The link lasts 24 hours.")}
              </div>
            ) : (
              <div className="p-4 bg-warning-subtle border border-warning-border rounded-lg text-sm text-warning mb-6">
                {tr("Your account was created, but we could not send the confirmation email just now. Request a new link below, or contact us if it keeps failing.")}
              </div>
            )}

            {created.emailSent && (
              <div className="p-4 bg-warning-subtle border border-warning-border rounded-lg text-sm text-warning mb-6">
                <p className="font-semibold">{tr("Look in your spam or junk folder first.")}</p>
                <p className="mt-1 leading-relaxed">
                  {tr("This is a new site, so mail providers do not trust it yet and filter it there almost every time. Search for")}{' '}
                  <span className="font-semibold">{tr("“Confirm your email for YKPao Study”")}</span>{' '}
                  {tr("from")} <span className="font-semibold">no-reply@busypizza.bond</span>{tr(", then mark it “Not spam” — that is what stops the next one being filtered.")}
                </p>
              </div>
            )}

            <Link
              href={`/auth/verify?email=${encodeURIComponent(created.email)}`}
              className="block w-full text-center py-3 px-4 rounded-lg font-semibold text-accent-fg bg-accent hover:bg-accent-hover transition"
            >
              {tr("Send another link")}
            </Link>

            <p className="mt-6 text-sm text-secondary">
              {tr("Already confirmed?")}{' '}
              <Link href="/auth/login" className="font-medium text-accent-text hover:text-accent-text">
                {tr("Sign in")}
              </Link>
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen w-full flex relative bg-canvas">
      <AuthBackground />

      {/* Right-edge rectangular form panel. */}
      <div className="relative ml-auto w-full sm:w-[440px] lg:w-[480px] min-h-screen bg-surface flex flex-col justify-center px-8 sm:px-12 py-10">
        <div className="w-full">

          {/* Logo Section */}
          <div className="mb-8">
            <div className="inline-flex items-center justify-center w-16 h-16 bg-accent rounded-lg mb-4">
              <GraduationCap className="w-8 h-8 text-accent-fg" />
            </div>
            <h1 className="text-3xl font-bold text-primary mb-2">
              {tr("Create Account")}
            </h1>
            <p className="text-secondary">{tr("Start your learning journey today")}</p>
          </div>

          {/* Signup Form */}
          <form onSubmit={handleSubmit} className="space-y-5">
            <Field label={tr("Full Name")} required>
              {({ id }) => (
                <div className="relative">
                  <UserIcon className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-muted" />
                  <input
                    id={id}
                    type="text"
                    value={formData.name}
                    onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                    className="w-full pl-11 pr-4 py-3 rounded-lg border border-strong bg-surface text-primary placeholder:text-muted transition-colors focus-visible:outline-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-ring/25"
                    placeholder={tr("e.g. Alex Chen")}
                    autoComplete="name"
                    required
                  />
                </div>
              )}
            </Field>

            <Field label={tr("Email Address")} required>
              {({ id }) => (
                <div className="relative">
                  <Mail className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-muted" />
                  <input
                    id={id}
                    type="email"
                    value={formData.email}
                    onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                    className="w-full pl-11 pr-4 py-3 rounded-lg border border-strong bg-surface text-primary placeholder:text-muted transition-colors focus-visible:outline-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-ring/25"
                    placeholder="student@example.com"
                    autoComplete="email"
                    required
                  />
                  {schoolDomainSuggestion(formData.email) && (
                    <p className="mt-2 text-sm text-warning">
                      {tr("Did you mean")}{' '}
                      <button
                        type="button"
                        className="font-semibold underline"
                        onClick={() =>
                          setFormData({ ...formData, email: schoolDomainSuggestion(formData.email) ?? formData.email })
                        }
                      >
                        {schoolDomainSuggestion(formData.email)}
                      </button>
                      {tr("? School addresses end in")} <span className="font-semibold">@ykpaoschool.cn</span>.
                    </p>
                  )}
                </div>
              )}
            </Field>

            <Field label={tr("Password")} required>
              {({ id }) => (
                <>
                  <div className="relative">
                    <Lock className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-muted" />
                    <input
                      id={id}
                      type="password"
                      value={formData.password}
                      onChange={(e) => setFormData({ ...formData, password: e.target.value })}
                      onBlur={() => setTouched((t) => ({ ...t, password: true }))}
                      aria-describedby="password-rules"
                      aria-invalid={touched.password && Boolean(passwordProblem)}
                      className={`w-full pl-11 pr-4 py-3 border rounded-lg focus:ring-2 focus:ring-ring/25 focus:border-transparent transition-all ${
                        touched.password && passwordProblem ? 'border-danger' : 'border-strong'
                      }`}
                      placeholder="••••••••"
                      autoComplete="new-password"
                      required
                    />
                  </div>
                  {/* State the rule up front instead of only rejecting after submit. */}
                  <p id="password-rules" className="mt-2 text-xs text-muted">
                    {tr("At least")} {MIN_PASSWORD_LENGTH} {tr("characters. Mixing letters, numbers, and symbols makes it stronger.")}
                  </p>
                  {touched.password && passwordProblem && (
                    <p className="mt-1 text-xs text-danger">{passwordProblem}</p>
                  )}
                  {formData.password && (
                    <div className="mt-2">
                      <div className="flex items-center gap-1">
                        <div className={`h-1 flex-1 rounded-full ${passwordStrength === 'weak' ? 'bg-danger' : passwordStrength === 'medium' ? 'bg-warning' : 'bg-accent'}`} />
                        <div className={`h-1 flex-1 rounded-full ${passwordStrength === 'medium' || passwordStrength === 'strong' ? passwordStrength === 'medium' ? 'bg-warning' : 'bg-accent' : 'bg-subtle'}`} />
                        <div className={`h-1 flex-1 rounded-full ${passwordStrength === 'strong' ? 'bg-accent' : 'bg-subtle'}`} />
                      </div>
                      <p className="mt-1 text-xs text-muted capitalize">{tr(passwordStrength)} {tr("password")}</p>
                    </div>
                  )}
                </>
              )}
            </Field>

            <Field label={tr("Confirm Password")} required>
              {({ id }) => (
                <>
                  <div className="relative">
                    <Lock className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-muted" />
                    <input
                      id={id}
                      type="password"
                      value={formData.confirmPassword}
                      onChange={(e) => setFormData({ ...formData, confirmPassword: e.target.value })}
                      onBlur={() => setTouched((t) => ({ ...t, confirmPassword: true }))}
                      aria-invalid={touched.confirmPassword && Boolean(confirmProblem)}
                      className={`w-full pl-11 pr-4 py-3 border rounded-lg focus:ring-2 focus:ring-ring/25 focus:border-transparent transition-all ${
                        touched.confirmPassword && confirmProblem ? 'border-danger' : 'border-strong'
                      }`}
                      placeholder="••••••••"
                      autoComplete="new-password"
                      required
                    />
                    {formData.confirmPassword && formData.password === formData.confirmPassword && (
                      <CheckCircle className="absolute right-3 top-1/2 -translate-y-1/2 w-5 h-5 text-accent-text" />
                    )}
                  </div>
                  {touched.confirmPassword && confirmProblem && (
                    <p className="mt-1 text-xs text-danger">{confirmProblem}</p>
                  )}
                </>
              )}
            </Field>

            {error && (
              <div className="p-4 bg-danger-subtle border border-danger-border rounded-lg flex items-start space-x-3">
                <AlertCircle className="w-5 h-5 text-danger flex-shrink-0 mt-0.5" />
                <div className="text-sm text-danger">
                  <p>{tr(error)}</p>
                  {emailTaken && (
                    <Link
                      href="/auth/login"
                      className="mt-1 inline-block font-semibold text-danger underline hover:text-danger"
                    >
                      {tr("Sign in instead")}
                    </Link>
                  )}
                </div>
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full py-3.5 bg-accent text-accent-fg rounded-lg font-semibold transition-all disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {loading ? tr('Creating account...') : tr('Create Account')}
            </button>
          </form>

          {oauthProviders.includes('google') && (
          <div className="mt-6">
            <div className="relative">
              <div className="absolute inset-0 flex items-center">
                <div className="w-full border-t border-line"></div>
              </div>
              <div className="relative flex justify-center text-sm">
                <span className="px-4 bg-surface text-muted">{tr("Or continue with")}</span>
              </div>
            </div>

            <div className="mt-4 space-y-3">
              <button
                type="button"
                onClick={handleGoogleSignIn}
                className="w-full py-3 border-2 border-line rounded-lg font-medium hover:bg-surface-hover transition-all flex items-center justify-center gap-3 group"
              >
                <svg className="w-5 h-5" viewBox="0 0 24 24">
                  <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/>
                  <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
                  <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"/>
                  <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"/>
                </svg>
                <span className="text-secondary group-hover:text-primary">{tr("Continue with Google")}</span>
              </button>
            </div>
          </div>
          )}

          <div className="mt-6 text-center">
            <p className="text-sm text-secondary">
              {tr("Already have an account?")}{' '}
              <Link href="/auth/login" className="text-accent-text font-semibold hover:text-accent-text transition-colors">
                {tr("Sign In")}
              </Link>
            </p>
          </div>

          {/* Footer */}
          <div className="mt-8 text-center text-xs text-muted">
            <p>
              {tr("By creating an account, you agree to our")}{' '}
              <Link href="/terms" className="underline hover:text-secondary">
                {tr("Terms of Use")}
              </Link>{' '}
              {tr("and")}{' '}
              <Link href="/privacy" className="underline hover:text-secondary">
                {tr("Privacy Notice")}
              </Link>
              .
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
