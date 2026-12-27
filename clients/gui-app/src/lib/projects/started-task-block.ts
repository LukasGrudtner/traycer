export const STARTED_TASK_LABEL = "Started by the main chat";

const OPEN_TAG = "<traycer-started-task>";
const CLOSE_TAG = "</traycer-started-task>";
/** The tag and the line under it, which tell this block from a person's tags. */
const OPENING = `${OPEN_TAG}\nAdded by Traycer to a task the main chat started.\n`;

/** What the agent of a task the main chat started is told about reporting. */
export function buildStartedTaskBlock(mainChat: {
  readonly taskId: string;
  /** The id of the main chat's agent, which is its chat's id. */
  readonly agentId: string;
}): string {
  return `${OPENING}
The main chat of this project started this task. Its task id is ${mainChat.taskId} and its agent id is ${mainChat.agentId}.

Send it one short message with traycer_send_message:
- when you start, with your own task id and agent id (traycer_get_self gives them),
- when you are blocked,
- when you finish, with the result, the branch and the pull request.

Do not expect a reply.
${CLOSE_TAG}`;
}

export function isStartedTaskBlock(text: string): boolean {
  return (
    text.startsWith(OPENING) &&
    text.endsWith(`\n${CLOSE_TAG}`) &&
    text.indexOf(OPEN_TAG, 1) === -1 &&
    text.indexOf(CLOSE_TAG) === text.length - CLOSE_TAG.length
  );
}
