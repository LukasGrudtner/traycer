import { createContext } from "react";

export interface ProjectContextAttach {
  readonly attach: () => void;
  /** Files are still on their way into the message. */
  readonly disabled: boolean;
}

/**
 * What the composer's Attach control offers beside it. `null`, the default,
 * draws nothing: only a chat composer with a project file to attach provides it.
 */
export const ProjectContextAttachContext =
  createContext<ProjectContextAttach | null>(null);
