/** A project's context as an earlier build wrote it into a message. */
export function oldProjectContextBlock(
  projectName: string,
  instructions: string,
): string {
  return [
    "<project-context>",
    "This task belongs to the project below. This is its background.",
    "",
    `# Project: ${projectName}`,
    "",
    "## Instructions",
    instructions,
    "</project-context>",
  ].join("\n");
}
