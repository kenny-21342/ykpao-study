'use client';
import { useTranslations } from '@/app/components/Language';

import { useState, useRef, useEffect } from 'react';
import { useSession, signOut } from 'next-auth/react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import {
  ArrowLeft, User as UserIcon, Lock, Check, Loader2, AlertCircle, Mail,
  Camera, Image as ImageIcon, Trash2,
} from 'lucide-react';
import CoursesGoalsPanel from './CoursesGoalsPanel';
import AiProviderPanel from './AiProviderPanel';
import ReminderPanel from './ReminderPanel';
import { readUploadResult } from '@/lib/upload-client';
import { prepareImageForUpload } from '@/lib/image-compress';

export default function AccountSettingsPage() {
  const tr = useTranslations();
  const { data: session, status, update } = useSession();
  const router = useRouter();
  const [name, setName] = useState(session?.user?.name ?? '');
  const [savingName, setSavingName] = useState(false);
  const [nameSaved, setNameSaved] = useState(false);
  /**
   * Whether /api/account has answered yet.
   *
   * Without this the form rendered blank and fully editable while the profile
   * was still in flight, and Save wrote whatever was in it -- so a student who
   * clicked Save quickly, or whose request failed (the catch below swallowed
   * every error), replaced their real name with an empty string. The fields
   * are disabled until the real values are in.
   */
  const [profileLoading, setProfileLoading] = useState(true);
  const [profileError, setProfileError] = useState<string | null>(null);

  // Avatar + background image
  const [avatarUrl, setAvatarUrl] = useState(session?.user?.image ?? '');
  const [bgUrl, setBgUrl] = useState('');
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [uploadingBg, setUploadingBg] = useState(false);
  const avatarInputRef = useRef<HTMLInputElement>(null);
  const bgInputRef = useRef<HTMLInputElement>(null);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [savingPwd, setSavingPwd] = useState(false);
  const [pwdSaved, setPwdSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Reported explicitly by /api/account. Assume true until told otherwise so
  // the password panel doesn't flash "unavailable" during the initial load.
  const [hasPassword, setHasPassword] = useState(true);

  // Load persisted profile fields instead of relying on the session snapshot,
  // which does not include the app background and may be initially empty.
  useEffect(() => {
    if (status !== 'authenticated') return;
    let cancelled = false;
    fetch('/api/account')
      .then(async (res) => {
        if (!res.ok) throw new Error(tr('Could not load your profile.'));
        return res.json();
      })
      .then((data) => {
        if (cancelled) return;
        if (!data?.user) throw new Error(tr('Could not load your profile.'));
        setName(data.user.name ?? '');
        setAvatarUrl(data.user.image ?? '');
        setBgUrl(data.user.bgImage ?? '');
        setHasPassword(Boolean(data.user.hasPassword));
        setProfileLoading(false);
      })
      .catch(() => {
        if (cancelled) return;
        // Stays loading on purpose: the fields keep their disabled state, so
        // a failure cannot be saved over the real profile.
        setProfileError(
          tr('We could not load your profile. Reload the page before changing anything — saving now could overwrite what is stored.'),
        );
      });
    return () => { cancelled = true; };
  }, [status, tr]);

  // Navigating during render is a React side-effect violation (and warns in
  // dev); do it after commit instead.
  useEffect(() => {
    if (status === 'unauthenticated') router.push('/auth/login');
  }, [status, router]);

  if (status === 'loading' || status === 'unauthenticated') {
    return (
      <div className="min-h-full flex items-center justify-center">
        <Loader2 className="w-6 h-6 animate-spin text-muted" />
      </div>
    );
  }

  const handleSaveName = async () => {
    // Belt and braces: the button is disabled while loading, but this is the
    // write that could destroy a real name, so it refuses outright.
    if (profileLoading) return;
    setSavingName(true);
    setError(null);
    try {
      const res = await fetch('/api/account', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      await update({ name });
      setNameSaved(true);
      setTimeout(() => setNameSaved(false), 2000);
    } catch (e) {
      setError(e instanceof Error ? e.message : tr('Failed to save'));
    } finally {
      setSavingName(false);
    }
  };

  const uploadAndSaveImage = async (
    file: File,
    kind: 'avatar' | 'bg',
  ) => {
    const setUploader = kind === 'avatar' ? setUploadingAvatar : setUploadingBg;
    setUploader(true);
    setError(null);
    try {
      // A phone photo is routinely 8-20 MB, far over what the platform will
      // carry, so it is downscaled and re-encoded here rather than refused.
      // Throws a readable message if it is beyond even that.
      const upload = await prepareImageForUpload(file);
      const fd = new FormData();
      fd.append('file', upload);
      const upRes = await fetch('/api/upload', { method: 'POST', body: fd });
      const upData = await readUploadResult(upRes);

      const field = kind === 'avatar' ? 'image' : 'bgImage';
      const res = await fetch('/api/account', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ [field]: upData.fileUrl }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);

      if (kind === 'avatar') {
        setAvatarUrl(upData.fileUrl);
        await update({ image: upData.fileUrl });
      } else {
        setBgUrl(upData.fileUrl);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : tr('Failed to upload'));
    } finally {
      setUploader(false);
    }
  };

  const removeImage = async (kind: 'avatar' | 'bg') => {
    const field = kind === 'avatar' ? 'image' : 'bgImage';
    setError(null);
    try {
      const res = await fetch('/api/account', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ [field]: '' }),
      });
      if (!res.ok) throw new Error(tr('Failed to remove'));
      if (kind === 'avatar') {
        setAvatarUrl('');
        await update({ image: '' });
      } else {
        setBgUrl('');
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : tr('Failed to remove'));
    }
  };

  const handleChangePassword = async () => {
    setError(null);
    if (newPassword !== confirmPassword) {
      setError(tr('New passwords do not match'));
      return;
    }
    if (newPassword.length < 6) {
      setError(tr('Password must be at least 6 characters'));
      return;
    }
    setSavingPwd(true);
    try {
      const res = await fetch('/api/account', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setPwdSaved(true);
      // Changing the password invalidates every session issued against the old
      // one — including this tab's. That is the point (a stolen session must
      // not survive a password change), but it means staying here would leave
      // the user clicking around a page that is quietly no longer signed in.
      // So end the session deliberately and send them back to sign in.
      setTimeout(() => {
        void signOut({ callbackUrl: '/auth/login' });
      }, 1500);
    } catch (e) {
      setError(e instanceof Error ? e.message : tr('Failed to change password'));
    } finally {
      setSavingPwd(false);
    }
  };

  const isOAuth = !hasPassword;

  return (
    <div className="min-h-full bg-canvas p-4 md:p-8">
      <div className="max-w-2xl mx-auto space-y-6">
        {/* Header */}
        <div className="flex items-center gap-3">
          <Link
            href="/"
            className="p-2 text-muted hover:text-secondary hover:bg-surface-hover rounded-md transition-colors"
          >
            <ArrowLeft className="w-5 h-5" />
          </Link>
          <h1 className="text-2xl font-bold text-primary">{tr("Account Settings")}</h1>
        </div>

        {error && (
          <div className="bg-danger-subtle backdrop-blur-xl border border-danger-border rounded-lg p-4 flex items-start gap-3">
            <AlertCircle className="w-5 h-5 text-danger flex-shrink-0 mt-0.5" />
            <p className="text-sm text-danger">{tr(error)}</p>
          </div>
        )}

        {/* Profile section */}
        <div className="border border-line bg-surface rounded-lg p-6 space-y-4">
          <div className="flex items-center gap-2">
            <UserIcon className="w-5 h-5 text-accent-text" />
            <h2 className="text-lg font-bold text-primary">{tr("Profile")}</h2>
          </div>

          {/* Avatar picker */}
          <div className="flex items-center gap-4">
            <div className="relative">
              <div className="w-20 h-20 rounded-lg bg-accent flex items-center justify-center text-white font-bold text-2xl overflow-hidden">
                {avatarUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={avatarUrl} alt={tr("Avatar")} className="w-full h-full object-cover" />
                ) : (
                  (session?.user?.name?.[0] ?? 'U').toUpperCase()
                )}
              </div>
              <button
                onClick={() => avatarInputRef.current?.click()}
                disabled={uploadingAvatar}
                className="absolute -bottom-1 -right-1 w-8 h-8 bg-surface border-2 border-accent rounded-full flex items-center justify-center text-accent-text hover:scale-110 transition-transform disabled:opacity-50"
                title={tr("Upload avatar")} aria-label={tr("Upload avatar")}
              >
                {uploadingAvatar ? <Loader2 className="w-4 h-4 animate-spin" /> : <Camera className="w-4 h-4" />}
              </button>
              <input
                ref={avatarInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp,image/gif"
                onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) uploadAndSaveImage(f, 'avatar'); }}
                className="hidden"
              />
            </div>
            <div className="flex-1">
              <p className="text-sm font-medium text-secondary">{tr("Avatar")}</p>
              <p className="text-xs text-muted mt-0.5">{tr("PNG, JPG, or WEBP. Shown next to your name across the app.")}</p>
              {avatarUrl && (
                <button onClick={() => removeImage('avatar')} className="mt-1.5 inline-flex items-center gap-1 text-xs text-danger hover:text-danger">
                  <Trash2 className="w-3 h-3" /> {tr("Remove avatar")}
                </button>
              )}
            </div>
          </div>

          {/* Background image picker */}
          <div>
            <label className="block text-sm font-medium text-secondary mb-1.5">{tr("App background (optional)")}</label>
            <div className="flex items-center gap-3">
              <button
                onClick={() => bgInputRef.current?.click()}
                disabled={uploadingBg}
                className="flex items-center gap-2 px-4 py-2.5 text-sm font-medium text-secondary bg-surface-raised border border-strong rounded-lg hover:bg-surface-hover transition-colors disabled:opacity-50"
              >
                {uploadingBg ? <Loader2 className="w-4 h-4 animate-spin" /> : <ImageIcon className="w-4 h-4" />}
                {uploadingBg ? tr('Uploading…') : bgUrl ? tr('Change background') : tr('Upload background')}
              </button>
              <input
                ref={bgInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp,image/gif"
                onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) uploadAndSaveImage(f, 'bg'); }}
                className="hidden"
              />
              {bgUrl && (
                <>
                  <div
                    className="h-10 w-16 overflow-hidden rounded-md border border-line bg-cover bg-center"
                    style={{ backgroundImage: `url(${JSON.stringify(bgUrl)})` }}
                    aria-label={tr("Current app background preview")}
                    role="img"
                  />
                  <button onClick={() => removeImage('bg')} className="inline-flex items-center gap-1 text-xs text-danger hover:text-danger">
                    <Trash2 className="w-3 h-3" /> {tr("Remove")}
                  </button>
                </>
              )}
            </div>
            <p className="text-xs text-muted mt-1">{tr("Displayed behind the translucent app shell. Wide landscape images work best.")}</p>
          </div>

          <div className="border-t border-subtle pt-4">
            <label className="block text-sm font-medium text-secondary mb-1.5">{tr("Display name")}</label>
            <div className="relative">
              <UserIcon className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted" />
              <input
                type="text"
                value={name}
                disabled={profileLoading}
                onChange={(e) => setName(e.target.value)}
                placeholder={profileLoading ? tr('Loading…') : undefined}
                className="w-full pl-10 pr-4 py-2.5 bg-surface-raised border border-strong rounded-lg text-sm focus:ring-2 focus:ring-ring/25 outline-none disabled:opacity-60 disabled:cursor-not-allowed"
              />
            </div>
            {profileError && (
              <p className="mt-2 text-xs text-danger">{tr(profileError)}</p>
            )}
          </div>

          <div>
            <label className="block text-sm font-medium text-secondary mb-1.5">{tr("Email")}</label>
            <div className="relative">
              <Mail className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted" />
              <input
                type="email"
                value={session?.user?.email ?? ''}
                disabled
                className="w-full pl-10 pr-4 py-2.5 bg-surface-raised border border-line rounded-lg text-sm text-muted"
              />
            </div>
            <p className="text-xs text-muted mt-1">{tr("Email cannot be changed.")}</p>
          </div>

          <button
            onClick={handleSaveName}
            disabled={profileLoading || savingName || name === (session?.user?.name ?? '')}
            className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-accent rounded-lg shadow transition-all disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {savingName ? <Loader2 className="w-4 h-4 animate-spin" /> : nameSaved ? <Check className="w-4 h-4" /> : null}
            {savingName ? tr('Saving…') : nameSaved ? tr('Saved!') : tr('Save Name')}
          </button>
        </div>

        <CoursesGoalsPanel />

        <ReminderPanel />

        <AiProviderPanel />

        {/* Password section */}
        <div className="border border-line bg-surface rounded-lg p-6 space-y-4">
          <div className="flex items-center gap-2">
            <Lock className="w-5 h-5 text-accent-text" />
            <h2 className="text-lg font-bold text-primary">{tr("Change Password")}</h2>
          </div>

          {isOAuth ? (
            <p className="text-sm text-muted">
              {tr("You signed in with a social account (Google). Password management is not available.")}
            </p>
          ) : (
            <>
              <div>
                <label className="block text-sm font-medium text-secondary mb-1.5">{tr("Current password")}</label>
                <input
                  type="password"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  className="w-full px-4 py-2.5 bg-surface-raised border border-strong rounded-lg text-sm focus:ring-2 focus:ring-ring/25 outline-none"
                  placeholder="••••••••"
                />
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-secondary mb-1.5">{tr("New password")}</label>
                  <input
                    type="password"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    className="w-full px-4 py-2.5 bg-surface-raised border border-strong rounded-lg text-sm focus:ring-2 focus:ring-ring/25 outline-none"
                    placeholder="••••••••"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-secondary mb-1.5">{tr("Confirm new password")}</label>
                  <input
                    type="password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    className="w-full px-4 py-2.5 bg-surface-raised border border-strong rounded-lg text-sm focus:ring-2 focus:ring-ring/25 outline-none"
                    placeholder="••••••••"
                  />
                </div>
              </div>
              <button
                onClick={handleChangePassword}
                disabled={savingPwd || !newPassword || !currentPassword}
                className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-accent rounded-lg shadow transition-all disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {savingPwd ? <Loader2 className="w-4 h-4 animate-spin" /> : pwdSaved ? <Check className="w-4 h-4" /> : null}
                {savingPwd ? tr('Updating…') : pwdSaved ? tr('Password changed — signing you out…') : tr('Change Password')}
              </button>
            </>
          )}
        </div>

        {/* Quick links */}
        <div className="flex items-center gap-3">
          <Link
            href="/usage"
            className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-secondary bg-surface border border-line rounded-lg hover:bg-surface-hover transition-colors"
          >
            {tr("Usage & API Credits →")}
          </Link>
        </div>
      </div>
    </div>
  );
}
