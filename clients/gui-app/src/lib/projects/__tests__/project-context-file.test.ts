import { describe, expect, it } from "vitest";
import {
  noteFixtures,
  projectFixture,
} from "@/lib/projects/__tests__/project-fixtures";
import { buildProjectContextFile } from "@/lib/projects/project-context-file";
import type { ProjectNote } from "@/lib/projects/project-model";

function note(overrides: Partial<ProjectNote>): ProjectNote {
  return {
    id: "note-a",
    title: "Release steps",
    body: "Tag, then publish.",
    includeInNewTasks: true,
    updatedAt: 1,
    source: null,
    ...overrides,
  };
}

describe("buildProjectContextFile", () => {
  it("writes the name, description, repositories, instructions and included notes", () => {
    const file = buildProjectContextFile(
      projectFixture({
        description: "The storefront.",
        instructions: "Use pnpm.",
        folders: [
          {
            hostId: "host-a",
            workspacePath: "/work/web",
            name: "web",
            repo: { owner: "acme", repo: "web" },
          },
          {
            hostId: "host-b",
            workspacePath: "/srv/web",
            name: "web-copy",
            repo: { owner: "acme", repo: "web" },
          },
        ],
        notes: [
          note({}),
          note({
            id: "note-b",
            title: "Private",
            body: "Not for agents.",
            includeInNewTasks: false,
          }),
          note({ id: "note-c", title: "  ", body: "Loose end." }),
        ],
      }),
    );

    expect(file).toEqual({
      fileName: "project-context.md",
      text: [
        "# Project: Project A",
        "The storefront.",
        "## Repositories\n\n- acme/web",
        "## Instructions\n\nUse pnpm.",
        "## Notes\n\n### Release steps\n\nTag, then publish.\n\n### Untitled note\n\nLoose end.\n",
      ].join("\n\n"),
    });
  });

  it("leaves out empty sections and lists folder names when no repository is known", () => {
    expect(
      buildProjectContextFile(projectFixture({ instructions: "Use pnpm." }))
        ?.text,
    ).toBe("# Project: Project A\n\n## Instructions\n\nUse pnpm.\n");
    expect(
      buildProjectContextFile(
        projectFixture({
          description: "The storefront.",
          folders: [
            {
              hostId: "host-a",
              workspacePath: "/work/web",
              name: "web",
              repo: null,
            },
          ],
        }),
      )?.text,
    ).toBe(
      "# Project: Project A\n\nThe storefront.\n\n## Repositories\n\n- web\n",
    );
  });

  it("is null without a description, instructions or an included note, whatever folders there are", () => {
    expect(
      buildProjectContextFile(
        projectFixture({
          description: "  ",
          instructions: "\n",
          folders: [
            {
              hostId: "host-a",
              workspacePath: "/work/web",
              name: "web",
              repo: { owner: "acme", repo: "web" },
            },
          ],
          notes: [note({ includeInNewTasks: false })],
        }),
      ),
    ).toBeNull();
  });

  it("drops whole notes from the end over 200 KB of UTF-8 and names them in the last line", () => {
    // 20,000 two-byte characters each: eight notes fit by character count and
    // only five by bytes.
    const body = "é".repeat(20_000);
    const file = buildProjectContextFile(
      projectFixture({
        notes: noteFixtures(8).map((entry) => ({
          ...entry,
          body,
          includeInNewTasks: true,
        })),
      }),
    );
    if (file === null) throw new Error("expected a context file");

    expect(new TextEncoder().encode(file.text).length).toBeLessThanOrEqual(
      200 * 1024,
    );
    expect(file.text.match(/^### .*$/gm)).toEqual([
      "### note 0",
      "### note 1",
      "### note 2",
      "### note 3",
      "### note 4",
    ]);
    expect(file.text.split(body)).toHaveLength(6);
    expect(file.text.trimEnd().split("\n").at(-1)).toBe(
      "Notes left out to keep this file small: note 5, note 6, note 7",
    );
  });
});
