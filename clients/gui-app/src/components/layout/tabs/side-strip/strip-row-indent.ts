import { createContext } from "react";

/**
 * Whether the expanded rows below are listed under a header, and so start in
 * from it: the By project view's rows under a project.
 */
export const StripRowIndentContext = createContext(false);
