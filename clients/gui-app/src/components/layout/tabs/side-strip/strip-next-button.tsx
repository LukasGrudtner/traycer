import { use, type ReactNode } from "react";
import { useNavigate } from "@tanstack/react-router";
import { ArrowDown, Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { navigateToTabIntent } from "@/lib/tab-navigation";
import { tabResolveIntent } from "@/stores/tabs/registry";
import { StripNeedsYouContext } from "./strip-needs-you-context";
import {
  nextStopOf,
  stopKindOf,
  waitingSince,
  type StripNextStop,
} from "./strip-next-stop";
import { StripSectionsContext } from "./strip-sections-context";
import { oldestNeedsYouItem, type StripTabMember } from "./strip-sections";
import { useNeedsYouActivation } from "./use-needs-you-activation";

/**
 * The By project view's way to what needs the person, always above the list:
 * each click opens the task that has waited longest, then the next one. With
 * none waiting it walks the completed tasks not opened yet, and with none of
 * those it is gone.
 */
export function StripNextButton(props: {
  readonly activeItemId: string | null;
}): ReactNode {
  const stop = nextStopOf(use(StripSectionsContext), props.activeItemId);
  const open = useOpenStop();
  if (stop === null) return null;
  const waiting = stop.kind === "needs-input";
  const words = waiting
    ? `${stop.count === 1 ? "needs" : "need"} input`
    : "completed";
  return (
    <div className="shrink-0 px-2 pt-1 [-webkit-app-region:no-drag]">
      <Button
        type="button"
        variant={waiting ? "warning" : "muted-outline"}
        size="nav-row"
        data-testid="side-strip-next"
        className="w-full"
        onClick={() => {
          open(stop);
        }}
      >
        {waiting ? (
          <span
            aria-hidden
            className="size-1.5 shrink-0 rounded-full bg-warning"
          />
        ) : (
          <Check aria-hidden className="size-3.5 text-success-foreground" />
        )}
        <span className="min-w-0 flex-1 truncate text-start">
          {stop.count} {words}
        </span>
        {waiting ? "Next" : "Review"}
        <ArrowDown aria-hidden className="size-3.5" />
      </Button>
    </div>
  );
}

/**
 * Opens an entry's task: on its pending card when its request is loaded, else
 * its tab. A split pair opens on the half that has waited longest.
 */
function useOpenStop(): (stop: StripNextStop) => void {
  const navigate = useNavigate();
  const activatePrompt = useNeedsYouActivation();
  const { byEpic } = use(StripNeedsYouContext);
  return ({ entry, kind }) => {
    if (entry.kind === "prompt") {
      activatePrompt(entry.item.row);
      return;
    }
    const { tab, row } = entry.members
      .filter((member) => stopKindOf(member.row) === kind)
      .reduce(longerWaiting);
    const prompt =
      row.section === "needs-you" && tab.kind === "epic"
        ? oldestNeedsYouItem(byEpic.get(tab.epicId) ?? [])
        : null;
    if (prompt === null) {
      navigateToTabIntent(navigate, tabResolveIntent(tab), undefined);
    } else {
      activatePrompt(prompt.row);
    }
  };
}

function longerWaiting(a: StripTabMember, b: StripTabMember): StripTabMember {
  return waitingSince(b.row) < waitingSince(a.row) ? b : a;
}
