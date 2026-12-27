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

test("fits a folded project's tally and name side by side at the narrowest width, and its New task button on hover without moving the name", async ({
  page,
}) => {
  await openStrip(page);
  const header = page.getByTestId("side-strip-project-header-website");
  await header.getByRole("button", { name: "Collapse Website" }).click();
  await page.mouse.move(899, 419);
  await nextFrames(page, 2);

  const title = header.getByText("Website", { exact: true });
  const name = await boxOf(title);
  const tally = await boxOf(header.getByTestId("side-strip-project-tally"));
  expect(
    await title.evaluate((node) => node.scrollWidth <= node.clientWidth),
  ).toBe(true);
  expect(tally.x).toBeGreaterThan((await boxOf(header)).x);
  expect(tally.x + tally.width).toBeLessThanOrEqual(name.x);

  await header.hover();
  await nextFrames(page, 2);

  const add = await boxOf(
    header.getByRole("button", { name: "New task in Website" }),
  );
  expect(await boxOf(title)).toEqual(name);
  expect(add.x + add.width).toBeLessThanOrEqual(name.x);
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

test("keeps a completed row on one line, and swaps its time for the close on hover without moving its name", async ({
  page,
}) => {
  await openStrip(page);
  const row = page.getByTestId("tab-epic-fixture-release");
  const title = row.getByTestId("side-tab-title");
  const close = row.getByTestId("tab-close-epic-fixture-release");
  const before = await boxOf(title);
  expect((await boxOf(row)).height).toBe(32);
  const mark = await boxOf(row.getByTestId("side-tab-mark"));
  expect(mark.x + mark.width).toBeLessThanOrEqual(before.x);

  await row.hover();

  await expect(close).toBeInViewport();
  await expect(row.getByTestId("side-tab-section-time")).toBeAttached();
  await expect
    .poll(() =>
      close.evaluate((node) =>
        node.parentElement === null
          ? null
          : getComputedStyle(node.parentElement).opacity,
      ),
    )
    .toBe("1");
  expect(await boxOf(title)).toEqual(before);
});

test("sets each project apart from the rows above it", async ({ page }) => {
  await openStrip(page);
  const runs = page.locator("[data-strip-run]");
  const first = runs.first();
  const lastRow = await boxOf(first.getByRole("tab").last());
  const nextHeader = await boxOf(runs.nth(1));

  expect(nextHeader.y - (lastRow.y + lastRow.height)).toBeGreaterThanOrEqual(
    16,
  );
});
