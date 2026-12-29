const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
describe("Color Inline retained services and expression ownership", () => {
  // Processing fixtures use a real grammar; None deliberately disables this package.
  beforeEach(async () => {
    await lumine.packages.activatePackage("language-text");
  });

  let main, cleanups;
  beforeEach(async () => {
    main = (await lumine.packages.activatePackage("color-inline")).mainModule;
    cleanups = [];
  });
  afterEach(async () => {
    cleanups.forEach((cleanup) => cleanup());
    await lumine.packages.deactivatePackage("color-inline");
  });

  it("does not build a fresh autocomplete provider from a retired proxy", async () => {
    const proxy = main.provideAutocomplete();
    await lumine.packages.deactivatePackage("color-inline");
    assert.equal(typeof proxy.getSuggestions, "function");
    assert.equal(main.autocompleteProviderValue, null);
    assert.equal(main.project, null);
  });

  it("does not lazily create a project from a retired project service", async () => {
    const api = main.provideColorInlineProject();
    await lumine.packages.deactivatePackage("color-inline");
    assert.deepEqual(api.getVariables(), []);
    assert.equal(main.project, null);
  });

  for (const method of ["consumeColorExpressions", "consumeVariableExpressions"]) {
    it(`does not let an old ${method} lease remove a newer same-name expression`, () => {
      const project = main.getProject();
      const registry =
        method === "consumeColorExpressions"
          ? project.getColorExpressionsRegistry()
          : project.getVariableExpressionsRegistry();
      const name = `audit:${method}`;
      const options = (regexpString) => ({
        expressions: [{ name, regexpString, scopes: ["*"], handle() {} }],
      });
      const first = main[method](options("old"));
      cleanups.push(() => first.dispose());
      const second = main[method](options("new"));
      cleanups.push(() => second.dispose());
      const current = registry.getExpression(name);
      first.dispose();
      assert.equal(registry.getExpression(name), current);
      second.dispose();
      assert.equal(registry.getExpression(name), undefined);
    });

    it(`keeps a replacement registered synchronously during ${method} publication`, () => {
      const project = main.getProject();
      const registry =
        method === "consumeColorExpressions"
          ? project.getColorExpressionsRegistry()
          : project.getVariableExpressionsRegistry();
      const name = `audit:reentrant:${method}`;
      let replacement;
      const observer = registry.onDidAddExpression(({ name: added }) => {
        if (added !== name || replacement) return;
        // Publish the newer registration from a public registry observer.
        observer.dispose();
        replacement = main[method]({ name, regexpString: "new", scopes: ["*"], handle() {} });
      });
      cleanups.push(() => observer.dispose());
      const first = main[method]({
        expressions: [{ name, regexpString: "old", scopes: ["*"], handle() {} }],
      });
      cleanups.push(() => first.dispose());
      cleanups.push(() => replacement?.dispose());
      const current = registry.getExpression(name);
      assert.equal(current.regexpString, "new");
      first.dispose();
      assert.equal(registry.getExpression(name), current);
    });
  }

  it("keeps actual Results listeners after a normal DOM detach and reconnect", async (t) => {
    const Results = require("../../lib/project/color-results-element");
    const ColorContext = require("../../lib/colors/color-context");
    const context = new ColorContext({
      registry: require("../../lib/colors/color-expressions"),
      scope: "css",
    });
    const view = new Results();
    const editor = lumine.workspace.buildTextEditor();
    editor.setText("#ff0000");
    const file = require("node:path").join(lumine.getConfigDirPath(), "owned-results.css");
    const open = t.mock.method(lumine.workspace, "open", () => Promise.resolve(editor));
    try {
      globalThis.attachToDOM(view);
      view.addFileResult({
        filePath: file,
        matches: [
          {
            color: context.readColor("#ff0000"),
            matchText: "#ff0000",
            lineText: "#ff0000",
            lineTextOffset: 0,
            range: [
              [0, 0],
              [0, 7],
            ],
          },
        ],
      });
      view.remove();
      globalThis.attachToDOM(view);
      view.querySelector(".search-result").click();
      await Promise.resolve();
      assert.equal(open.mock.callCount(), 1);
      const [path, options] = open.mock.calls[0].arguments;
      assert.equal(path, file);
      assert.equal(options.opener, "text-editor");
      assert.equal(options.signal.aborted, false);
      assert.equal(editor.getSelectedText(), "#ff0000");
    } finally {
      view.destroy();
      view.remove();
      editor.destroy();
    }
  });

  for (const retire of [false, true]) {
    it(`${retire ? "preserves the editor selection after the Results owner retires" : "selects the clicked result for its current live owner"} while an accepted open completes`, async (t) => {
      const Results = require("../../lib/project/color-results-element");
      const Color = require("../../lib/colors/color");
      const view = new Results();
      const editor = lumine.workspace.buildTextEditor();
      editor.setText("#ff0000");
      editor.setCursorBufferPosition([0, 0]);
      let finish;
      const acceptedOpen = new Promise((resolve) => {
        finish = resolve;
      });
      const open = t.mock.method(lumine.workspace, "open", () => acceptedOpen);
      const file = require("node:path").join(lumine.getConfigDirPath(), "owned-held-open.css");
      try {
        globalThis.attachToDOM(view);
        view.addFileResult({
          filePath: file,
          matches: [
            {
              color: new Color(255, 0, 0, 1),
              matchText: "#ff0000",
              lineText: "#ff0000",
              lineTextOffset: 0,
              range: [
                [0, 0],
                [0, 7],
              ],
            },
          ],
        });
        view.querySelector(".search-result").click();
        assert.equal(open.mock.callCount(), 1);
        const [path, options] = open.mock.calls[0].arguments;
        assert.equal(path, file);
        assert.equal(options.opener, "text-editor");
        assert.equal(options.signal.aborted, false);
        if (retire) view.destroy();
        assert.equal(options.signal.aborted, retire);
        finish(editor);
        await acceptedOpen;
        await Promise.resolve();
        assert.equal(editor.getSelectedText(), retire ? "" : "#ff0000");
        assert.equal(editor.isDestroyed(), false);
      } finally {
        finish(editor);
        view.destroy();
        view.remove();
        editor.destroy();
      }
    });
  }

  it("accepts Core declining a real result open at the editor limit", async (t) => {
    const fs = require("node:fs");
    const file = require("node:path").join(lumine.getConfigDirPath(), "owned-declined-result.css");
    fs.writeFileSync(file, "#ff0000");
    const view = new (require("../../lib/project/color-results-element"))();
    const Color = require("../../lib/colors/color");
    const errors = [];
    const rejected = (event) => {
      errors.push(event.reason);
      event.preventDefault();
    };
    window.addEventListener("unhandledrejection", rejected);
    t.mock.method(lumine.workspace, "textEditorLimitReached", () => true);
    const open = t.mock.method(lumine.workspace, "open");
    try {
      globalThis.attachToDOM(view);
      view.addFileResult({
        filePath: file,
        matches: [
          {
            color: new Color(255, 0, 0, 1),
            matchText: "#ff0000",
            lineText: "#ff0000",
            lineTextOffset: 0,
            range: [
              [0, 0],
              [0, 7],
            ],
          },
        ],
      });
      view.querySelector(".search-result").click();
      assert.equal(await open.mock.calls.at(-1).result, undefined);
      await require("node:timers/promises").setTimeout(30);
      assert.deepEqual(errors, []);
    } finally {
      window.removeEventListener("unhandledrejection", rejected);
      view.destroy();
      view.remove();
      fs.unlinkSync(file);
    }
  });
});
