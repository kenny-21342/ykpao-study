import { test, expect } from '@playwright/test';

/**
 * Live smoke tests for the expanded question bank, Past Paper Browser split,
 * STEP/AMC/AIME Competitions Vault, and OAuth login error banners.
 *
 * Run against live production:
 *   E2E_BASE_URL=https://study.ykpao.com npx playwright test --config e2e/playwright.config.ts expansion-smoke
 */
test.describe('Expanded bank, competitions & auth smoke', () => {
  test('OAuth callback error banner renders on /auth/login', async ({ browser }) => {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    try {
      await page.goto('/auth/login?error=OAuthCallback');
      await expect(
        page.getByText(/Google sign-in expired or lost its session cookie/i),
      ).toBeVisible({ timeout: 20_000 });
    } finally {
      await ctx.close();
    }
  });

  test('Past Paper Browser splits Formal Curriculums vs Competitions & serves STEP + new A Level PDFs', async ({
    page,
    request,
  }) => {
    const catRes = await request.get('/api/papers/catalogue');
    expect(catRes.status()).toBe(200);
    const cat = await catRes.json();
    const boards = new Set((cat.curriculums ?? []).map((c: { board: string }) => c.board));
    expect(boards.has('CAIE')).toBe(true);
    expect(boards.has('IB')).toBe(true);
    expect(boards.has('STEP')).toBe(true);

    await page.goto('/papers');
    await expect(page.getByText(/Formal Curriculums/i)).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(/Competitions & Admissions/i)).toBeVisible();
    await expect(page.getByText(/something went wrong|application error/i)).toHaveCount(0);
  });

  test('All 5 new CAIE A Level subjects return published questions, summaries & drawable images', async ({
    request,
  }) => {
    for (const code of ['9701', '9700', '9706', '9609', '9990']) {
      const listRes = await request.get(`/api/bank/questions?subject=${code}&limit=5`);
      expect(listRes.status(), `list ${code}`).toBe(200);
      const list = await listRes.json();
      expect(list.total, `total ${code}`).toBeGreaterThan(500);
      expect(list.questions?.length, `page ${code}`).toBeGreaterThan(0);

      const first = list.questions[0];
      expect(first.summary, `summary present on ${code}`).toBeTruthy();

      const detailRes = await request.get(`/api/bank/questions?id=${first.id}`);
      expect(detailRes.status(), `detail ${code}`).toBe(200);
      const detailText = await detailRes.text();
      const assets = [...new Set(detailText.match(/\/bank_assets\/[0-9a-f]{2}\/[0-9a-f]{64}\.png/g) ?? [])];
      if (assets.length > 0) {
        const imgRes = await request.get(assets[0]);
        expect(imgRes.status(), `asset ${code} ${assets[0]}`).toBe(200);
      }
    }
  });

  test('Competitions API serves STEP 2009-2025 MS images, AMC/AIME answers & status/solution filters', async ({
    request,
  }) => {
    const metaRes = await request.get('/api/step?meta=1');
    expect(metaRes.status()).toBe(200);
    const meta = await metaRes.json();
    const byId = new Map<string, { count: number }>(
      (meta.competitions ?? []).map((c: { id: string; count: number }) => [c.id, c]),
    );
    for (const id of ['STEP', 'AMC8', 'AMC10', 'AMC12', 'AIME']) {
      expect(byId.get(id)?.count ?? 0, `count ${id}`).toBeGreaterThan(600);
    }

    // STEP inline mark schemes filter
    const stepMsRes = await request.get('/api/step?competition=STEP&hasSolution=1&limit=10');
    expect(stepMsRes.status()).toBe(200);
    const stepMs = await stepMsRes.json();
    expect(stepMs.total).toBeGreaterThanOrEqual(500);

    // Verify a 2012, 2018, and 2024 STEP MS image loads from R2
    for (const code of ['12-S1-Q1', '18-S2-Q1', '24-S2-Q1']) {
      const qRes = await request.get(`/api/step?competition=STEP&id=${code}`);
      expect(qRes.status(), `STEP ${code}`).toBe(200);
      const qJson = await qRes.json();
      expect(qJson.question?.solutionImageUrl, `MS url ${code}`).toBeTruthy();
      const imgRes = await request.get(qJson.question.solutionImageUrl);
      expect(imgRes.status(), `MS image ${code}`).toBe(200);
    }

    // AMC 12 unsolved + hasSolution filter returns clean choices and hasAnswer=true
    const amcRes = await request.get('/api/step?competition=AMC12&status=unsolved&hasSolution=1&limit=10');
    expect(amcRes.status()).toBe(200);
    const amc = await amcRes.json();
    expect(amc.questions?.length).toBeGreaterThan(0);
    for (const item of amc.questions) {
      expect(item.hasAnswer, `${item.code} hasAnswer`).toBe(true);
      expect(item.hasSolution, `${item.code} hasSolution`).toBe(true);
      if (Array.isArray(item.choices)) {
        for (const ch of item.choices) {
          expect(String(ch).startsWith('$}'), `clean choice ${item.code}`).toBe(false);
        }
      }
    }
  });

  test('Competitions Vault UI renders switcher, filters, and problem detail cleanly', async ({ page }) => {
    await page.goto('/?tab=questions');
    const compBtn = page.getByRole('button', { name: /Competitions/i }).first();
    await expect(compBtn).toBeVisible({ timeout: 30_000 });
    await compBtn.click();

    await expect(page.getByRole('button', { name: /Has mark scheme/i })).toBeVisible({ timeout: 20_000 });
    await page.getByRole('button', { name: /AMC 12/i }).first().click();
    await expect(page.getByLabel(/Filter by completion status/i)).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole('button', { name: /Has solution/i })).toBeVisible();
    await expect(page.getByText(/something went wrong|application error/i)).toHaveCount(0);
  });
});
