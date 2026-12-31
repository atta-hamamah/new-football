import { expect, test } from '@playwright/test';

test.use({ locale: 'ar-JO', viewport: { width: 844, height: 390 }, deviceScaleFactor: 1, hasTouch: true, isMobile: true });

test('Arabic: found by itself, from right to left, except for the match; and it can be changed', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/');
  await expect(page.locator('#play-cpu')).toHaveText('العب ضد الكمبيوتر', { timeout: 30_000 });
  const html = page.locator('html');
  await expect(html).toHaveAttribute('lang', 'ar');
  await expect(html).toHaveAttribute('dir', 'rtl');
  // No button of the home screen sticks out of its column.
  const out = await page.evaluate(() => {
    const col = document.querySelector('#play-cpu')!.parentElement!;
    const c = col.getBoundingClientRect();
    return [...col.querySelectorAll('button')].filter((b) => {
      const r = b.getBoundingClientRect();
      return r.left < c.left - 1 || r.right > c.right + 1;
    }).length;
  });
  expect(out).toBe(0);

  await page.click('#play-cpu');
  await page.waitForFunction(() => !!(window as unknown as { __match?: { view?: unknown } }).__match?.view);
  await expect(page.locator('.act.pass .on-ball')).toHaveText('تمرير');
  // The stick is on the left and the buttons on the right all the same, and my side of the scoreboard is on the left.
  const x = (s: string) => page.locator(s).evaluate((e) => e.getBoundingClientRect().left);
  expect(await x('.stick-zone')).toBeLessThan(await x('.act.pass'));
  expect(await x('.mside.l')).toBeLessThan(await x('.mside.r'));
  await expect(page.locator('.mside.l')).toContainText('أنت');
  await page.click('#pause');
  await expect(page.locator('#resume')).toHaveText('استئناف');
  await page.click('#quit');

  await page.click('#language');
  await expect(page.locator('#language-ar')).toHaveText('العربية');
  await page.click('#language-en');
  await expect(page.locator('#play-cpu')).toHaveText('Play the computer');
  await expect(html).toHaveAttribute('dir', 'ltr');
  // Picked by hand, it stays, whatever the phone is set to.
  await page.reload();
  await expect(page.locator('#play-cpu')).toHaveText('Play the computer', { timeout: 30_000 });
  expect(errors).toEqual([]);
});
