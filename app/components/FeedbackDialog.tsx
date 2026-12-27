'use client';
import { useTranslations } from '@/app/components/Language';

import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { CheckCircle2, MessageSquarePlus, X } from 'lucide-react';
import { Button, Textarea } from '@/app/components/ui';

/** "Send feedback" from the account menu: a short note, emailed to the site owner. */
export default function FeedbackDialog({ onClose }: { onClose: () => void }) {
  const tr = useTranslations();
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [sent, setSent] = useState(false);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setSending(true);
    setError('');
    try {
      const res = await fetch('/api/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message, page: window.location.pathname + window.location.search }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) setSent(true);
      else setError(data?.error ?? tr('Could not send your feedback. Please try again.'));
    } catch {
      setError(tr('We could not reach the server. Please try again in a moment.'));
    } finally {
      setSending(false);
    }
  };

  // Portalled to <body>: the sidebar slides in with a CSS transform on mobile,
  // and a transformed ancestor would confine a `fixed` overlay to its width.
  return createPortal(
    <div className="fixed inset-0 z-[90] flex items-end justify-center bg-black/40 sm:items-center sm:p-6" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="feedback-title"
        onClick={(event) => event.stopPropagation()}
        className="w-full max-w-lg bg-surface shadow-overlay sm:rounded-lg sm:border sm:border-line"
      >
        <div className="flex items-center gap-2 border-b border-line px-5 py-3">
          <MessageSquarePlus className="h-5 w-5 text-accent-text" aria-hidden="true" />
          <h2 id="feedback-title" className="flex-1 text-base font-bold text-primary">{tr("Send feedback")}</h2>
          <button type="button" onClick={onClose} aria-label={tr("Close")} className="rounded-md p-1 text-muted hover:bg-surface-hover">
            <X className="h-5 w-5" />
          </button>
        </div>

        {sent ? (
          <div className="space-y-4 px-5 py-6">
            <div className="flex items-start gap-3 text-sm text-accent-text">
              <CheckCircle2 className="mt-0.5 h-5 w-5 flex-shrink-0" />
              <p>{tr("Thanks — your feedback was sent. If it needs a reply, we’ll answer at your account email.")}</p>
            </div>
            <Button variant="primary" fullWidth onClick={onClose}>{tr("Done")}</Button>
          </div>
        ) : (
          <form onSubmit={submit} className="space-y-4 px-5 py-5">
            <p className="text-sm text-secondary">
              {tr("Found a bug, a wrong answer, or have an idea? Tell us — it goes straight to the person who builds this site.")}
            </p>
            <Textarea
              autoFocus
              rows={6}
              maxLength={4000}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder={tr("What happened, or what would you like to see?")}
              aria-label={tr("Your feedback")}
            />
            {error && <p className="text-sm text-danger">{tr(error)}</p>}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={onClose}>{tr("Cancel")}</Button>
              <Button type="submit" variant="primary" disabled={sending || message.trim().length < 3}>
                {sending ? tr('Sending…') : tr('Send')}
              </Button>
            </div>
          </form>
        )}
      </div>
    </div>
  , document.body);
}
