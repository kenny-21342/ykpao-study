'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { DrawingCanvasStrokeData } from './DrawingCanvas';

export type ScratchpadRef =
  | { pastPaperQuestionId: number }
  | { bankQuestionId: number }
  | { mockExamItemId: string };

function refQueryString(ref: ScratchpadRef): string {
  const params = new URLSearchParams();
  if ('pastPaperQuestionId' in ref) params.set('pastPaperQuestionId', String(ref.pastPaperQuestionId));
  else if ('bankQuestionId' in ref) params.set('bankQuestionId', String(ref.bankQuestionId));
  else params.set('mockExamItemId', ref.mockExamItemId);
  return params.toString();
}

/** A stalled upload must not hold the save behind it forever. */
const UPLOAD_TIMEOUT_MS = 20_000;
const SAVE_TIMEOUT_MS = 20_000;
/** After a failed save, try again this long after the last attempt. */
const RETRY_DELAY_MS = 5_000;

async function uploadPreviewPng(dataUrl: string): Promise<string | null> {
  try {
    const blob = await (await fetch(dataUrl)).blob();
    const form = new FormData();
    // The upload route matches the extension to the MIME type; a page written
    // over a question scan is exported as JPEG to keep a tall page small.
    form.append('file', blob, blob.type === 'image/jpeg' ? 'scratchpad.jpg' : 'scratchpad.png');
    const res = await fetch('/api/upload', { method: 'POST', body: form, signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS) });
    if (!res.ok) return null;
    const data = await res.json();
    return data.fileUrl ?? null;
  } catch {
    return null;
  }
}

const AUTOSAVE_DELAY_MS = 1500;

/**
 * Loads and autosaves a per-question scratchpad. The drawing itself lives in
 * `DrawingCanvas`; this hook only owns the load-on-mount / debounced-save
 * lifecycle around `/api/scratchpads`, keyed to whichever question surface
 * is currently open. `getPreviewDataUrl` is called once per debounced flush
 * (not per stroke) to upload a flattened PNG snapshot alongside the raw
 * stroke JSON -- that snapshot is what grading and "answerImageUrl" read.
 */
export function useQuestionScratchpad(ref: ScratchpadRef | null, getPreviewDataUrl: () => string | null) {
  const [strokes, setStrokes] = useState<DrawingCanvasStrokeData | null>(null);
  const [previewImageUrl, setPreviewImageUrl] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  // 'saving' covers both "waiting for the debounce" and "request in flight":
  // either way the latest ink is not stored yet. 'error' means the last
  // attempt failed and a retry is scheduled.
  const [saveState, setSaveState] = useState<'saved' | 'saving' | 'error'>('saved');
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingStrokesRef = useRef<DrawingCanvasStrokeData | null>(null);
  const inFlightRef = useRef<Promise<void> | null>(null);
  const flushRef = useRef<() => Promise<void>>(async () => {});
  const getPreviewRef = useRef(getPreviewDataUrl);
  useEffect(() => {
    getPreviewRef.current = getPreviewDataUrl;
  }, [getPreviewDataUrl]);
  const refKey = ref ? refQueryString(ref) : null;

  useEffect(() => {
    let cancelled = false;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reset load state when the question ref changes
    setLoaded(false);
    setStrokes(null);
    setPreviewImageUrl(null);
    if (!refKey) return;
    fetch(`/api/scratchpads?${refKey}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled) return;
        setStrokes(data?.scratchpad?.strokesJson ?? null);
        setPreviewImageUrl(data?.scratchpad?.previewImageUrl ?? null);
        setLoaded(true);
      })
      .catch(() => {
        if (!cancelled) setLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, [refKey]);

  /**
   * Store the latest ink. One save runs at a time; ink drawn while one is in
   * flight is saved by the next. The status says "saved" only once the server
   * has the strokes AND a matching preview image -- the preview is what every
   * grader reads, so strokes stored behind a stale image are not done yet.
   * Until then the strokes stay queued and are retried.
   */
  const flushSave = useCallback(async () => {
    if (!ref) return;
    if (inFlightRef.current) await inFlightRef.current;
    const strokesJson = pendingStrokesRef.current;
    if (!strokesJson) return;
    pendingStrokesRef.current = null;

    const run = (async () => {
      setSaveState('saving');
      // `getPreviewDataUrl` returns null for an empty page, which clears the
      // stored image: every grader treats the image as the answer.
      const dataUrl = getPreviewRef.current();
      const uploaded = dataUrl ? await uploadPreviewPng(dataUrl) : null;
      const previewFailed = Boolean(dataUrl) && uploaded === null;

      let stored = false;
      try {
        const res = await fetch('/api/scratchpads', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          // A failed upload leaves the stored image as it was (omitted, not
          // null): an older picture of the answer beats none for a grader.
          body: JSON.stringify({ ...ref, strokesJson, ...(previewFailed ? {} : { previewImageUrl: uploaded }) }),
          signal: AbortSignal.timeout(SAVE_TIMEOUT_MS),
        });
        stored = res.ok;
      } catch {
        stored = false;
      }
      if (stored && !previewFailed) setPreviewImageUrl(uploaded);

      if (stored && !previewFailed) {
        if (!pendingStrokesRef.current) setSaveState('saved');
        return;
      }
      // Keep this ink queued unless newer ink already replaced it, and retry.
      if (!pendingStrokesRef.current) pendingStrokesRef.current = strokesJson;
      setSaveState('error');
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      saveTimerRef.current = setTimeout(() => void flushRef.current(), RETRY_DELAY_MS);
    })();
    inFlightRef.current = run;
    try {
      await run;
    } finally {
      if (inFlightRef.current === run) inFlightRef.current = null;
    }
  }, [ref]);
  useEffect(() => {
    flushRef.current = flushSave;
  }, [flushSave]);

  const onStrokesChange = useCallback(
    (data: DrawingCanvasStrokeData) => {
      pendingStrokesRef.current = data;
      setSaveState('saving');
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      saveTimerRef.current = setTimeout(() => void flushRef.current(), AUTOSAVE_DELAY_MS);
    },
    [],
  );

  // Flush on unmount so navigating away right after drawing doesn't lose it.
  useEffect(() => {
    return () => {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      void flushSave();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refKey]);

  return { strokes, previewImageUrl, loaded, isDirty: saveState !== 'saved', saveState, onStrokesChange, flushSave };
}
