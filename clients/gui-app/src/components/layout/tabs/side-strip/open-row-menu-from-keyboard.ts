import type { KeyboardEvent } from "react";

/**
 * The menu key and Shift+F10 open a row's right-click menu at the row, on
 * every platform: macOS sends no `contextmenu` of its own for them.
 */
export function openRowMenuFromKeyboard(
  event: KeyboardEvent<HTMLButtonElement>,
): void {
  if (event.key !== "ContextMenu" && !(event.key === "F10" && event.shiftKey)) {
    return;
  }
  event.preventDefault();
  const { left, bottom } = event.currentTarget.getBoundingClientRect();
  event.currentTarget.dispatchEvent(
    new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      clientX: left,
      clientY: bottom,
    }),
  );
}
