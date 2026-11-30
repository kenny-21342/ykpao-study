import { test, expect } from '@playwright/test';
import { record, attachDiagnostics } from './helpers';

/**
 * Feature 1: a per-question scratchpad whose strokes survive a reload.
 *
 * Since 27 Nov (afa449e) the scratchpad is the answer box's "Write by hand"
 * mode rather than a separate collapsed panel. Storage is unchanged -- the
 * same per-question row, autosaved through /api/scratchpads -- so the
 * assertions below still hold; only the way in changed.
 *
 * The regression this exists to catch is not subtle: for the whole of the
 * batch that shipped it, *mounting* the canvas crashed the app into its error
 * boundary (an unstable ref feeding React state, plus a `useImperativeHandle`
 * with no dependency list). So the first assertion here is simply that the
 * panel opens at all and the app is still standing afterwards -- that alone
 * would have caught it.
 */

/** Open a question from the practice list and switch its answer box to handwriting. */
async function openScratchpad(page: import('@playwright/test').Page) {
  await page.goto('/?tab=practice');
  const firstQuestion = page.getByRole('button', { name: /Question \d+/ }).first();
  await expect(firstQuestion).toBeVisible({ timeout: 90_000 });
  await firstQuestion.click();

  // The choice is remembered per device; a fresh browser context starts on Type.
  const toggle = page.getByRole('tab', { name: /^Write by hand$/ }).first();
  await expect(toggle).toBeVisible({ timeout: 30_000 });
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-selected', 'true');

  const canvas = page.locator('canvas').first();
  await expect(canvas).toBeVisible({ timeout: 30_000 });
  return canvas;
}

/** Drag across the canvas, which is what commits a stroke (pointer-up). */
async function drawStroke(
  page: import('@playwright/test').Page,
  canvas: import('@playwright/test').Locator,
  from: { x: number; y: number },
  to: { x: number; y: number },
) {
  // Over a question scan the page is far taller than the window (2,000+ px),
  // and its top-left is the printed question, often scrolled out of view: a
  // mouse there hits nothing. Write where a student would, in the blank space
  // under the print, measured from the bottom edge once that is on screen.
  await canvas.evaluate((el) => el.scrollIntoView({ block: 'end' }));
  const box = await canvas.boundingBox();
  if (!box) throw new Error('scratchpad canvas has no box');
  const top = box.y + Math.max(0, box.height - 260);
  await page.mouse.move(box.x + from.x, top + from.y);
  await page.mouse.down();
  // Intermediate moves matter: a single move to the end point can be
  // coalesced into a stroke too short for perfect-freehand to render.
  await page.mouse.move(box.x + (from.x + to.x) / 2, top + (from.y + to.y) / 2, { steps: 4 });
  await page.mouse.move(box.x + to.x, top + to.y, { steps: 4 });
  await page.mouse.up();
}

test.describe('per-question scratchpad', () => {
  test('opens without taking the app down', async ({ page }, testInfo) => {
    const r = record(page);
    const canvas = await openScratchpad(page);

    await expect(canvas).toBeVisible();
    // The error boundary's copy. Its presence means the tree unmounted.
    await expect(page.getByText(/Something went wrong/i)).toHaveCount(0);
    expect(r.pageErrors, 'uncaught exceptions while mounting the scratchpad').toEqual([]);

    await attachDiagnostics(testInfo, r, page);
  });

  test('strokes survive a reload of the question', async ({ page }, testInfo) => {
    const r = record(page);
    const canvas = await openScratchpad(page);

    const saved = page.waitForResponse(
      (res) => res.url().includes('/api/scratchpads') && res.request().method() === 'PUT',
      { timeout: 60_000 },
    );
    await drawStroke(page, canvas, { x: 60, y: 40 }, { x: 220, y: 160 });
    // Autosave is debounced ~1.5s; waiting on the PUT is what makes this
    // deterministic rather than a sleep long enough to be flaky either way.
    const putResponse = await saved;
    expect(putResponse.status(), 'PUT /api/scratchpads').toBe(200);

    const url = page.url();
    await page.reload();
    if (page.url() !== url) await page.goto(url);

    // Read the row back through the API the panel itself loads from, keyed by
    // whichever of the three question refs this surface used.
    const body = putResponse.request().postDataJSON() as {
      pastPaperQuestionId?: number;
      bankQuestionId?: number;
      mockExamItemId?: string;
    };
    const refQuery = body.pastPaperQuestionId
      ? `pastPaperQuestionId=${body.pastPaperQuestionId}`
      : body.bankQuestionId
        ? `bankQuestionId=${body.bankQuestionId}`
        : `mockExamItemId=${body.mockExamItemId}`;

    const fetched = await page.request.get(`/api/scratchpads?${refQuery}`);
    expect(fetched.status(), 'GET /api/scratchpads').toBe(200);
    const json = (await fetched.json()) as {
      scratchpad?: { strokesJson?: { strokes?: unknown[] }; previewImageUrl?: string | null };
    };
    expect(json.scratchpad, 'a scratchpad row exists for this question').toBeTruthy();
    expect(json.scratchpad?.strokesJson?.strokes?.length ?? 0, 'strokes persisted').toBeGreaterThan(0);
    // The plan's explicit assertion: a real uploaded path, never a data: URL,
    // because grading reads this field.
    const preview = json.scratchpad?.previewImageUrl ?? '';
    if (preview) expect(preview.startsWith('data:'), 'preview is an uploaded file, not a data URL').toBe(false);

    expect(r.pageErrors).toEqual([]);
    await attachDiagnostics(testInfo, r, page);
  });
});
