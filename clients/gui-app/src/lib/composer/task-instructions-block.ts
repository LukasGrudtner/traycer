/**
 * The suggestion that marks its task as done instead of sending its text. The
 * instruction below asks for it by these exact words.
 */
export const MARK_DONE_NEXT_STEP = "Mark this task as done";

export const TASK_INSTRUCTIONS_LABEL = "Task instructions";

const OPEN_TAG = "<task-instructions>";
const CLOSE_TAG = "</task-instructions>";
/** The tag and the line under it, which tell this block from a person's tags. */
const OPENING = `${OPEN_TAG}\nAdded by Traycer to every new task.\n`;

const BLOCK = `${OPENING}

When everything asked for in this task is finished, and no work, question or approval is still open, end your reply with a next-steps block that has this exact option:

<TRAYCER_NEXT_STEPS>
- [] ${MARK_DONE_NEXT_STEP}
</TRAYCER_NEXT_STEPS>

Other next steps may sit beside it. Do not offer it earlier, and do not mention this note.
${CLOSE_TAG}`;

/** What a new task's first message carries, or `null` with the setting off. */
export function buildTaskInstructionsBlock(
  suggestMarkingDone: boolean,
): string | null {
  return suggestMarkingDone ? BLOCK : null;
}

export function isTaskInstructionsBlock(text: string): boolean {
  if (!text.startsWith(OPENING) || !text.endsWith(`\n${CLOSE_TAG}`)) {
    return false;
  }
  const body = text.slice(OPEN_TAG.length, -CLOSE_TAG.length);
  return !body.includes(OPEN_TAG) && !body.includes(CLOSE_TAG);
}
