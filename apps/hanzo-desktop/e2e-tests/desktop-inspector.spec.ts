import { expect, test } from '@playwright/test';

test('rounded desktop body, live draft context, and remote setup', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/?guest=1');
  const toggle = page.getByRole('button', {
    name: 'Environment and context',
    exact: true,
  });
  await toggle.click();
  const inspector = page.getByRole('complementary', {
    name: 'Environment and context inspector',
  });
  await expect(inspector).toBeVisible();
  await expect(page.locator('[data-slot="pane"]').first()).toHaveCSS(
    'border-radius',
    '18px',
  );
  await page
    .getByRole('textbox', { name: 'Ask anything' })
    .fill('Inspect this draft without sending it.');
  await expect(
    inspector.locator('.metric').filter({ hasText: /^Draft/ }),
  ).not.toHaveText('Draft0');
  await expect(
    inspector.getByLabel('Remote control setup commands'),
  ).toContainText('hanzo link');
  await expect(inspector.getByRole('switch')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(inspector).toHaveCount(0);
  await expect(toggle).toBeFocused();
  await expect(page.getByRole('textbox', { name: 'Ask anything' })).toHaveValue(
    'Inspect this draft without sending it.',
  );
});

test('inspector fits a narrow window and returns focus on close', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?guest=1');
  const toggle = page.getByRole('button', {
    name: 'Environment and context',
    exact: true,
  });
  await toggle.click();
  await expect(page.getByRole('complementary')).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - innerWidth,
    ),
  ).toBe(0);
  await page.getByRole('button', { name: 'Close inspector' }).click();
  await expect(toggle).toBeFocused();
  await page.getByRole('button', { name: 'Open sidebar', exact: true }).click();
  await expect(page.locator('[data-slot="drawer"]')).toBeVisible();
});
