import {expect, test} from '@playwright/test';

test('a connection interruption leaves the catalog in place and clears on reconnect', async ({page, context}) => {
  await page.addInitScript(() => {
    localStorage.setItem('lowwin-language', 'en');
    localStorage.setItem('lowwin:introduction:v1', 'dismissed');
  });
  await page.goto('/');
  const hero = page.locator('[data-home-hero]');
  await expect(hero).toBeVisible();
  const top = await hero.evaluate(element => element.getBoundingClientRect().top);
  const notice = page.getByText('Internet connection lost.', {exact: true});
  await context.setOffline(true);
  try {
    await expect(notice).toBeVisible();
    await expect(page.getByRole('dialog', {name: /offline/i})).toHaveCount(0);
    expect(await hero.evaluate(element => element.getBoundingClientRect().top)).toBe(top);
  } finally {
    await context.setOffline(false);
  }
  await expect(notice).toBeHidden();
  await expect(hero).toBeVisible();
});
