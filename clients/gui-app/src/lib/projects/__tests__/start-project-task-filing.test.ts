/**
 * After the create: the task's place in the project and its labels, whose
 * failure does not undo the task.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  selectProject,
  useProjectsStore,
} from "@/stores/projects/projects-store";
import {
  customLabel,
  fakeComputer,
  onlyCreate,
  request,
  resetStartTaskState,
  seedProject,
  signIn,
  start,
  type FakeComputer,
} from "@/lib/projects/__tests__/start-task-fixtures";

let computer: FakeComputer;

beforeEach(() => {
  resetStartTaskState();
  signIn();
  seedProject({ name: "Billing", color: "#112233" });
  computer = fakeComputer();
});

afterEach(() => {
  computer.queryClient.clear();
  resetStartTaskState();
});

function project() {
  const found = selectProject(useProjectsStore.getState(), "project-a");
  if (found === null) throw new Error("expected the project");
  return found;
}

function attached(taskId: string): string[] {
  return (computer.taskLabels.get(taskId) ?? []).map((label) => label.labelId);
}

function catalogCommands() {
  return computer.commands.filter((command) => command.kind === "catalog");
}

describe("filing", () => {
  it("files the task in the project as started by the main chat", async () => {
    await expect(start(computer, request({}))).resolves.toMatchObject({
      filed: true,
    });

    expect(project().tasks).toEqual([
      expect.objectContaining({
        taskId: onlyCreate(computer).request.epic.id,
        title: "Add the export",
        startedByMainChat: true,
      }),
    ]);
  });

  it("leaves a task where the person has since put it", async () => {
    await start(computer, request({}));
    const taskId = onlyCreate(computer).request.epic.id;
    useProjectsStore.setState({
      projects: [
        { ...project(), tasks: [] },
        {
          ...project(),
          id: "project-b",
          tasks: [
            { taskId, title: "Moved", addedAt: 1, startedByMainChat: true },
          ],
        },
      ],
    });
    // Its record is lost, so the request is asked again and finds the task.
    window.localStorage.clear();
    computer.task = "exists";

    await expect(start(computer, request({}))).resolves.toMatchObject({
      status: "started",
      filed: true,
    });

    expect(project().tasks).toEqual([]);
    expect(computer.creates).toHaveLength(1);
  });
});

describe("the project's label", () => {
  it("is made with the project's name and colour, remembered and attached", async () => {
    await expect(start(computer, request({}))).resolves.toMatchObject({
      labels: ["Billing"],
      failedLabels: [],
    });

    const { labelId } = project();
    expect(computer.catalog).toEqual([
      expect.objectContaining({ labelId, name: "Billing", color: "#112233" }),
    ]);
    expect(attached(onlyCreate(computer).request.epic.id)).toEqual([labelId]);
  });

  it("reuses the account's label of that name", async () => {
    computer.catalog = [customLabel("label-billing", "billing")];

    await start(computer, request({}));

    expect(catalogCommands()).toEqual([]);
    expect(project().labelId).toBe("label-billing");
    expect(attached(onlyCreate(computer).request.epic.id)).toEqual([
      "label-billing",
    ]);
  });

  it("follows the remembered label whatever it is now called", async () => {
    computer.catalog = [customLabel("label-old", "Payments")];
    seedProject({ name: "Billing", labelId: "label-old" });

    await expect(start(computer, request({}))).resolves.toMatchObject({
      labels: ["Payments"],
    });
    expect(catalogCommands()).toEqual([]);
  });

  it("is one for two tasks started at once", async () => {
    await Promise.all([
      start(computer, request({})),
      start(computer, request({ blockIndex: 1 })),
    ]);

    expect(computer.catalog).toHaveLength(1);
  });

  it.each([
    { account: "has a Done label", catalog: ["Done"] },
    { account: "has none yet", catalog: [] },
  ])(
    "is not made for a project called Done when the account $account",
    async ({ catalog }) => {
      seedProject({ name: " done ", labelId: null });
      computer.catalog = catalog.map((name) => customLabel("label-done", name));

      await expect(
        start(computer, request({ labelNames: ["done"] })),
      ).resolves.toMatchObject({
        status: "started",
        labels: [],
        unknownLabels: ["done"],
        failedLabels: [],
      });
      expect(computer.commands).toEqual([]);
    },
  );
});

describe("requested labels", () => {
  it("attaches existing ones without case and reports the unknown", async () => {
    computer.catalog = [
      customLabel("label-urgent", "Urgent"),
      customLabel("label-done", "Done"),
      customLabel("label-dismissed", "Dismissed"),
      { ...customLabel("label-theirs", "Theirs"), ownerId: "someone-else" },
    ];

    await expect(
      start(
        computer,
        request({
          labelNames: [
            "urgent",
            "URGENT",
            "nope",
            "done",
            "dismissed",
            "theirs",
            "billing",
          ],
        }),
      ),
    ).resolves.toMatchObject({
      labels: ["Billing", "Urgent"],
      unknownLabels: ["nope", "done", "dismissed", "theirs"],
      failedLabels: [],
    });
    const created = catalogCommands();
    expect(created).toHaveLength(1);
    expect(attached(onlyCreate(computer).request.epic.id)).toEqual([
      project().labelId,
      "label-urgent",
    ]);
  });
});

describe("a label that fails after the create", () => {
  it("keeps the task, and only the person's retry attaches it", async () => {
    computer.catalog = [customLabel("label-urgent", "Urgent")];
    computer.refuses = (action) => action.kind === "labels";
    const named = { labelNames: ["urgent"] };

    await expect(start(computer, request(named))).resolves.toMatchObject({
      status: "started",
      filed: true,
      labels: [],
      failedLabels: ["Billing", "Urgent"],
    });
    computer.refuses = () => false;
    computer.commands = [];
    await start(computer, request(named));
    expect(computer.commands).toEqual([]);

    await expect(
      start(computer, request({ ...named, asked: "click" })),
    ).resolves.toMatchObject({
      labels: ["Billing", "Urgent"],
      failedLabels: [],
    });
    expect(computer.creates).toHaveLength(1);
    expect(attached(onlyCreate(computer).request.epic.id)).toHaveLength(2);
  });

  it("reports every label when the account's labels cannot be used", async () => {
    computer.organization = { ...computer.organization, supported: false };

    await expect(
      start(computer, request({ labelNames: ["urgent"] })),
    ).resolves.toMatchObject({
      status: "started",
      filed: true,
      failedLabels: ["Billing", "urgent"],
    });
    expect(computer.commands).toEqual([]);
  });
});

describe("a computer that stops answering about labels", () => {
  /** How long one task's labelling waits, all its calls together. */
  const WAIT_MS = 60_000;
  const named = { labelNames: ["urgent"] };
  const unlabelled = {
    status: "started",
    labels: [],
    failedLabels: ["Billing", "Urgent"],
  };

  beforeEach(() => {
    vi.useFakeTimers();
    computer.catalog = [customLabel("label-urgent", "Urgent")];
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("gives the labels up after the wait and sends no further command", async () => {
    computer.answersAfter = () => null;

    const started = start(computer, request(named));
    await vi.advanceTimersByTimeAsync(WAIT_MS);

    await expect(started).resolves.toMatchObject(unlabelled);
    // The project's label was asked for; nothing was attached after it.
    expect(computer.commands.map((action) => action.kind)).toEqual(["catalog"]);
  });

  it("gives up on labels that cannot be read", async () => {
    computer.viewHangs = true;

    const started = start(computer, request(named));
    await vi.advanceTimersByTimeAsync(WAIT_MS);

    await expect(started).resolves.toMatchObject({
      status: "started",
      failedLabels: ["Billing", "urgent"],
    });
    expect(computer.commands).toEqual([]);
  });

  it("shares the one wait between the calls", async () => {
    computer.answersAfter = () => 40_000;

    const started = start(computer, request(named));
    await vi.advanceTimersByTimeAsync(WAIT_MS);

    // The project's label was made in time; attaching it was not.
    await expect(started).resolves.toMatchObject(unlabelled);
    expect(computer.commands.map((action) => action.kind)).toEqual([
      "catalog",
      "labels",
    ]);
  });

  it("frees the request, so that a click attaches the labels", async () => {
    computer.answersAfter = () => null;
    const first = start(computer, request(named));
    const clicked = start(computer, request({ ...named, asked: "click" }));
    await vi.advanceTimersByTimeAsync(0);
    computer.answersAfter = () => 0;

    await vi.advanceTimersByTimeAsync(WAIT_MS);

    await expect(first).resolves.toMatchObject(unlabelled);
    await expect(clicked).resolves.toMatchObject({
      status: "started",
      labels: ["Billing", "Urgent"],
      failedLabels: [],
    });
  });

  it("frees the project, so that its next task is labelled", async () => {
    computer.answersAfter = () => null;
    const first = start(computer, request(named));
    await vi.advanceTimersByTimeAsync(0);
    const next = start(computer, request({ ...named, blockIndex: 1 }));
    await vi.advanceTimersByTimeAsync(0);
    computer.answersAfter = () => 0;

    await vi.advanceTimersByTimeAsync(WAIT_MS);

    await expect(first).resolves.toMatchObject(unlabelled);
    await expect(next).resolves.toMatchObject({
      status: "started",
      labels: ["Billing", "Urgent"],
    });
  });
});
