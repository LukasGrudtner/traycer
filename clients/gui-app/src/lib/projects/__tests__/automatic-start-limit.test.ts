import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { persistKey } from "@/lib/persist";
import {
  AUTOMATIC_STARTS_PER_HOUR,
  takeAutomaticStartSlot,
} from "@/lib/projects/automatic-start-limit";

const HOUR_MS = 60 * 60 * 1_000;

function take(chatId: string, requestId: string): Promise<boolean> {
  return takeAutomaticStartSlot({ chatId, requestId });
}

async function fill(chatId: string): Promise<void> {
  for (let index = 0; index < AUTOMATIC_STARTS_PER_HOUR; index += 1) {
    await expect(take(chatId, `request-${index}`)).resolves.toBe(true);
  }
}

beforeEach(() => {
  window.localStorage.clear();
  vi.useFakeTimers();
  vi.setSystemTime(10 * HOUR_MS);
});

afterEach(() => {
  vi.useRealTimers();
  window.localStorage.clear();
});

describe("takeAutomaticStartSlot", () => {
  it("counts a request once however often it asks", async () => {
    await take("chat", "request-0");

    await fill("chat");

    await expect(take("chat", "request-0")).resolves.toBe(true);
    await expect(take("chat", "one-more")).resolves.toBe(false);
  });

  it("frees a slot an hour after it was taken", async () => {
    await fill("chat");

    vi.setSystemTime(11 * HOUR_MS - 1);
    await expect(take("chat", "one-more")).resolves.toBe(false);
    vi.setSystemTime(11 * HOUR_MS);
    await expect(take("chat", "one-more")).resolves.toBe(true);
  });

  it("takes a count it cannot read for a full one, for an hour", async () => {
    window.localStorage.setItem(
      `${persistKey("project-automatic-starts:")}chat`,
      "not a count",
    );

    await expect(take("chat", "request-0")).resolves.toBe(false);

    vi.setSystemTime(11 * HOUR_MS - 1);
    await expect(take("chat", "request-0")).resolves.toBe(false);
    vi.setSystemTime(11 * HOUR_MS);
    await expect(take("chat", "request-0")).resolves.toBe(true);
  });

  it("counts each main chat apart", async () => {
    await fill("chat");

    await expect(take("other-chat", "one-more")).resolves.toBe(true);
  });
});
