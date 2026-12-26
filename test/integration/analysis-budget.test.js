const { describe, beforeEach, it, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const { isDeepStrictEqual } = require("node:util");
const fs = require("node:fs/promises");
const path = require("node:path");

describe("color analysis input and transfer budgets", () => {
  let budget;
  beforeEach(() => {
    budget = require("../../lib/analysis-budget");
  });

  it("checks the buffer length before taking a text snapshot or starting a scan", async (t) => {
    const read = t.mock.fn(() => {
      throw new Error("must not read");
    });
    const scan = t.mock.fn();
    await assert.rejects(
      require("../../lib/buffer-scanner").scanBufferForColorsAsync(
        {
          getBuffer: () => ({ getLength: () => 600000000, getTextSnapshot: read }),
        },
        { bufferPath: "large.css", scanner: { scan } },
      ),
      { code: "ERR_COLOR_ANALYSIS_BUDGET" },
    );
    assert.equal(read.mock.callCount(), 0);
    assert.equal(scan.mock.callCount(), 0);
  });

  it("declines long anchored completion context before reading it", (t) => {
    const Provider = require("../../lib/autocomplete-provider");
    const read = t.mock.fn(() => {
      throw new Error("must not read");
    });
    assert.equal(
      Provider.prototype.getPrefix.call(
        {},
        { getTextInRange: read },
        { row: 0, column: 600000000 },
      ),
      "",
    );
    assert.equal(read.mock.callCount(), 0);
  });

  it("accounts aliased strings on every transfer occurrence and rejects cycles", () => {
    const shared = { text: "abc" };
    assert.throws(() => budget.assertTransfer([shared, shared], 10), Error);
    const cyclic = {};
    cyclic.self = cyclic;
    assert.throws(
      () => budget.assertTransfer(cyclic),
      (error) => error instanceof Error && /cyclic/.test(error.message),
    );
    const account = budget.createTransferBudget(10);
    account("12345");
    assert.throws(() => account("123456"), Error);
    assert.throws(
      () => budget.assertCount(100001),
      (error) => error instanceof Error && /result budget/.test(error.message),
    );
  });

  it("rejects oversized disk metadata without reading and closes the descriptor", async (t) => {
    const file = {
      stat: async () => ({ size: 600000000 }),
      read: t.mock.fn(() => {
        throw new Error("must not read");
      }),
      close: t.mock.fn(async () => {}),
    };
    t.mock.method(fs, "open", async () => file);
    await assert.rejects(require("../../lib/read-analysis-file")("huge.css", 1024), {
      code: "ERR_COLOR_ANALYSIS_BUDGET",
    });
    assert.equal(file.read.mock.callCount(), 0);
    assert.equal(file.close.mock.callCount(), 1);
  });

  it("enforces decoded length after a file grows and accepts split UTF-8 characters", async (t) => {
    const chunks = [Buffer.from([0xe6, 0xbc]), Buffer.from([0xa2]), Buffer.alloc(0)];
    let at = 0;
    const file = {
      stat: async () => ({ size: 1 }),
      read: async (target) => {
        const chunk = chunks[at++];
        chunk.copy(target);
        return { bytesRead: chunk.length };
      },
      close: t.mock.fn(async () => {}),
    };
    t.mock.method(fs, "open", async () => file);
    assert.equal(await require("../../lib/read-analysis-file")("unicode.css", 1), "漢");
    at = 0;
    chunks.splice(0, chunks.length, Buffer.from("abcd"));
    await assert.rejects(require("../../lib/read-analysis-file")("growing.css", 3), {
      code: "ERR_COLOR_ANALYSIS_BUDGET",
    });
    assert.equal(file.close.mock.callCount(), 2);
  });

  it("removes an oversized disk source's prior variables while preserving eligible siblings", async () => {
    const temporary = await fs.mkdtemp(path.join(lumine.getConfigDirPath(), "colors-budget-"));
    const large = path.join(temporary, "large.less"),
      small = path.join(temporary, "small.less");
    const { PathsScanner } = require("../../lib/paths-scanner");
    const scanner = new PathsScanner();
    try {
      await fs.writeFile(large, " ".repeat(2048));
      await fs.writeFile(small, "@red: #f00;");
      const result = await scanner.scanProject(
        [
          [large, "less"],
          [small, "less"],
        ],
        require("../../lib/variable-expressions"),
        {
          config: { maximumAnalysisLength: 1024 },
          state: {
            content: [
              {
                name: "@old",
                value: "#000",
                path: large,
                range: [0, 5],
                line: 0,
                color: [0, 0, 0, 1],
              },
            ],
          },
        },
      );
      assert.deepEqual(result.omittedPaths, [large]);
      assert.deepEqual(
        result.variables.map((variable) => variable.name),
        ["@red"],
      );
    } finally {
      scanner.terminateRunningTask();
      await fs.rm(temporary, { recursive: true, force: true });
    }
  });
});

describe("color analysis budget lifecycle", () => {
  let editor, project;
  beforeEach(async () => {
    lumine.project.setPaths([]);
    lumine.config.set("color-inline.sourceNames", []);
    lumine.config.set("color-inline.maximumAnalysisLength", 1024);
    await lumine.packages.activatePackage("language-css");
    editor = await lumine.workspace.open(
      path.join(lumine.getConfigDirPath(), "budget-lifecycle.css"),
    );
    editor.setText("a { color: #123; }");
    editor.setGrammar(lumine.grammars.grammarForScopeName("source.css"));
    const main = (await lumine.packages.activatePackage("color-inline")).mainModule;
    project = main.getProject();
    await project.initialize();
  });
  afterEach(async () => {
    editor?.destroy();
    await lumine.packages.deactivatePackage("color-inline");
    lumine.config.unset("color-inline.maximumAnalysisLength");
    lumine.config.unset("color-inline.sourceNames");
  });

  it("retires pending work and marks on growth and starts a fresh scanner after shrinking", async (t) => {
    const original = project.colorBufferForEditor(editor);
    await original.initialize();
    assert.equal(original.getColorMarkers().length, 1);
    const controller = new AbortController();
    original.scanControllers = new Set([controller]);
    const originalGetText = editor.getText;
    const read = t.mock.method(editor, "getText", () => {
      throw new Error("Oversized editor must not be read");
    });
    editor.getBuffer().append(" ".repeat(2048));
    assert.equal(original.destroyed, true);
    assert.equal(controller.signal.aborted, true);
    assert.equal(project.colorBufferForEditor(editor), undefined);
    assert.equal(project.isPathAnalysisDisabled(editor.getPath()), true);
    assert.equal(read.mock.callCount(), 0);
    read.mock.mockImplementation(originalGetText);
    editor.getBuffer().setText("a { color: #abc; }");
    const resumed = project.colorBufferForEditor(editor);
    assert.notEqual(resumed, original);
    await resumed.initialize();
    assert.equal(resumed.getColorMarkers().length, 1);
    assert.equal(project.isPathAnalysisDisabled(editor.getPath()), false);
  });

  it("retires in-flight project/search state when the configured budget changes", async (t) => {
    const file = editor.getPath();
    project.paths = [file];
    const terminate = t.mock.fn();
    project.pathsScanner = { terminateRunningTask: terminate };
    const remove = t.mock.method(project, "deleteVariablesForPaths");
    const response = [];
    const rescan = t.mock.method(project, "scanAndUpdateVariables", async () => response);
    const Search = require("../../lib/color-search");
    const search = new Search({ project, sourceNames: ["*.css"] });
    search.request = { controller: new AbortController() };
    search.fileResults = [{ filePath: file, matches: [{ matchText: "red" }] }];
    try {
      lumine.config.set("color-inline.maximumAnalysisLength", 2048);
      assert.ok(terminate.mock.callCount() > 0);
      assert.ok(
        ((calls, expected) => calls.some((call) => isDeepStrictEqual(call.arguments, expected)))(
          remove.mock.calls,
          [[file]],
        ),
      );
      assert.ok(
        ((calls, expected) => calls.some((call) => isDeepStrictEqual(call.arguments, expected)))(
          rescan.mock.calls,
          [[file]],
        ),
      );
      assert.equal(search.request.controller.signal.aborted, true);
      assert.deepEqual(search.fileResults, []);
      assert.deepEqual(search.results, []);
    } finally {
      search.destroy();
    }
  });
});
