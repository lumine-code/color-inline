const { observeErrors } = require("../../spec/helpers/observe-errors");
const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const timers = require("node:timers/promises");

describe("Color Inline actual buffer input boundaries", () => {
  // Processing fixtures use a real grammar; None deliberately disables this package.
  beforeEach(async () => {
    await lumine.packages.activatePackage("language-text");
  });

  let main, project, root, editors, buffers, previousPaths;
  beforeEach(async () => {
    previousPaths = lumine.project.getPaths();
    root = fs.mkdtempSync(path.join(lumine.getConfigDirPath(), "owned-color-buffers-"));
    for (const name of ["a", "b"]) fs.mkdirSync(path.join(root, name));
    fs.writeFileSync(path.join(root, "a", "vars.css"), ":root { --audit-color: #ff0000; }");
    fs.writeFileSync(path.join(root, "b", "vars.css"), ":root { --audit-color: #0000ff; }");
    lumine.project.setPaths([path.join(root, "a"), path.join(root, "b")]);
    lumine.config.set("color-inline.sourceNames", ["**/*.css"]);
    lumine.config.set("color-inline.ignoredNames", []);
    lumine.config.set("core.ignoredNames", []);
    main = (await lumine.packages.activatePackage("color-inline")).mainModule;
    project = main.getProject();
    await project.initialize();
    editors = [];
    buffers = [];
  });
  afterEach(async () => {
    buffers.forEach((buffer) => buffer.destroy());
    editors.forEach((editor) => editor.destroy());
    await lumine.packages.deactivatePackage("color-inline");
    lumine.project.setPaths(previousPaths);
    const relative = path.relative(lumine.getConfigDirPath(), root);
    if (
      relative.startsWith("..") ||
      path.isAbsolute(relative) ||
      !path.basename(root).startsWith("owned-color-buffers-")
    )
      throw Error("Unexpected fixture cleanup path");
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 30 });
  });

  function buildEditor(directory, text) {
    const file = path.join(root, directory, "document.css");
    fs.writeFileSync(file, text);
    const editor = lumine.workspace.buildTextEditor();
    editor.getBuffer().setPath(file);
    editor.setText(text);
    editors.push(editor);
    return editor;
  }

  it("skips document reads for untitled colors and scopes without variable expressions", async (t) => {
    const ColorBuffer = require("../../lib/color-buffer");
    const editor = lumine.workspace.buildTextEditor();
    editors.push(editor);
    editor.setText("x".repeat(64000));
    const read = t.mock.method(editor, "getText");
    const buffer = new ColorBuffer({ editor, project });
    buffers.push(buffer);
    await buffer.variablesAvailable();
    assert.deepEqual(await buffer.scanBufferForColors(), []);
    assert.equal(read.mock.callCount(), 0);

    editor.getBuffer().setPath(path.join(root, "a", "sample.no-declarations"));
    await buffer.update();
    read.mock.resetCalls();
    assert.deepEqual(await buffer.scanBufferForVariables(), []);
    assert.equal(read.mock.callCount(), 0);
  });

  it("handles Core getText failure without an unhandled rejection and can rescan later", async (t) => {
    const editor = buildEditor("a", "#123");
    const getText = t.mock.method(
      editor,
      "getText",
      ((value) => () => {
        throw typeof value === "string" ? new Error(value) : value;
      })(new RangeError("Owned getText failure")),
    );
    const warning = t.mock.method(lumine.notifications, "addWarning");
    const ColorBuffer = require("../../lib/color-buffer");
    let buffer, rejection;
    await observeErrors(async (errors) => {
      buffer = new ColorBuffer({ editor, project });
      buffers.push(buffer);
      try {
        await buffer.initialize();
      } catch (error) {
        rejection = error;
      }
      await timers.setImmediate();
      assert.equal(rejection, undefined);
      assert.deepEqual(errors, []);
    });
    assert.ok(warning.mock.callCount() > 0);
    assert.equal(buffer.getMarkerLayer().getMarkerCount(), 0);
    getText.mock.restore();
    await buffer.update();
    assert.deepEqual(
      buffer.getColorMarkers().map((marker) => marker.color.rgba),
      [[17, 34, 51, 1]],
    );
  });

  it("marks same-name project variables using each real editor's own native root", async () => {
    const ColorBuffer = require("../../lib/color-buffer");
    assert.equal(
      project.getVariables().filter((variable) => variable.name === "var(--audit-color)").length,
      2,
    );
    for (const [directory, expected] of [
      ["a", [255, 0, 0, 1]],
      ["b", [0, 0, 255, 1]],
    ]) {
      const editor = buildEditor(directory, "var(--audit-color)");
      const buffer = new ColorBuffer({ editor, project });
      buffers.push(buffer);
      await buffer.variablesAvailable();
      assert.equal(buffer.isVariablesSource(), true);
      assert.deepEqual(
        buffer.getColorMarkers().map((marker) => marker.color.rgba),
        [expected],
      );
    }
  });

  it("refreshes indexed sources when Core removes a project root without a manual reload", async () => {
    assert.equal(
      project.getVariables().filter((variable) => variable.name === "var(--audit-color)").length,
      2,
    );
    lumine.project.setPaths([path.join(root, "a")]);
    for (let attempt = 0; attempt < 100; attempt++) {
      if (
        project.getVariables().filter((variable) => variable.name === "var(--audit-color)")
          .length === 1
      )
        break;
      await timers.setTimeout(20);
    }
    assert.deepEqual(
      project
        .getVariables()
        .filter((variable) => variable.name === "var(--audit-color)")
        .map((variable) => variable.path),
      [path.join(root, "a", "vars.css")],
    );
    assert.deepEqual(project.getPaths(), [path.join(root, "a", "vars.css")]);
  });

  it("does not reintroduce a removed real root when older path discovery completes last", async (t) => {
    const requests = [];
    t.mock.method(
      require("../../lib/paths-loader"),
      "loadPaths",
      () => new Promise((resolve) => requests.push(resolve)),
    );
    const update = t.mock.method(project, "updatePaths");
    const first = project.updatePaths();
    lumine.project.setPaths([path.join(root, "a")]);
    assert.equal(requests.length, 2);
    const second = update.mock.calls.at(-1).result;
    requests[1]({ dirtied: [], removed: [path.join(root, "b", "vars.css")] });
    await second;
    requests[0]({ dirtied: [path.join(root, "b", "vars.css")], removed: [] });
    await first;
    assert.deepEqual(project.getPaths(), [path.join(root, "a", "vars.css")]);
    assert.deepEqual(
      project
        .getVariables()
        .filter((variable) => variable.name === "var(--audit-color)")
        .map((variable) => variable.path),
      [path.join(root, "a", "vars.css")],
    );
  });
});
