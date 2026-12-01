import { test, expect } from '@playwright/test';
import { record, attachDiagnostics } from './helpers';

/**
 * Syllabus progress (Practice) and Today's 10 minutes (home).
 *
 * Both read the signed-in student's own attempts, so these assert on shape and
 * on the card rendering, not on particular questions: the set changes daily.
 */
test.describe('practice progress', () => {
  test("today's set comes back for the student, sized for ten minutes", async ({ request }) => {
    const res = await request.get('/api/today?tz=Asia/Hong_Kong');
    expect(res.status()).toBe(200);
    const data = await res.json();
    expect(data.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    if (data.set) {
      expect(data.set.questions.length).toBeGreaterThanOrEqual(2);
      expect(data.set.questions.length).toBeLessThanOrEqual(4);
      for (const q of data.set.questions) expect(q.marks).toBeLessThanOrEqual(6);
    } else {
      expect(['no-courses', 'no-questions']).toContain(data.reason);
    }
  });

  test('syllabus progress lists topics with counts for a subject', async ({ request }) => {
    const filters = await (await request.get('/api/bank/questions?action=filters&scope=all')).json();
    const physics = filters.subjects.find((s: { name: string }) => /^Physics \(IB HL\)/.test(s.name))
      ?? filters.subjects[0];
    const res = await request.get(`/api/bank/questions?action=syllabus&subject=${physics.id}`);
    expect(res.status()).toBe(200);
    const { topics } = await res.json();
    expect(topics.length).toBeGreaterThan(0);
    for (const t of topics) {
      expect(t.total).toBeGreaterThan(0);
      expect(t.done).toBeLessThanOrEqual(t.total);
    }
  });

  test("the home dashboard shows Today's minutes card", async ({ page }, testInfo) => {
    const r = record(page);
    await page.goto('/?tab=dashboard');
    await expect(page.getByRole('heading', { name: /Today's \d+ minutes/ })).toBeVisible({ timeout: 90_000 });
    expect(r.pageErrors).toEqual([]);
    await attachDiagnostics(testInfo, r, page);
  });
});
