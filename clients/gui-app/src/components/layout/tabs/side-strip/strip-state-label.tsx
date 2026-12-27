import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import {
  SIDE_STRIP_NESTED_ROW_CLASS,
  SIDE_STRIP_STATE_LABEL_CLASS,
} from "./side-strip-tokens";
import { STRIP_SECTION_LABEL, type StripSection } from "./strip-sections";

const STATE_LABEL: Readonly<Record<StripSection, string>> = {
  ...STRIP_SECTION_LABEL,
  "to-review": "Done",
  working: "Running",
};

/** What a group's tasks under it are doing, in the By project view. Not a tab. */
export function StripStateLabel(props: {
  readonly section: StripSection;
  /** Under a project's header, where its rows start. */
  readonly indented: boolean;
}): ReactNode {
  return (
    <div
      data-testid={`side-strip-state-${props.section}`}
      className={cn(
        SIDE_STRIP_STATE_LABEL_CLASS,
        props.indented ? SIDE_STRIP_NESTED_ROW_CLASS : "ps-2",
        props.section === "needs-you"
          ? "text-warning-foreground"
          : "text-muted-foreground",
      )}
    >
      {STATE_LABEL[props.section]}
    </div>
  );
}
