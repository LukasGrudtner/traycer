import { useMemo } from "react";
import type { ProjectContextAttach } from "@/components/chat/composer/project-context-attach-context";
import { useIsMobileViewport } from "@/hooks/ui/use-mobile-viewport";
import { buildProjectContextFile } from "@/lib/projects/project-context-file";
import {
  selectTaskProject,
  useProjectsStore,
} from "@/stores/projects/projects-store";

/**
 * Attaching the current context file of the project `epicId` is filed in,
 * through the composer's own file attach. `null` for a task in no project, a
 * project with nothing to attach, and on a phone, whose toolbar row has no room
 * for another control.
 */
export function useProjectContextAttach(input: {
  readonly epicId: string;
  readonly attachFiles: (files: ReadonlyArray<File>) => void;
  readonly attaching: boolean;
}): ProjectContextAttach | null {
  const { epicId, attachFiles, attaching } = input;
  const phone = useIsMobileViewport();
  const project = useProjectsStore((state) => selectTaskProject(state, epicId));
  const built = useMemo(
    () => (project === null ? null : buildProjectContextFile(project)),
    [project],
  );
  return useMemo(() => {
    if (phone || built === null) return null;
    return {
      attach: () => {
        attachFiles([
          new File([built.text], built.fileName, { type: "text/markdown" }),
        ]);
      },
      disabled: attaching,
    };
  }, [attachFiles, attaching, built, phone]);
}
