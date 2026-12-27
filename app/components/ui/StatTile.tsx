'use client';
import { useTranslations } from '@/app/components/Language';
import { cn } from './cn';

/**
 * One figure, borderless.
 *
 * The dashboard previously gave each of four equivalent numbers its own
 * bordered card and its own accent colour — blue, green, amber, purple — in a
 * tinted rounded-sm icon square. Four colours for four things that mean the same
 * kind of thing is decoration, and it accounted for four of the eleven-odd
 * boxes a student met on first load. These sit in a row divided by hairlines.
 *
 * Figures are tabular so columns of marks line up; IBM Plex has real tabular
 * figures but does not use them by default.
 */

export function StatTile({
  label,
  value,
  hint,
  delta,
  className,
}: {
  label: string;
  value: string;
  hint?: string;
  delta?: { value: string; direction: 'up' | 'down' | 'flat' };
  className?: string;
}) {
  const tr = useTranslations();
  return (
    <div
      className={cn(
        // `flex-1 basis-40` is what makes the figures span the row instead of
        // huddling at its left edge. Without it the tiles are content-width, so
        // four short numbers filled under half of a laptop-width dashboard and
        // the rest of the row read as missing content. The basis is also the
        // wrap point: below roughly 4x10rem the row breaks to two columns.
        'flex-1 basis-40 px-4 py-3 first:pl-0 last:pr-0 min-w-0',
        className,
      )}
    >
      <p className="text-xs font-medium uppercase tracking-wide text-muted truncate">{tr(label)}</p>
      <p className="mt-1 text-xl font-semibold text-primary tabular-nums">{value}</p>
      {(delta || hint) && (
        <p className="mt-0.5 text-xs truncate">
          {delta && (
            // Only a fall is coloured. A rise does not need to announce itself,
            // and colouring both turns the row back into a traffic light.
            <span className={delta.direction === 'down' ? 'text-danger' : 'text-muted'}>
              {delta.value}
            </span>
          )}
          {delta && hint && <span className="text-muted"> · </span>}
          {hint && <span className="text-muted">{hint}</span>}
        </p>
      )}
    </div>
  );
}

export function StatRow({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    // No negative margin: `first:pl-0` on the tile already pulls the first
    // figure flush with the column, so the two together outdented the whole row
    // 16px to the left of the heading above it and the card below it.
    <div className={cn('flex flex-wrap divide-x divide-subtle', className)}>{children}</div>
  );
}
