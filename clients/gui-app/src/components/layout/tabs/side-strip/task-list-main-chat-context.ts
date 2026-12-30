import { createContext } from "react";

/**
 * The task of the main chat of the project the rows below are listed under,
 * `null` under any other heading and outside Group by Project.
 */
export const TaskListMainChatContext = createContext<string | null>(null);
