import { createContext } from "react";

/**
 * The task of the main chat of the project the rows below are listed under,
 * `null` under any other header and outside the By project view.
 */
export const StripMainChatContext = createContext<string | null>(null);
