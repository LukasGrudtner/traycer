import { History } from "lucide-react";
import { HistoryModalContent } from "@/components/epics/history-modal-content";
import { TaskReopenWindowContext } from "@/hooks/tasks/task-reopen-window-context";
import type { SystemOverlayModule } from "@/stores/tabs/system-overlay-registry";

export const historyOverlayModule: SystemOverlayModule<"history"> = {
  kind: "history",
  label: "History",
  Icon: History,
  renderBody: (_active, onClose) => (
    <TaskReopenWindowContext value={onClose}>
      <HistoryModalContent onSelectEpic={onClose} />
    </TaskReopenWindowContext>
  ),
  // Radix captures Escape before the input receives it. Keep the modal open
  // for the focused desktop search; the input alone clears and consumes it.
  consumeEscape: () => {
    const input = document.activeElement;
    return (
      input instanceof HTMLInputElement &&
      input.hasAttribute("data-history-search-clear-on-escape") &&
      input.value.length > 0
    );
  },
  // The search and filters live in a store that outlives the modal, and the
  // promotion carries them into the tab's address: nothing to hand over.
  promotion: {
    prepare: () => undefined,
    abandon: () => undefined,
  },
};
