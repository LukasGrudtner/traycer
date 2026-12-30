import { createContext } from "react";

/**
 * Closes the window a task list is shown in, which would otherwise cover the
 * tab a reopened task opens in. `null` where the list is not in a window.
 */
export const TaskReopenWindowContext = createContext<(() => void) | null>(null);
