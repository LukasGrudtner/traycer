import { expect, test, type Locator, type Page } from "@playwright/test";

import { fixture, nextFrames } from "./support/fixtures.ts";

// The By project view's states in real Chrome: the claims only real layout
// answers. Which task is where, the tally's words and what Next opens are in
// `side-tab-strip.test.tsx`.

test.use({ viewport: { width: 900, height: 420 } });

async function openStrip(page: Page): Promise<void> {
  await page.goto(
    `${fixture("side-tab-strip")}?edge=left&scene=sections&view=project`,
  );
  await page.waitForFunction("window.__sideTabStripProbe?.ready === true");
  await page.evaluate("window.__sideTabStripProbe.setWidth(240)");
  await nextFrames(page, 4);
}

async function boxOf(locator: Locator) {
  const box = await locator.boundingBox();
  if (box === null) throw new Error(`no layout box for ${locator.toString()}`);
  return box;
}

test("fits a folded project's name and tally side by side at the narrowest width, clear of its New task button", async ({
  page,
}) => {
  await openStrip(page);
  const header = page.getByTestId("side-strip-project-header-website");
  await header.getByRole("button", { name: "Collapse Website" }).click();

  const title = header.getByText("Website", { exact: true });
  const name = await boxOf(title);
  const tally = await boxOf(header.getByTestId("side-strip-project-tally"));
  const add = await boxOf(
    header.getByRole("button", { name: "New task in Website" }),
  );

  expect(
    await title.evaluate((node) => node.scrollWidth <= node.clientWidth),
  ).toBe(true);
  expect(name.x + name.width).toBeLessThanOrEqual(tally.x);
  expect(tally.x + tally.width).toBeLessThanOrEqual(add.x);
});

test("keeps Next in place while the list scrolls under it", async ({
  page,
}) => {
  await openStrip(page);
  const next = page.getByTestId("side-strip-next");
  const list = page.getByTestId("header-tab-strip-scroll");
  const before = await boxOf(next);

  const scrolled = await list.evaluate((node) => {
    node.scrollTop = node.scrollHeight;
    return node.scrollTop;
  });
  await nextFrames(page, 2);

  expect(scrolled).toBeGreaterThan(0);
  expect(await boxOf(next)).toEqual(before);
  expect(before.y + before.height).toBeLessThanOrEqual((await boxOf(list)).y);
});

test("shows a finished row's Mark reviewed on hover, beside its close, without changing the row's height", async ({
  page,
}) => {
  await openStrip(page);
  const row = page.getByTestId("tab-epic-fixture-release");
  const review = row.getByTestId("side-tab-review");
  const before = await boxOf(row);
  expect(before.height).toBe(52);

  await row.hover();

  await expect(review).toBeVisible();
  const close = await boxOf(row.getByTestId("tab-close-epic-fixture-release"));
  const button = await boxOf(review);
  expect(button.x + button.width).toBeLessThanOrEqual(close.x);
  expect((await boxOf(row)).height).toBe(52);
});
