const { describe, beforeEach, it } = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");
const { EventEmitter } = require("events");

describe("PathsLoader", () => {
  let loader;
  const root = path.join(__dirname, "../../spec", "fixtures", "project");

  beforeEach(() => {
    loader = require("../../lib/scanning/paths-loader");
  });

  it("filters source paths in a separate process and excludes dependency directories", async (t) => {
    const { Task } = require("lumine");
    const start = Task.prototype.start;
    const workerPids = [];
    t.mock.method(Task.prototype, "start", function (...args) {
      workerPids.push(this.childProcess.pid);
      return start.apply(this, args);
    });
    t.mock.method(lumine.project, "crawl", () => {
      throw new Error("renderer must not enumerate project files");
    });

    const { dirtied } = await loader.loadPaths({
      paths: [root],
      sourceNames: ["*.styl", "*.less"],
      ignoredNames: ["vendor"],
      ignoreVcsIgnores: false,
    });

    assert.deepEqual(dirtied, [
      path.join(root, "styles", "buttons.styl"),
      path.join(root, "styles", "variables.styl"),
    ]);
    assert.equal(workerPids.length, 1);
    assert.notEqual(workerPids[0], process.pid);
    assert.equal(lumine.project.crawl.mock.callCount(), 0);
  });

  it("preserves relative paths returned by listFiles", async () => {
    const files = await loader.listFiles(root, { ignoreVcsIgnores: false });
    assert.ok(files.includes(path.join("styles", "variables.styl")));
    assert.ok(files.includes(path.join("vendor", "css", "variables.less")));
    assert.equal(
      files.every((filePath) => !path.isAbsolute(filePath)),
      true,
    );
  });

  it("checks known timestamps and missing paths entirely inside the worker", async () => {
    const knownPaths = [
      path.join(root, "styles", "buttons.styl"),
      path.join(root, "styles", "variables.styl"),
      path.join(root, "styles", "missing.styl"),
    ];
    const result = await loader.loadPaths({
      paths: [root],
      sourceNames: ["*.styl"],
      knownPaths,
      timestamp: new Date(Date.now() + 60000),
    });

    assert.deepEqual(result.dirtied, []);
    assert.deepEqual(result.removed, [knownPaths[2]]);
  });

  it("preserves a private extra ignore predicate for unchanged source candidates", async () => {
    const knownPaths = [
      path.join(root, "styles", "buttons.styl"),
      path.join(root, "styles", "variables.styl"),
    ];
    const result = await loader.loadPaths({
      paths: [root],
      sourceNames: ["*.styl"],
      knownPaths,
      timestamp: new Date(Date.now() + 60000),
      isIgnored: (relativePath) => relativePath.endsWith("variables.styl"),
    });

    assert.deepEqual(result.dirtied, []);
    assert.deepEqual(result.removed, [knownPaths[1]]);
  });

  it("passes VCS and symlink options to the path worker", async (t) => {
    const task = {
      childProcess: new EventEmitter(),
      on: () => ({ dispose() {} }),
      start: t.mock.fn((_options, complete) =>
        queueMicrotask(() => complete({ dirtied: [], removed: [] })),
      ),
      terminate() {},
    };
    t.mock.method(require("lumine"), "Task", function () {
      return task;
    });

    await loader.loadPaths({
      paths: [root],
      ignoreVcsIgnores: false,
      traverseIntoSymlinkDirectories: true,
    });

    const options = task.start.mock.calls.at(0).arguments[0];
    assert.deepEqual(options.paths, [root]);
    assert.equal(options.traverseIntoSymlinkDirectories, true);
    assert.equal(options.ignoreVcsIgnores, false);
    assert.equal(options.sourceNames, undefined);
  });

  it("cancels without reporting known paths as removed and lets the worker stop its crawl", async (t) => {
    let complete;
    const task = {
      childProcess: new EventEmitter(),
      on: () => ({ dispose() {} }),
      start: (_options, callback) => (complete = callback),
      send: t.mock.fn(),
      terminate: t.mock.fn(),
    };
    t.mock.method(require("lumine"), "Task", function () {
      return task;
    });
    const controller = new AbortController();

    const pending = loader.loadPaths({
      paths: [root],
      knownPaths: [path.join(root, "styles", "variables.styl")],
      signal: controller.signal,
    });
    controller.abort();

    assert.deepEqual(await pending, { dirtied: [], removed: [] });
    assert.equal(task.send.mock.calls.at(0).arguments[0].event, "color-inline:cancel-paths");
    assert.equal(task.terminate.mock.callCount(), 0);
    complete({ dirtied: [], removed: [] });
    assert.equal(task.terminate.mock.callCount(), 1);
  });

  it("does not start a worker after cancellation", async (t) => {
    const Task = t.mock.method(require("lumine"), "Task", function () {});
    const controller = new AbortController();
    controller.abort();

    assert.deepEqual(await loader.loadPaths({ paths: [root], signal: controller.signal }), {
      dirtied: [],
      removed: [],
    });
    assert.equal(Task.mock.callCount(), 0);
  });
});
