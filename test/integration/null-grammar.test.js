const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

describe("color-inline with no grammar", () => {
  let main, editor;
  beforeEach(async () => {
    await lumine.packages.activatePackage("language-css");
    globalThis.attachToDOM(lumine.workspace.getElement());
    lumine.config.set("color-inline.sourceNames", []);
    editor = await lumine.workspace.open("null-grammar.css");
    editor.setText("body { color: #123456; }");
    editor.setGrammar(lumine.grammars.nullGrammar);
    main = (await lumine.packages.activatePackage(path.join(__dirname, "../.."))).mainModule;
    await flushMicrotasks();
  });
  afterEach(async () => {
    editor?.destroy();
    await lumine.packages.deactivatePackage("color-inline");
    lumine.config.unset("color-inline.sourceNames");
  });

  it("avoids creating the project and retires a live document scanner on None", async () => {
    assert.equal(main.project, null);
    const grammar = lumine.grammars.grammarForScopeName("source.css");
    editor.setGrammar(grammar);
    const project = main.getProject();
    await project.initializePromise;
    const buffer = project.colorBufferForEditor(editor);
    assert.notEqual(buffer, undefined);
    editor.setGrammar(lumine.grammars.nullGrammar);
    assert.equal(buffer.destroyed, true);
    assert.equal(buffer.subscriptions.disposed, true);
    assert.equal(project.colorBufferForEditor(editor), undefined);
    editor.setGrammar(grammar);
    const resumed = project.colorBufferForEditor(editor);
    assert.notEqual(resumed, undefined);
    assert.notEqual(resumed, buffer);
  });

  it("excludes None documents from project variables and project color searches", async (t) => {
    const project = main.getProject();
    await project.initialize();
    const PathsScanner = require("../../lib/scanning/paths-scanner").PathsScanner;
    t.mock.method(PathsScanner.prototype, "scanProject");
    assert.deepEqual(await project.loadVariablesForPaths([editor.getPath()]), []);
    assert.equal(PathsScanner.prototype.scanProject.mock.callCount(), 0);
    const response = {
      dirtied: [editor.getPath()],
    };
    t.mock.method(require("../../lib/scanning/paths-loader"), "loadPaths", async () => response);
    const fs = require("node:fs/promises");
    t.mock.method(fs, "readFile");
    const ColorSearch = require("../../lib/project/color-search");
    const search = new ColorSearch({ project, sourceNames: ["*.css"] });
    try {
      await search.search();
      assert.equal(fs.readFile.mock.callCount(), 0);
      assert.deepEqual(search.fileResults, []);
    } finally {
      search.destroy();
    }
  });

  it("excludes closed custom None associations before disk reads while honoring an open real override", async (t) => {
    const fixture = path.join(
      __dirname,
      "../../spec",
      "fixtures",
      "project-no-sources",
      "main.css",
    );
    const previous = lumine.config.get("core.customFileTypes");
    lumine.config.set("core.customFileTypes", {
      ...previous,
      [lumine.grammars.nullGrammar.scopeName]: ["css"],
    });
    let opened, search;
    try {
      const project = main.getProject();
      await project.initialize();
      const PathsScanner = require("../../lib/scanning/paths-scanner").PathsScanner;
      t.mock.method(PathsScanner.prototype, "scanProject");
      assert.equal(project.isPathAnalysisDisabled(fixture), true);
      assert.deepEqual(await project.loadVariablesForPaths([fixture]), []);
      assert.equal(PathsScanner.prototype.scanProject.mock.callCount(), 0);
      const response = { dirtied: [fixture] };
      t.mock.method(require("../../lib/scanning/paths-loader"), "loadPaths", async () => response);
      const fs = require("node:fs/promises");
      const originalReadFile = fs.readFile;
      t.mock.method(fs, "readFile");
      const ColorSearch = require("../../lib/project/color-search");
      search = new ColorSearch({ project, sourceNames: ["*.css"] });
      await search.search();
      assert.equal(fs.readFile.mock.callCount(), 0);
      assert.deepEqual(search.fileResults, []);
      fs.readFile.mock.mockImplementation(originalReadFile);
      opened = await lumine.workspace.open(fixture);
      opened.setGrammar(lumine.grammars.grammarForScopeName("source.css"));
      assert.equal(project.isPathAnalysisDisabled(fixture), false);
    } finally {
      search?.destroy();
      opened?.destroy();
      lumine.config.set("core.customFileTypes", previous);
    }
  });

  it("retires cached results when a closed source becomes None and reindexes on removal", async (t) => {
    const fixture = path.join(
      __dirname,
      "../../spec",
      "fixtures",
      "project-no-sources",
      "main.css",
    );
    const previous = lumine.config.get("core.customFileTypes");
    const project = main.getProject();
    await project.initialize();
    project.paths = [fixture];
    const PathsScanner = require("../../lib/scanning/paths-scanner").PathsScanner;
    const result = { variables: [], paths: [fixture], preEvaluated: true };
    const scan = t.mock.method(PathsScanner.prototype, "scanProject", async () => result);
    const ColorSearch = require("../../lib/project/color-search");
    const search = new ColorSearch({ project, sourceNames: ["*.css"] });
    search.fileResults = [{ filePath: fixture, matches: [{ matchText: "red" }] }];
    search.results = search.fileResults[0].matches;
    search.request = { controller: new AbortController() };
    try {
      lumine.config.set("core.customFileTypes", {
        ...previous,
        [lumine.grammars.nullGrammar.scopeName]: ["css"],
      });
      await project.variableScanPromise;
      assert.equal(scan.mock.callCount(), 0);
      assert.equal(project.isPathAnalysisDisabled(fixture), true);
      assert.deepEqual(search.fileResults, []);
      assert.deepEqual(search.results, []);
      assert.equal(search.request.controller.signal.aborted, true);
      lumine.config.set("core.customFileTypes", previous);
      await project.variableScanPromise;
      assert.equal(scan.mock.callCount(), 1);
      assert.equal(project.isPathAnalysisDisabled(fixture), false);
    } finally {
      search.destroy();
      lumine.config.set("core.customFileTypes", previous);
    }
  });
});
