import { createContext } from "react";

/**
 * The Start page draft the workspace controls below belong to, whether or not
 * it exists yet; `null` on every other surface.
 */
export const LandingDraftKeyContext = createContext<string | null>(null);
