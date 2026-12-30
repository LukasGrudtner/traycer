/** The longest the command that writes one summary may run on the host. */
export const SUMMARY_COMMAND_TIMEOUT_MS = 45_000;

/** Response allowance for `host.oneOffShell.run`: the command's own limit and 15s for transport. */
export const ONE_OFF_SHELL_RESPONSE_TIMEOUT_MS =
  SUMMARY_COMMAND_TIMEOUT_MS + 15_000;
