import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

describe("the app-wide hosts of the main chat's started tasks", () => {
  const root = readFileSync(
    resolve(__dirname, "../root-route-components.tsx"),
    "utf8",
  );
  const provided = root.slice(
    root.indexOf("<OrganizationProvider>"),
    root.indexOf("</OrganizationProvider>"),
  );

  it.each(["<MainChatStartHost />", "<ProjectTaskFirstMessages />"])(
    "mounts %s once, where it can label tasks",
    (host) => {
      expect(provided.split(host)).toHaveLength(2);
      expect(root.split(host)).toHaveLength(2);
    },
  );
});
