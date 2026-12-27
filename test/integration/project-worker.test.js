const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");
const { EventEmitter } = require("events");

describe("Color Inline project worker", () => {
  let scanner, registry;

  beforeEach(() => {
    const { PathsScanner } = require("../../lib/scanning/paths-scanner");
    registry = require("../../lib/variables/variable-expressions");
    scanner = new PathsScanner();
  });

  afterEach(() => scanner.terminateRunningTask());

  it("scans and evaluates builtin variables in a separate persistent process", async () => {
    const filePath = path.join(__dirname, "../../spec", "fixtures", "four-variables.styl");
    const first = await scanner.scanProject([[filePath, "styl"]], registry);

    assert.equal(first.preEvaluated, true);
    assert.notEqual(first.workerPid, process.pid);
    assert.equal(first.variables.length, 4);
    assert.deepEqual(first.variables[0].color, [255, 255, 255, 1]);
    assert.deepEqual(first.variables[1].color, [255, 255, 255, 0.5]);
    assert.ok(first.variables[1].variables.includes("base-color"));

    const second = await scanner.scanProject([[filePath, "styl"]], registry, {
      state: { content: first.variables },
    });
    assert.equal(second.workerPid, first.workerPid);
    assert.deepEqual(
      second.variables.map((variable) => variable.color),
      first.variables.map((variable) => variable.color),
    );
  });

  it("loads builtin declaration handlers with their module closures intact", async () => {
    const filePath = path.join(__dirname, "../../spec", "fixtures", "variables-after-mixins.scss");
    const result = await scanner.scanProject([[filePath, "scss:compass"]], registry);

    assert.equal(result.preEvaluated, true);
    assert.deepEqual(
      result.variables.map((variable) => variable.name),
      ["$white"],
    );
    assert.equal(result.variables[0].default, true);
    assert.deepEqual(result.variables[0].color, [255, 255, 255, 1]);
  });

  it("restores a large project snapshot in a Task without a renderer", async () => {
    const content = Array.from({ length: 25000 }, (_, line) => ({
      name: `size${line}`,
      value: "1px",
      path: "theme.styl",
      line,
      range: [line * 20, line * 20 + 16],
    }));
    const result = await scanner.scanProject([], registry, { state: { content } });

    assert.notEqual(result.workerPid, process.pid);
    assert.equal(result.preEvaluated, true);
    assert.equal(result.variables.length, content.length);
    assert.deepEqual(result.variables.at(-1), content.at(-1));
  });

  it("returns removed source paths with the complete evaluated snapshot", async () => {
    const filePath = path.join(__dirname, "../../spec", "fixtures", "missing-source.styl");
    const result = await scanner.scanProject([[filePath, "styl"]], registry, {
      state: {
        content: [
          {
            name: "accent",
            value: "#abc",
            path: filePath,
            range: [0, 12],
            line: 0,
            isColor: true,
            color: [170, 187, 204, 1],
            variables: [],
          },
        ],
      },
    });

    assert.deepEqual(result.variables, []);
    assert.deepEqual(result.paths, [filePath]);
  });

  it("applies Sass implementation settings independently on each worker request", async () => {
    const filePath = path.join(__dirname, "../../spec", "fixtures", "worker-functions.txt");
    const compass = await scanner.scanProject([[filePath, "scss:compass"]], registry, {
      config: { sassShadeAndTintImplementation: "compass" },
    });
    const bourbon = await scanner.scanProject([[filePath, "scss:bourbon"]], registry, {
      config: { sassShadeAndTintImplementation: "bourbon" },
    });

    assert.equal(compass.workerPid, bourbon.workerPid);
    assert.deepEqual(
      compass.variables.find((variable) => variable.name === "$tint").color,
      [255, 191, 191, 1],
    );
    assert.deepEqual(
      bourbon.variables.find((variable) => variable.name === "$tint").color,
      [255, 63, 63, 1],
    );
  });

  describe("when the worker fails or is cancelled", () => {
    let task, start;

    beforeEach((t) => {
      task = {
        childProcess: new EventEmitter(),
        on: () => ({ dispose() {} }),
        start: (_options, callback) => (start = callback),
        terminate: t.mock.fn(),
      };
      t.mock.method(require("lumine"), "Task", function () {
        return task;
      });
    });

    it("rejects worker errors instead of leaving initialization pending", async () => {
      const pending = scanner.scanProject([["palette.css", "css"]], registry);
      const rejected = assert.rejects(
        pending,
        (error) => error instanceof Error && error.message === "worker failure",
      );
      await flushMicrotasks();
      start({ error: "worker failure" });
      await rejected;
      assert.ok(task.terminate.mock.callCount() > 0);
      assert.equal(scanner.worker, null);
    });

    it("rejects an unexpected worker exit", async () => {
      const pending = scanner.scanProject([["palette.css", "css"]], registry);
      const rejected = assert.rejects(
        pending,
        (error) =>
          error instanceof Error && error.message === "Color Inline project worker exited (1).",
      );
      await flushMicrotasks();
      task.childProcess.emit("exit", 1);
      await rejected;
      assert.equal(scanner.worker, null);
    });

    it("terminates the process and drops active and queued results on cancellation", async () => {
      const first = scanner.scanProject([["first.css", "css"]], registry);
      const second = scanner.scanProject([["second.css", "css"]], registry);
      await flushMicrotasks();
      scanner.terminateRunningTask();
      start({ variables: [{ name: "stale" }], paths: [], preEvaluated: true });

      assert.equal(await first, null);
      assert.equal(await second, null);
      assert.equal(task.terminate.mock.callCount(), 1);
    });
  });
});
