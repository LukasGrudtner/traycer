import { createContext } from "react";

export interface ProjectContextAttach {
  readonly attach: () => void;
  /** The next message carries the context already. */
  readonly disabled: boolean;
}

/**
 * What the composer's Attach control offers beside it. `null`, the default,
 * draws nothing: only a chat composer with project context to send provides it.
 */
export const ProjectContextAttachContext =
  createContext<ProjectContextAttach | null>(null);
