import { test, expect } from '@playwright/test';
import { record, attachDiagnostics, TEST_PASSWORD } from './helpers';

const EMAIL = process.env.E2E_EMAIL ?? 'e2e.tester@e2e.invalid';

test.describe('auth (signed out)', () => {
  test('protected APIs refuse an anonymous caller', async ({ request }) => {
    const paper = await request.get('/api/papers/1');
    expect(paper.status(), 'GET /api/papers/1 while signed out').toBe(401);

    const file = await request.get('/api/papers/1/file', { maxRedirects: 0 });
    expect(file.status(), 'GET /api/papers/1/file while signed out').toBe(401);

    const upload = await request.get('/uploads/does-not-exist.png', { maxRedirects: 0 });
    expect(upload.status(), 'GET /uploads/** while signed out').toBe(401);

    const extracted = await request.get('/extracted_images/does-not-exist.png', { maxRedirects: 0 });
    expect(extracted.status(), 'GET /extracted_images/** while signed out').toBe(401);

    const step = await request.get('/step-images/does-not-exist.png', { maxRedirects: 0 });
    expect(step.status(), 'GET /step-images/** while signed out').toBe(401);
  });

  test('wrong password is rejected with an error message', async ({ page }, testInfo) => {
    const r = record(page);
    await page.goto('/auth/login');
    await page.locator('input[type="email"]').first().fill(EMAIL);
    await page.locator('input[type="password"]').first().fill('definitely-not-the-password');
    await page.getByRole('button', { name: /sign in|log in/i }).first().click();
    await expect(page.getByText(/invalid email or password/i)).toBeVisible();
    expect(page.url()).toContain('/auth/login');
    await attachDiagnostics(testInfo, r, page);
  });

  test('login lands in the app and the session survives a reload', async ({ page }, testInfo) => {
    const r = record(page);
    await page.goto('/auth/login');
    await page.locator('input[type="email"]').first().fill(EMAIL);
    await page.locator('input[type="password"]').first().fill(TEST_PASSWORD);
    await page.getByRole('button', { name: /sign in|log in/i }).first().click();

    await expect(page.getByRole('navigation').getByRole('button', { name: /Search/ })).toBeVisible({ timeout: 60_000 });
    expect(new URL(page.url()).pathname).toBe('/');

    // Session persistence: full reload, then a fresh tab in the same context.
    await page.reload();
    await expect(page.getByRole('navigation').getByRole('button', { name: /Search/ })).toBeVisible({ timeout: 60_000 });

    const second = await page.context().newPage();
    await second.goto('/papers');
    // Scoped to `main`: the deployed build titles /papers twice, once in the
    // shell header and once in PaperBrowser, so an unscoped lookup is a
    // strict-mode violation. tests/app-chrome.test.ts fails on that duplicate
    // statically; here the point is only that the session survived a new tab.
    await expect(second.getByRole('main').getByRole('heading', { name: /past papers/i })).toBeVisible();
    const session = await second.request.get('/api/auth/session');
    expect(session.ok()).toBeTruthy();
    const body = await session.json();
    expect(body?.user?.email, 'session endpoint after reload').toBeTruthy();
    await second.close();

    await attachDiagnostics(testInfo, r, page);
  });

  test('guest preview opens the dashboard without fetching student data', async ({ page }) => {
    const privateRequests: string[] = [];
    page.on('request', request => {
      const path = new URL(request.url()).pathname;
      if (/^\/api\/(dashboard|account|learning|onboarding|bank|mock-exams|external-notes|discussions|papers|daily-challenge)\b/.test(path)) {
        privateRequests.push(path);
      }
    });
    await page.goto('/');
    await expect(page.getByText(/Available without an account/)).toBeVisible();
    await expect(page.getByRole('link', { name: 'Create Account' })).toHaveAttribute('href', '/auth/signup');
    await expect(page.getByRole('link', { name: 'Sign In' })).toHaveAttribute('href', '/auth/login');
    await page.getByRole('button', { name: 'Open practice' }).click();
    await expect(page.getByRole('heading', { name: 'Practice' })).toBeVisible();
    await page.getByRole('button', { name: /300 N/ }).click();
    await expect(page.getByText(/Correct!/)).toBeVisible();
    await expect(page.getByText('1 of 6 answered · 1 correct')).toBeVisible();
    for (const name of ['Study', 'Materials', 'Mock Exams', 'Discussion Board', 'Past Papers']) {
      await page.getByRole('navigation').getByText(name, { exact: true }).click();
      await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
      if (name === 'Materials') {
        const notes = page.locator('a[href^="https://review.ykpao.com/archives/"]');
        await expect(notes).toHaveCount(4);
      }
      if (name === 'Past Papers') await expect(page.locator('a[href^="/api/guest-papers/"]')).toHaveCount(6);
    }
    expect(privateRequests).toEqual([]);
  });

  test('only selected guest papers and mark schemes are public', async ({ request }) => {
    for (const code of ['0625', '0610', '0620']) {
      for (const type of ['qp', 'ms']) {
        const response = await request.get(`/api/guest-papers/${code}_s24_${type}_22.pdf`);
        expect(response.status()).toBe(200);
        expect((await response.body()).subarray(0, 5).toString()).toBe('%PDF-');
      }
    }
    expect((await request.get('/api/guest-papers/0625_s24_qp_21.pdf')).status()).toBe(404);
  });

  test('guest preview keeps account links and navigation accessible on mobile', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto('/');
    const header = page.getByRole('banner');
    await expect(header.getByText('Sign up')).toBeVisible();
    await expect(header.getByText('Sign in')).toBeVisible();
    await header.getByRole('button', { name: 'Open navigation' }).click();
    await page.getByRole('navigation').getByText('Study', { exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Study' })).toBeVisible();
  });
});

test('language changes preserve the guest answer and apply across routes', async ({ page }) => {
  await page.goto('/?tab=practice');
  await page.getByRole('button', { name: /300 N/ }).click();
  const picker = page.locator('header select').first();
  await picker.selectOption('zh-Hans');
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh-Hans');
  await expect(page.getByRole('heading', { name: '练习', exact: true })).toBeVisible();
  await expect(page.getByText(/回答正确！/)).toBeVisible();
  await picker.selectOption('zh-Hant');
  await expect(page.getByRole('heading', { name: '練習', exact: true })).toBeVisible();
  await expect(page.getByText(/回答正確！/)).toBeVisible();
  await page.goto('/papers');
  await expect(page.getByRole('heading', { name: '歷屆試題' })).toBeVisible();
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/auth/login');
  await expect(page.getByRole('heading', { name: '歡迎回來' })).toBeVisible();
  await page.locator('input[type=email]').fill('student@example.org');
  await page.getByRole('combobox', { name: '語言' }).selectOption('en');
  await expect(page.getByRole('heading', { name: 'Welcome Back' })).toBeVisible();
  await expect(page.locator('input[type=email]')).toHaveValue('student@example.org');
});
