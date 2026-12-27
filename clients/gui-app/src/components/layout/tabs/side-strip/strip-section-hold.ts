import { useEffect, useMemo, useState } from "react";
import {
  PROJECT_STATES,
  type ProjectState,
  type StripStatesByItem,
} from "./strip-project-states";
import {
  regroupEntries,
  STRIP_SECTIONS,
  type StripSection,
  type StripSectionEntry,
  type StripSectionGroup,
} from "./strip-sections";

/** The run a row is drawn in: a section, or a state in the By project view. */
export type StripLane = StripSection | ProjectState;

/** A row the person is on, and the run it is drawn in right now. */
export interface StripSectionHold {
  readonly itemId: string;
  readonly lane: StripLane;
}

const LANES: ReadonlyArray<StripLane> = [...STRIP_SECTIONS, ...PROJECT_STATES];

const FRAME_SELECTOR = "[data-strip-item-id][data-strip-lane]";

/** The row frame holding `target`, as a hold. */
function holdOf(target: EventTarget | null): StripSectionHold | null {
  if (!(target instanceof Element)) return null;
  const frame = target.closest(FRAME_SELECTOR);
  const itemId = frame?.getAttribute("data-strip-item-id");
  const drawn = frame?.getAttribute("data-strip-lane");
  const lane = LANES.find((one) => one === drawn);
  if (itemId === undefined || itemId === null || lane === undefined) {
    return null;
  }
  return { itemId, lane };
}

function sameHold(
  a: StripSectionHold | null,
  b: StripSectionHold | null,
): boolean {
  return a?.itemId === b?.itemId && a?.lane === b?.lane;
}

/**
 * The rows the person is on: the one under the pointer and the one holding
 * keyboard focus, each with the run it is drawn in. Read from the
 * scroller's events, so the rows themselves carry nothing. Mouse focus does not
 * count: a clicked row keeps focus without the person still being on it.
 */
export function useStripSectionHolds(
  scroller: HTMLElement | null,
): ReadonlyArray<StripSectionHold> {
  const [pointer, setPointer] = useState<StripSectionHold | null>(null);
  const [focus, setFocus] = useState<StripSectionHold | null>(null);
  useEffect(() => {
    if (scroller === null) return;
    const hold =
      (next: StripSectionHold | null) =>
      (held: StripSectionHold | null): StripSectionHold | null =>
        sameHold(held, next) ? held : next;
    const onPointerOver = (event: PointerEvent): void => {
      setPointer(hold(holdOf(event.target)));
    };
    const onPointerLeave = (): void => {
      setPointer(hold(null));
    };
    const onFocusIn = (event: FocusEvent): void => {
      const { target } = event;
      setFocus(
        hold(
          target instanceof Element && target.matches(":focus-visible")
            ? holdOf(target)
            : null,
        ),
      );
    };
    const onFocusOut = (event: FocusEvent): void => {
      // Focus moving between one row's own controls is still that row.
      const leaving = holdOf(event.target);
      if (
        leaving !== null &&
        holdOf(event.relatedTarget)?.itemId === leaving.itemId
      ) {
        return;
      }
      setFocus(hold(null));
    };
    scroller.addEventListener("pointerover", onPointerOver);
    scroller.addEventListener("pointerleave", onPointerLeave);
    scroller.addEventListener("focusin", onFocusIn);
    scroller.addEventListener("focusout", onFocusOut);
    return () => {
      scroller.removeEventListener("pointerover", onPointerOver);
      scroller.removeEventListener("pointerleave", onPointerLeave);
      scroller.removeEventListener("focusin", onFocusIn);
      scroller.removeEventListener("focusout", onFocusOut);
    };
  }, [scroller]);
  return useMemo(
    () =>
      [pointer, focus].filter(
        (held): held is StripSectionHold => held !== null,
      ),
    [pointer, focus],
  );
}

/**
 * The sections with each held row kept in the section it was drawn in, among
 * that section's rows in the strip's order. A held row still says what is true
 * of it, so a task that finished under the pointer reads "Finished" where it
 * was, and moves when the pointer leaves. Returns `sections` itself when nothing
 * is out of place.
 */
export function holdInPlace(
  sections: ReadonlyArray<StripSectionGroup>,
  holds: ReadonlyArray<StripSectionHold>,
): ReadonlyArray<StripSectionGroup> {
  const held = new Map(
    holds.map(({ itemId, lane }) => [
      itemId,
      STRIP_SECTIONS.find((section) => section === lane),
    ]),
  );
  const entries = sections.flatMap((group) => group.entries);
  const placed = entries.map((entry): StripSectionEntry => {
    if (entry.kind !== "tabs") return entry;
    const section = held.get(entry.itemId);
    return section === undefined || section === entry.section
      ? entry
      : { ...entry, section };
  });
  if (placed.every((entry, index) => entry === entries[index])) return sections;
  return regroupEntries(placed);
}

/** The By project view's {@link holdInPlace}: each held row keeps its state. */
export function holdStates(
  states: StripStatesByItem,
  holds: ReadonlyArray<StripSectionHold>,
): StripStatesByItem {
  const held = holds.flatMap(({ itemId, lane }) => {
    const state = PROJECT_STATES.find((one) => one === lane);
    return state === undefined || !states.has(itemId)
      ? []
      : [[itemId, state] as const];
  });
  return held.every(([id, state]) => states.get(id) === state)
    ? states
    : new Map([...states, ...held]);
}

const NONE_HELD: ReadonlyMap<string, number> = new Map();

/**
 * `recency` with each held row's as it was when the person came to it, so a
 * task that starts, stops or finishes under the pointer keeps its place among
 * its section's rows too, and moves when the pointer leaves.
 */
export function useHeldRecency(
  recency: ReadonlyMap<string, number>,
  holds: ReadonlyArray<StripSectionHold>,
): ReadonlyMap<string, number> {
  const [held, setHeld] = useState(NONE_HELD);
  const ids = new Set(holds.map((hold) => hold.itemId));
  if (ids.size !== held.size || [...ids].some((id) => !held.has(id))) {
    setHeld(
      new Map(
        [...ids].map((id) => [id, held.get(id) ?? recency.get(id) ?? Infinity]),
      ),
    );
  }
  return useMemo(
    () => (held.size === 0 ? recency : new Map([...recency, ...held])),
    [recency, held],
  );
}
