'use client';
import { useTranslations } from '@/app/components/Language';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Loader2, ScanSearch, X } from 'lucide-react';
import FormattedMessage from './FormattedMessage';

type Rect = { x: number; y: number; w: number; h: number };
type Turn = { role: 'user' | 'assistant'; text: string };

/** Width of the ask panel, and its gap from the selection. */
const PANEL_WIDTH = 380;
const PANEL_GAP = 12;
const EDGE = 8;

/**
 * Where the ask panel goes, in viewport pixels: beside the selection -- right
 * if it fits, else left -- so the student reads the answer next to what they
 * asked about. Only when neither side has room (a phone) does it go under the
 * selection.
 */
function placePanel(anchor: DOMRect, panelHeight: number): { left: number; top: number; width: number } {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const width = Math.min(PANEL_WIDTH, vw - 2 * EDGE);
  const clampTop = (top: number) => Math.max(EDGE, Math.min(top, vh - panelHeight - EDGE));
  if (anchor.right + PANEL_GAP + width <= vw - EDGE) {
    return { left: anchor.right + PANEL_GAP, top: clampTop(anchor.top), width };
  }
  if (anchor.left - PANEL_GAP - width >= EDGE) {
    return { left: anchor.left - PANEL_GAP - width, top: clampTop(anchor.top), width };
  }
  const left = Math.max(EDGE, Math.min(anchor.left, vw - width - EDGE));
  return { left, top: clampTop(anchor.bottom + PANEL_GAP), width };
}

/** Longest edge of the crop that is sent. Page strips are 200 DPI; a diagram needs less. */
const MAX_EDGE = 1600;

/**
 * Crop the selected rectangle out of the images inside `container`.
 *
 * The strips are served by redirect to the object store, a different origin, so
 * drawing the <img> straight onto a canvas would taint it and `toDataURL` would
 * throw. Each strip is fetched again with `?inline=1`, which makes the asset
 * route send the bytes from this origin (as HandwrittenAnswer does) -- relying
 * on the store's CORS rules broke when the site moved to study.ykpao.com and
 * every crop failed with "Failed to fetch". A selection that spans two strips is
 * stitched, top to bottom.
 */
/** A stored asset on this site, asked for as bytes from this origin rather than a redirect. */
function sameOriginCopy(src: string): string {
  if (src.startsWith('data:') || src.startsWith('blob:')) return src;
  const url = new URL(src, window.location.href);
  if (url.origin !== window.location.origin) return src;
  url.searchParams.set('inline', '1');
  return url.pathname + url.search;
}

