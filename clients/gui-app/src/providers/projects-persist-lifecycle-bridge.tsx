import { useCallback, type ReactNode } from "react";
import {
  useAuthIdentityTransition,
  type AuthIdentityTransition,
} from "@/hooks/auth/use-auth-identity-transition";
import { projectsKey } from "@/lib/persist";
import { useAuthStore } from "@/stores/auth/auth-store";
import { useProjectsStore } from "@/stores/projects/projects-store";

/**
 * Points the projects store at the signed-in account's projects. Unlike the
 * other account-scoped bridges it never clears on sign-out: projects are what
 * the person wrote, and are there again at the next sign-in.
 */
export function ProjectsPersistLifecycleBridge(): ReactNode {
  const status = useAuthStore((state) => state.status);
  const userId = useAuthStore((state) => state.profile?.userId ?? null);

  const onTransition = useCallback((transition: AuthIdentityTransition) => {
    useProjectsStore.persist.setOptions({
      name: projectsKey(
        transition.kind === "signedOut" ? null : transition.userId,
      ),
    });
    void useProjectsStore.persist.rehydrate();
  }, []);

  useAuthIdentityTransition(status, userId, onTransition);

  return null;
}