async function cropSelection(container: HTMLElement, rect: Rect): Promise<string | null> {
  const box = container.getBoundingClientRect();
  const pieces: Array<{ bitmap: ImageBitmap; sx: number; sy: number; sw: number; sh: number }> = [];
  // An <img>, or an element that paints an image it names in
  // `data-region-src` across its top `data-region-height` pixels -- the
  // handwriting canvas, whose question scan is a CSS background under the ink.
  for (const el of Array.from(container.querySelectorAll<HTMLElement>('img, [data-region-src]'))) {
    const src = el instanceof HTMLImageElement ? el.currentSrc || el.src : el.dataset.regionSrc;
    if (!src) continue;
    const bounds = el.getBoundingClientRect();
    const paintedHeight = el instanceof HTMLImageElement ? bounds.height : Number(el.dataset.regionHeight) || bounds.height;
    const r = { left: bounds.left, top: bounds.top, width: bounds.width, height: Math.min(bounds.height, paintedHeight) };
    const left = r.left - box.left;
    const top = r.top - box.top;
    const x0 = Math.max(rect.x, left);
    const y0 = Math.max(rect.y, top);
    const x1 = Math.min(rect.x + rect.w, left + r.width);
    const y1 = Math.min(rect.y + rect.h, top + r.height);
    if (x1 - x0 < 4 || y1 - y0 < 4) continue;
    const res = await fetch(sameOriginCopy(src));
    if (!res.ok) return null;
    const bitmap = await createImageBitmap(await res.blob());
    const kx = bitmap.width / r.width;
    const ky = bitmap.height / r.height;
    pieces.push({ bitmap, sx: (x0 - left) * kx, sy: (y0 - top) * ky, sw: (x1 - x0) * kx, sh: (y1 - y0) * ky });
  }
  if (pieces.length === 0) return null;

  const width = Math.max(...pieces.map((p) => p.sw));
  const height = pieces.reduce((sum, p) => sum + p.sh, 0);
  const scale = Math.min(1, MAX_EDGE / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  let y = 0;
  for (const p of pieces) {
    ctx.drawImage(p.bitmap, p.sx, p.sy, p.sw, p.sh, 0, y * scale, p.sw * scale, p.sh * scale);
    y += p.sh;
    p.bitmap.close();
  }
  return canvas.toDataURL('image/png');
}

/**
 * Wraps a page's images so a student can drag a box round part of them and ask
 * the AI about just that -- a diagram, a graph, one line of a mark scheme.
 *
 * Selecting is a mode behind a button, not always on, because the images
 * already scroll, zoom and (on a phone) pan by dragging; a permanent overlay
 * would take all of that away.
 */
export default function RegionAsk({
  children,
  bankQuestionId,
  from,
}: {
  children: React.ReactNode;
  bankQuestionId: number;
  from: 'question' | 'markscheme';
}) {
  const tr = useTranslations();
  const containerRef = useRef<HTMLDivElement>(null);
  const [selecting, setSelecting] = useState(false);
  const [drag, setDrag] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const dragRef = useRef<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const [crop, setCrop] = useState<string | null>(null);
  // The selected rectangle, in the container's coordinates, kept outlined
  // while its panel is open.
  const [selection, setSelection] = useState<Rect | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [panelPos, setPanelPos] = useState<{ left: number; top: number; width: number } | null>(null);
  const [text, setText] = useState('');
  const [turns, setTurns] = useState<Turn[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const point = (event: React.PointerEvent) => {
    const box = containerRef.current!.getBoundingClientRect();
    return {
      x: Math.min(Math.max(event.clientX - box.left, 0), box.width),
      y: Math.min(Math.max(event.clientY - box.top, 0), box.height),
    };
  };

  const finish = useCallback(async (d: { x0: number; y0: number; x1: number; y1: number }) => {
    const rect = { x: Math.min(d.x0, d.x1), y: Math.min(d.y0, d.y1), w: Math.abs(d.x1 - d.x0), h: Math.abs(d.y1 - d.y0) };
    setDrag(null);
    if (rect.w < 16 || rect.h < 16) return; // a tap, not a selection
    try {
      const dataUrl = await cropSelection(containerRef.current!, rect);
      if (!dataUrl) throw new Error(tr('Could not capture that area. Try again.'));
      setCrop(dataUrl);
      setSelection(rect);
      setTurns([]);
      setError(null);
      setSelecting(false);
    } catch (e) {
      setError((e as Error).message || tr('Could not capture that area.'));
    }
  }, [tr]);

  const ask = async () => {
    const question = text.trim();
    if (!question || !crop) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/ai/ask-region', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ image: crop, question, bankQuestionId, from, history: turns }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || tr('The AI could not answer that.'));
      setTurns((current) => [...current, { role: 'user', text: question }, { role: 'assistant', text: data.answer }]);
      setText('');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const close = useCallback(() => {
    setCrop(null);
    setSelection(null);
    setPanelPos(null);
    setTurns([]);
    setText('');
    setError(null);
  }, []);

  // Keep the panel beside the selection as the page scrolls or resizes, and as
  // the conversation in it grows.
  const reposition = useCallback(() => {
    const container = containerRef.current;
    if (!container || !selection) return;
    const box = container.getBoundingClientRect();
    const anchor = new DOMRect(box.left + selection.x, box.top + selection.y, selection.w, selection.h);
    setPanelPos(placePanel(anchor, panelRef.current?.offsetHeight ?? 220));
  }, [selection]);

  useLayoutEffect(() => {
    if (crop) reposition();
  }, [crop, turns, busy, error, reposition]);

  useEffect(() => {
    if (!crop) return;
    let frame = 0;
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(reposition);
    };
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') close(); };
    // Capture: the page scrolls inside its own container, not the window.
    window.addEventListener('scroll', schedule, true);
    window.addEventListener('resize', schedule);
    window.addEventListener('keydown', onKey);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', schedule, true);
      window.removeEventListener('resize', schedule);
      window.removeEventListener('keydown', onKey);
    };
  }, [crop, reposition, close]);

  const box = drag && { left: Math.min(drag.x0, drag.x1), top: Math.min(drag.y0, drag.y1), width: Math.abs(drag.x1 - drag.x0), height: Math.abs(drag.y1 - drag.y0) };

  return (
    <div>
      <div className="mb-1 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => { setSelecting((on) => !on); setDrag(null); setError(null); }}
          aria-pressed={selecting}
          className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-semibold ${
            selecting ? 'border-accent bg-accent-subtle text-accent-text' : 'border-strong text-secondary hover:bg-surface-hover'
          }`}
        >
          <ScanSearch className="h-3.5 w-3.5" aria-hidden="true" />
          {selecting ? tr('Cancel selection') : tr('Ask AI about part of this')}
        </button>
        {selecting && <span className="text-xs text-muted" role="status">{tr("Drag a box around the part you want to ask about.")}</span>}
      </div>

      <div ref={containerRef} className="relative">
        {children}
        {crop && selection && !selecting && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute z-10 rounded-sm border-2 border-accent bg-accent/10"
            style={{ left: selection.x, top: selection.y, width: selection.w, height: selection.h }}
          />
        )}
        {selecting && (
          <div
            className="absolute inset-0 z-10 cursor-crosshair bg-accent/5"
            // The page must not scroll or pan while the finger is drawing a box.
            style={{ touchAction: 'none' }}
            // The drag lives in a ref as well as state: a quick flick can be
            // released before React has re-rendered with its start, and the
            // release's own position is the true end of the box.
            onPointerDown={(event) => {
              event.stopPropagation();
              event.currentTarget.setPointerCapture(event.pointerId);
              const p = point(event);
              dragRef.current = { x0: p.x, y0: p.y, x1: p.x, y1: p.y };
              setDrag(dragRef.current);
            }}
            onPointerMove={(event) => {
              if (!dragRef.current) return;
              const p = point(event);
              dragRef.current = { ...dragRef.current, x1: p.x, y1: p.y };
              setDrag(dragRef.current);
            }}
            onPointerUp={(event) => {
              event.stopPropagation();
              const start = dragRef.current;
              dragRef.current = null;
              if (!start) return;
              const p = point(event);
              void finish({ ...start, x1: p.x, y1: p.y });
            }}
            onClick={(event) => event.stopPropagation()}
          >
            {box && <div className="absolute border-2 border-accent bg-accent/15" style={box} />}
          </div>
        )}
      </div>

      {crop && typeof document !== 'undefined' && createPortal(
        // In a portal, fixed to the viewport: the page's own scroll container
        // would clip a panel that sits beside the content column.
        <div
          ref={panelRef}
          role="dialog"
          aria-label={tr("Ask AI about the selected area")}
          className="fixed z-50 space-y-2 overflow-y-auto rounded-lg border border-line bg-surface-raised p-3 shadow-overlay"
          style={{
            left: panelPos?.left ?? 0,
            top: panelPos?.top ?? 0,
            width: panelPos?.width ?? PANEL_WIDTH,
            maxHeight: 'calc(100vh - 16px)',
            visibility: panelPos ? 'visible' : 'hidden',
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted">{tr("Ask about the selected area")}</p>
            <button type="button" onClick={close} aria-label={tr("Close")} className="rounded-md p-1 text-muted hover:bg-surface-hover">
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
          {turns.map((turn, index) => (
            <div key={index} className={turn.role === 'user' ? 'text-sm font-semibold text-primary' : 'text-sm text-secondary'}>
              {turn.role === 'user' ? turn.text : <FormattedMessage content={turn.text} />}
            </div>
          ))}
          <div className="flex gap-2">
            <input
              value={text}
              onChange={(event) => setText(event.target.value)}
              onKeyDown={(event) => { if (event.key === 'Enter' && !busy) void ask(); }}
              maxLength={1000}
              placeholder={turns.length ? tr('Ask a follow-up') : tr('What do you want to know about this?')}
              autoFocus
              className="min-w-0 flex-1 rounded-md border border-strong bg-surface px-3 py-1.5 text-sm text-primary"
            />
            <button
              type="button"
              onClick={() => void ask()}
              disabled={busy || !text.trim()}
              className="inline-flex items-center gap-1.5 rounded-md bg-accent px-3 py-1.5 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-50"
            >
              {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
              {tr("Ask")}
            </button>
          </div>
          {error && <p role="alert" className="text-xs text-danger">{tr(error)}</p>}
        </div>,
        document.body,
      )}
      {error && !crop && <p role="alert" className="mt-1 text-xs text-danger">{tr(error)}</p>}
    </div>
  );
}
