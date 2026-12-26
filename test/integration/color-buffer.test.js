const { checkColor } = require("../../spec/helpers/matchers");
const { describe, beforeEach, it, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const { isDeepStrictEqual } = require("node:util");
const { registerViewProvider } = require("../../spec/helpers/view-provider");
const { waitsForQuiet } = require("../../spec/helpers/waiters");
const ColorBuffer = require("../../lib/color-buffer");

const jsonFixture = require("../../spec/helpers/fixtures").jsonFixture(
  require("node:path").resolve(__dirname, "../../spec"),
  "fixtures",
);

describe("ColorBuffer", function () {
  // Processing fixtures use a real grammar; None deliberately disables this package.
  beforeEach(async () => {
    await lumine.packages.activatePackage("language-text");
  });

  let editor, colorBuffer, colors, project;

  const _sleep = async function (ms) {
    const start = new Date();
    return () => new Date() - start >= ms;
  };

  const editBuffer = function (text, options = {}) {
    if (options.start != null) {
      let range;
      if (options.end != null) {
        range = [options.start, options.end];
      } else {
        range = [options.start, options.start];
      }

      editor.setSelectedBufferRange(range);
    }

    editor.insertText(text);
  };

  it("does not cancel document scans when only presentation changes", async () => {
    colorBuffer = project.colorBufferForEditor(editor);
    await colorBuffer.initialize();
    await colorBuffer.variablesAvailable();
    const version = colorBuffer.scanVersion;
    editor.setSoftWrapped(!editor.isSoftWrapped());
    assert.equal(colorBuffer.scanVersion, version);
    editor.getBuffer().append("\nchanged");
    assert.ok(colorBuffer.scanVersion > version);
  });

  beforeEach(async function () {
    registerViewProvider();
    lumine.config.set("color-inline.delayBeforeScan", 0);
    lumine.config.set("color-inline.ignoredBufferNames", []);
    lumine.config.set("color-inline.filetypesForColorWords", ["*"]);
    lumine.config.set("color-inline.sourceNames", ["*.styl", "*.less"]);

    lumine.config.set("color-inline.ignoredNames", ["project/vendor/**"]);

    await lumine.workspace.open("four-variables.styl").then((o) => (editor = o));

    await lumine.packages
      .activatePackage("color-inline")
      .then(function (pkg) {
        colors = pkg.mainModule;
        return (project = colors.getProject());
      })
      .catch((err) => console.error(err));
  });

  afterEach(async () => (colorBuffer != null ? colorBuffer.destroy() : undefined));

  it("creates a color buffer for each editor in the workspace", async () =>
    assert.notEqual(project.colorBuffersByEditorId[editor.id], undefined));

  it("discards an obsolete scan without changing the current markers", async () => {
    const buffer = project.colorBufferForEditor(editor);
    await buffer.variablesAvailable();
    const markers = buffer.getColorMarkers().slice();
    const scan = buffer.scanBufferForColors();
    buffer.terminateRunningTask();
    assert.equal(await scan, null);
    assert.deepEqual(buffer.getColorMarkers(), markers);
  });

  it("stops a pending scan when its buffer is destroyed", async (t) => {
    const buffer = project.colorBufferForEditor(editor);
    await buffer.variablesAvailable();
    const updates = t.mock.fn();
    buffer.onDidUpdateColorMarkers(updates);
    const scan = buffer.scanBufferForColors();
    buffer.destroy();
    assert.equal(await scan, null);
    assert.equal(updates.mock.callCount(), 0);
  });

  it("reconciles overlapping scan results without duplicating markers", async () => {
    const buffer = project.colorBufferForEditor(editor);
    await buffer.variablesAvailable();
    const results = await buffer.scanBufferForColors();
    await Promise.all([
      buffer.updateColorMarkers(results.slice()),
      buffer.updateColorMarkers(results.slice()),
    ]);
    assert.equal(buffer.getColorMarkers().length, results.length);
    assert.equal(buffer.getMarkerLayer().findMarkers().length, results.length);
  });

  describe("when the file path matches an entry in ignoredBufferNames", function () {
    beforeEach(async function () {
      registerViewProvider();
      assert.ok(project.hasColorBufferForEditor(editor));

      return lumine.config.set("color-inline.ignoredBufferNames", ["**/*.styl"]);
    });

    it("destroys the color buffer for this file", async () =>
      assert.ok(!project.hasColorBufferForEditor(editor)));

    it("recreates the color buffer when the settings no longer ignore the file", async function () {
      assert.ok(!project.hasColorBufferForEditor(editor));

      lumine.config.set("color-inline.ignoredBufferNames", []);

      return assert.ok(project.hasColorBufferForEditor(editor));
    });

    return it("prevents the creation of a new color buffer", async function () {
      await lumine.workspace.open("variables.styl").then((o) => (editor = o));

      assert.ok(!project.hasColorBufferForEditor(editor));
    });
  });

  describe("when an editor with a path is not in the project paths is opened", function () {
    beforeEach(async () => await conditionPromise(() => project.getPaths() != null));

    describe("when the file is already saved on disk", function () {
      let pathToOpen = null;

      beforeEach(async () => (pathToOpen = project.paths.shift()));

      return it("adds the path to the project immediately", async function (t) {
        t.mock.method(project, "appendPath", () => {});

        await lumine.workspace.open(pathToOpen).then(function (o) {
          editor = o;
          return (colorBuffer = project.colorBufferForEditor(editor));
        });

        assert.ok(
          project.appendPath.mock.calls.some((call) =>
            isDeepStrictEqual(call.arguments, [pathToOpen]),
          ),
        );
      });
    });

    return describe("when the file is not yet saved on disk", function () {
      beforeEach(async function () {
        registerViewProvider();
        await lumine.workspace.open("foo-de-fafa.styl").then(function (o) {
          editor = o;
          return (colorBuffer = project.colorBufferForEditor(editor));
        });

        await colorBuffer.variablesAvailable();
      });

      it("does not fails when updating the colorBuffer", async () =>
        assert.doesNotThrow(() => colorBuffer.update()));

      return it("adds the path to the project paths on save", async function (t) {
        t.mock.method(colorBuffer, "update");
        t.mock.method(project, "appendPath", () => {});
        editor.getBuffer().emitter.emit("did-save", { path: editor.getPath() });

        await conditionPromise(() => colorBuffer.update.mock.callCount() > 0);

        assert.ok(
          ((calls, expected) => calls.some((call) => isDeepStrictEqual(call.arguments, expected)))(
            project.appendPath.mock.calls,
            [editor.getPath()],
          ),
        );
      });
    });
  });

  describe("when an editor without path is opened", function () {
    beforeEach(async function () {
      registerViewProvider();
      await lumine.workspace.open().then(function (o) {
        editor = o;
        return (colorBuffer = project.colorBufferForEditor(editor));
      });

      await colorBuffer.variablesAvailable();
    });

    it("does not fails when updating the colorBuffer", async () =>
      assert.doesNotThrow(() => colorBuffer.update()));

    return describe("when the file is saved and aquires a path", function () {
      describe("that is legible", function () {
        beforeEach(async function (t) {
          registerViewProvider();
          t.mock.method(colorBuffer, "update");
          t.mock.method(editor, "getPath", () => "new-path.styl");
          editor.emitter.emit("did-change-path", editor.getPath());

          await conditionPromise(() => colorBuffer.update.mock.callCount() > 0);
        });

        return it("adds the path to the project paths", async function () {
          let needle;
          return assert.ok(((needle = "new-path.styl"), project.getPaths().includes(needle)));
        });
      });

      describe("that is not legible", function () {
        beforeEach(async function (t) {
          registerViewProvider();
          t.mock.method(colorBuffer, "update");
          t.mock.method(editor, "getPath", () => "new-path.sass");
          editor.emitter.emit("did-change-path", editor.getPath());

          await conditionPromise(() => colorBuffer.update.mock.callCount() > 0);
        });

        return it("does not add the path to the project paths", async function () {
          let needle;
          return assert.ok(!((needle = "new-path.styl"), project.getPaths().includes(needle)));
        });
      });

      return describe("that is ignored", function () {
        beforeEach(async function (t) {
          registerViewProvider();
          t.mock.method(colorBuffer, "update");
          t.mock.method(editor, "getPath", () => "project/vendor/new-path.styl");
          editor.emitter.emit("did-change-path", editor.getPath());

          await conditionPromise(() => colorBuffer.update.mock.callCount() > 0);
        });

        return it("does not add the path to the project paths", async function () {
          let needle;
          return assert.ok(!((needle = "new-path.styl"), project.getPaths().includes(needle)));
        });
      });
    });
  });

  // FIXME Using a 1s sleep seems to do nothing on Travis, it'll need
  // a better solution.
  describe("with rapid changes that triggers a rescan", function () {
    beforeEach(async function (t) {
      registerViewProvider();
      colorBuffer = project.colorBufferForEditor(editor);
      await conditionPromise(() => colorBuffer.initialized && colorBuffer.variableInitialized);

      t.mock.method(colorBuffer, "terminateRunningTask");
      t.mock.method(colorBuffer, "updateColorMarkers");
      t.mock.method(colorBuffer, "scanBufferForVariables");

      editor.moveToBottom();

      editor.insertText("#fff\n");
      editor.getBuffer().emitter.emit("did-stop-changing");

      await conditionPromise(() => colorBuffer.scanBufferForVariables.mock.callCount() > 0);

      await editor.insertText(" ");
    });

    return it("terminates the currently running task", async () =>
      assert.ok(colorBuffer.terminateRunningTask.mock.callCount() > 0));
  });

  describe("when created without a previous state", function () {
    beforeEach(async function () {
      registerViewProvider();
      colorBuffer = project.colorBufferForEditor(editor);
      await colorBuffer.initialize();
    });

    it("scans the buffer for colors without waiting for the project variables", async function () {
      assert.deepEqual(colorBuffer.getColorMarkers().length, 4);
      return assert.deepEqual(colorBuffer.getValidColorMarkers().length, 3);
    });

    it("creates the corresponding markers in the text editor", async () =>
      assert.deepEqual(colorBuffer.getMarkerLayer().findMarkers().length, 4));

    it("knows that it is legible as a variables source file", async () =>
      assert.ok(colorBuffer.isVariablesSource()));

    describe("when the editor is destroyed", () =>
      it("destroys the color buffer at the same time", async function () {
        editor.destroy();

        return assert.equal(project.colorBuffersByEditorId[editor.id], undefined);
      }));

    describe("when the color buffer is destroyed", function () {
      it("completes a scan started before the destruction without reporting an error", async function (t) {
        t.mock.method(console, "log", () => {});

        const promise = colorBuffer.update();
        colorBuffer.destroy();

        await promise;
        assert.equal(console.log.mock.callCount(), 0);
      });

      it("scans nothing at all", async function () {
        colorBuffer.destroy();

        await colorBuffer.scanBufferForColors().then((results) => assert.deepEqual(results, []));
        await colorBuffer.scanBufferForVariables().then((results) => assert.deepEqual(results, []));
      });

      it("does not update its markers any more", async function (t) {
        const updateSpy = t.mock.fn();
        colorBuffer.onDidUpdateColorMarkers(updateSpy);
        colorBuffer.destroy();

        await colorBuffer.update();
        assert.equal(updateSpy.mock.callCount(), 0);
      });

      return it("clears the scan scheduled by the last edit", async function (t) {
        t.mock.timers.enable({ apis: ["setTimeout"] });
        lumine.config.set("color-inline.delayBeforeScan", 300);
        t.mock.method(colorBuffer, "update");

        editor.insertText(" ");
        editor.getBuffer().emitter.emit("did-stop-changing", { changes: [] });
        assert.notEqual(colorBuffer.timeout, null);

        colorBuffer.destroy();
        assert.equal(colorBuffer.timeout, null);

        t.mock.timers.tick(500);
        t.mock.timers.reset();
        return assert.equal(colorBuffer.update.mock.callCount(), 0);
      });
    });

    describe("::getColorMarkerAtBufferPosition", function () {
      describe("when the buffer position is contained in a marker range", () =>
        it("returns the corresponding color marker", async function () {
          const colorMarker = colorBuffer.getColorMarkerAtBufferPosition([2, 15]);
          return assert.deepEqual(colorMarker, colorBuffer.colorMarkers[1]);
        }));

      return describe("when the buffer position is not contained in a marker range", () =>
        it("returns undefined", async () =>
          assert.equal(colorBuffer.getColorMarkerAtBufferPosition([1, 15]), undefined)));
    });

    //#    ##     ##    ###    ########   ######
    //#    ##     ##   ## ##   ##     ## ##    ##
    //#    ##     ##  ##   ##  ##     ## ##
    //#    ##     ## ##     ## ########   ######
    //#     ##   ##  ######### ##   ##         ##
    //#      ## ##   ##     ## ##    ##  ##    ##
    //#       ###    ##     ## ##     ##  ######

    describe("when the project variables becomes available", function () {
      let updateSpy;
      beforeEach(async function (t) {
        registerViewProvider();
        updateSpy = t.mock.fn();
        colorBuffer.onDidUpdateColorMarkers(updateSpy);
        await colorBuffer.variablesAvailable();
      });

      it("replaces the invalid markers that are now valid", async function () {
        assert.deepEqual(colorBuffer.getValidColorMarkers().length, 4);
        assert.deepEqual(updateSpy.mock.calls[0].arguments[0].created.length, 1);
        return assert.deepEqual(updateSpy.mock.calls[0].arguments[0].destroyed.length, 1);
      });

      describe("when a variable is edited", function () {
        let colorsUpdateSpy;
        beforeEach(async function (t) {
          registerViewProvider();
          colorsUpdateSpy = t.mock.fn();
          colorBuffer.onDidUpdateColorMarkers(colorsUpdateSpy);
          return editBuffer("#336699", { start: [0, 13], end: [0, 17] });
        });

        return it("updates the modified colors", async function () {
          await conditionPromise(() => colorsUpdateSpy.mock.callCount() > 0);
          await waitsForQuiet(() => colorsUpdateSpy.mock.callCount());
          assert.deepEqual(colorsUpdateSpy.mock.calls[0].arguments[0].destroyed.length, 2);
          assert.deepEqual(colorsUpdateSpy.mock.calls[0].arguments[0].created.length, 2);
        });
      });

      describe("when a new variable is added", function () {
        const [_colorsUpdateSpy] = Array.from([]);

        beforeEach(async function (t) {
          registerViewProvider();
          await colorBuffer.variablesAvailable();

          updateSpy = t.mock.fn();
          colorBuffer.onDidUpdateColorMarkers(updateSpy);
          editor.moveToBottom();
          editBuffer("\nfoo = base-color");
          await conditionPromise(() => updateSpy.mock.callCount() > 0);
          await waitsForQuiet(() => updateSpy.mock.callCount());
        });

        return it("dispatches the new marker in a did-update-color-markers event", async function () {
          assert.deepEqual(updateSpy.mock.calls[0].arguments[0].destroyed.length, 0);
          return assert.deepEqual(updateSpy.mock.calls[0].arguments[0].created.length, 1);
        });
      });

      describe("when a variable is removed", function () {
        let colorsUpdateSpy;
        beforeEach(async function (t) {
          registerViewProvider();
          colorsUpdateSpy = t.mock.fn();
          colorBuffer.onDidUpdateColorMarkers(colorsUpdateSpy);
          editBuffer("", { start: [0, 0], end: [0, 17] });
          await conditionPromise(() => colorsUpdateSpy.mock.callCount() > 0);
          await waitsForQuiet(() => colorsUpdateSpy.mock.callCount());
        });

        return it("invalidates colors that were relying on the deleted variables", async function () {
          assert.deepEqual(colorBuffer.getColorMarkers().length, 3);
          return assert.deepEqual(colorBuffer.getValidColorMarkers().length, 2);
        });
      });

      return describe("::serialize", function () {
        beforeEach(async () => await colorBuffer.variablesAvailable());

        return it("returns the whole buffer data", async function () {
          const expected = jsonFixture("four-variables-buffer.json", {
            id: editor.id,
            root: lumine.project.getPaths()[0],
            colorMarkers: colorBuffer.getColorMarkers().map((m) => m.marker.id),
          });

          return assert.deepEqual(colorBuffer.serialize(), expected);
        });
      });
    });

    //#     ######   #######  ##        #######  ########   ######
    //#    ##    ## ##     ## ##       ##     ## ##     ## ##    ##
    //#    ##       ##     ## ##       ##     ## ##     ## ##
    //#    ##       ##     ## ##       ##     ## ########   ######
    //#    ##       ##     ## ##       ##     ## ##   ##         ##
    //#    ##    ## ##     ## ##       ##     ## ##    ##  ##    ##
    //#     ######   #######  ########  #######  ##     ##  ######

    describe("with a buffer with only colors", function () {
      beforeEach(async function () {
        registerViewProvider();
        await lumine.workspace.open("buttons.styl").then((o) => (editor = o));

        colorBuffer = project.colorBufferForEditor(editor);
      });

      it("creates the color markers for the variables used in the buffer", async function () {
        await colorBuffer.variablesAvailable();
        assert.deepEqual(colorBuffer.getColorMarkers().length, 3);
      });

      describe("when a color marker value is changed", function () {
        let colorsUpdateSpy;

        beforeEach(async function (t) {
          registerViewProvider();
          await colorBuffer.variablesAvailable();

          colorsUpdateSpy = t.mock.fn();
          colorBuffer.onDidUpdateColorMarkers(colorsUpdateSpy);
          editBuffer("#336699", { start: [1, 13], end: [1, 23] });
          await conditionPromise(() => colorsUpdateSpy.mock.callCount() > 0);
          await waitsForQuiet(() => colorsUpdateSpy.mock.callCount());
        });

        it("updates the modified color marker", async function () {
          const markers = colorBuffer.getColorMarkers();
          const marker = markers[markers.length - 1];
          return checkColor(marker.color, "#336699");
        });

        return it("updates only the affected marker", async function () {
          assert.deepEqual(colorsUpdateSpy.mock.calls[0].arguments[0].destroyed.length, 1);
          return assert.deepEqual(colorsUpdateSpy.mock.calls[0].arguments[0].created.length, 1);
        });
      });

      describe("when new lines changes the markers range", function () {
        let colorsUpdateSpy;

        beforeEach(async function (t) {
          registerViewProvider();
          await colorBuffer.variablesAvailable();

          colorsUpdateSpy = t.mock.fn();
          colorBuffer.onDidUpdateColorMarkers(colorsUpdateSpy);
          editBuffer("#fff\n\n", { start: [0, 0], end: [0, 0] });
          await conditionPromise(() => colorsUpdateSpy.mock.callCount() > 0);
          await waitsForQuiet(() => colorsUpdateSpy.mock.callCount());
        });

        return it("does not destroys the previous markers", async function () {
          assert.deepEqual(colorsUpdateSpy.mock.calls[0].arguments[0].destroyed.length, 0);
          return assert.deepEqual(colorsUpdateSpy.mock.calls[0].arguments[0].created.length, 1);
        });
      });

      describe("when a new color is added", function () {
        let colorsUpdateSpy;

        beforeEach(async function (t) {
          registerViewProvider();
          await colorBuffer.variablesAvailable();

          colorsUpdateSpy = t.mock.fn();
          colorBuffer.onDidUpdateColorMarkers(colorsUpdateSpy);
          editor.moveToBottom();
          editBuffer("\n#336699");
          await conditionPromise(() => colorsUpdateSpy.mock.callCount() > 0);
          await waitsForQuiet(() => colorsUpdateSpy.mock.callCount());
        });

        it("adds a marker for the new color", async function () {
          const markers = colorBuffer.getColorMarkers();
          const marker = markers[markers.length - 1];
          assert.deepEqual(markers.length, 4);
          checkColor(marker.color, "#336699");
          return assert.deepEqual(colorBuffer.getMarkerLayer().findMarkers().length, 4);
        });

        return it("dispatches the new marker in a did-update-color-markers event", async function () {
          assert.deepEqual(colorsUpdateSpy.mock.calls[0].arguments[0].destroyed.length, 0);
          return assert.deepEqual(colorsUpdateSpy.mock.calls[0].arguments[0].created.length, 1);
        });
      });

      return describe("when a color marker is removed", function () {
        let colorsUpdateSpy;

        beforeEach(async function (t) {
          registerViewProvider();
          await colorBuffer.variablesAvailable();

          colorsUpdateSpy = t.mock.fn();
          colorBuffer.onDidUpdateColorMarkers(colorsUpdateSpy);
          editBuffer("", { start: [1, 2], end: [1, 23] });
          await conditionPromise(() => colorsUpdateSpy.mock.callCount() > 0);
          await waitsForQuiet(() => colorsUpdateSpy.mock.callCount());
        });

        it("updates the modified color marker", async () =>
          assert.deepEqual(colorBuffer.getColorMarkers().length, 2));

        it("updates only the affected marker", async function () {
          assert.deepEqual(colorsUpdateSpy.mock.calls[0].arguments[0].destroyed.length, 1);
          return assert.deepEqual(colorsUpdateSpy.mock.calls[0].arguments[0].created.length, 0);
        });

        return it("removes the previous editor markers", async () =>
          assert.deepEqual(colorBuffer.getMarkerLayer().findMarkers().length, 2));
      });
    });

    describe("with a buffer whose scope is not one of source files", function () {
      beforeEach(async function () {
        registerViewProvider();
        await lumine.workspace.open("project/lib/main.coffee").then((o) => (editor = o));

        colorBuffer = project.colorBufferForEditor(editor);

        await colorBuffer.variablesAvailable();
      });

      return it("does not renders colors from variables", async () =>
        assert.deepEqual(colorBuffer.getColorMarkers().length, 4));
    });

    return describe("with a buffer in crlf mode", function () {
      beforeEach(async function () {
        registerViewProvider();
        await lumine.workspace.open("crlf.styl").then((o) => (editor = o));

        colorBuffer = project.colorBufferForEditor(editor);

        await colorBuffer.variablesAvailable();
      });

      return it("creates a marker for each colors", async () =>
        assert.deepEqual(colorBuffer.getValidColorMarkers().length, 2));
    });
  });

  //#    ####  ######   ##    ##  #######  ########  ######## ########
  //#     ##  ##    ##  ###   ## ##     ## ##     ## ##       ##     ##
  //#     ##  ##        ####  ## ##     ## ##     ## ##       ##     ##
  //#     ##  ##   #### ## ## ## ##     ## ########  ######   ##     ##
  //#     ##  ##    ##  ##  #### ##     ## ##   ##   ##       ##     ##
  //#     ##  ##    ##  ##   ### ##     ## ##    ##  ##       ##     ##
  //#    ####  ######   ##    ##  #######  ##     ## ######## ########

  describe("with a buffer part of the global ignored files", function () {
    beforeEach(async function () {
      registerViewProvider();
      project.setIgnoredNames([]);
      lumine.config.set("color-inline.ignoredNames", ["project/vendor/*"]);

      await lumine.workspace.open("project/vendor/css/variables.less").then((o) => (editor = o));

      colorBuffer = project.colorBufferForEditor(editor);

      await colorBuffer.variablesAvailable();
    });

    it("knows that it is part of the ignored files", async () =>
      assert.ok(colorBuffer.isIgnored()));

    it("knows that it is a variables source file", async () =>
      assert.ok(colorBuffer.isVariablesSource()));

    return it("scans the buffer for variables for in-buffer use only", async function () {
      assert.deepEqual(colorBuffer.getColorMarkers().length, 20);
      const validMarkers = colorBuffer.getColorMarkers().filter((m) => m.color.isValid());

      return assert.deepEqual(validMarkers.length, 20);
    });
  });

  describe("with a buffer part of the project ignored files", function () {
    beforeEach(async function () {
      registerViewProvider();
      await lumine.workspace.open("project/vendor/css/variables.less").then((o) => (editor = o));

      colorBuffer = project.colorBufferForEditor(editor);

      await colorBuffer.variablesAvailable();
    });

    it("knows that it is part of the ignored files", async () =>
      assert.ok(colorBuffer.isIgnored()));

    it("knows that it is a variables source file", async () =>
      assert.ok(colorBuffer.isVariablesSource()));

    it("scans the buffer for variables for in-buffer use only", async function () {
      assert.deepEqual(colorBuffer.getColorMarkers().length, 20);
      const validMarkers = colorBuffer.getColorMarkers().filter((m) => m.color.isValid());

      return assert.deepEqual(validMarkers.length, 20);
    });

    return describe("when the buffer is edited", function () {
      beforeEach(async function (t) {
        registerViewProvider();
        const colorsUpdateSpy = t.mock.fn();
        colorBuffer.onDidUpdateColorMarkers(colorsUpdateSpy);
        editor.moveToBottom();
        editBuffer("\n\n@new-color: @base0;\n");
        await conditionPromise(() => colorsUpdateSpy.mock.callCount() > 0);
        await waitsForQuiet(() => colorsUpdateSpy.mock.callCount());
      });

      return it("finds the newly added color", async function () {
        assert.deepEqual(colorBuffer.getColorMarkers().length, 21);
        const validMarkers = colorBuffer.getColorMarkers().filter((m) => m.color.isValid());

        return assert.deepEqual(validMarkers.length, 21);
      });
    });
  });

  //#    ##    ##  #######  ##     ##    ###    ########   ######
  //#    ###   ## ##     ## ##     ##   ## ##   ##     ## ##    ##
  //#    ####  ## ##     ## ##     ##  ##   ##  ##     ## ##
  //#    ## ## ## ##     ## ##     ## ##     ## ########   ######
  //#    ##  #### ##     ##  ##   ##  ######### ##   ##         ##
  //#    ##   ### ##     ##   ## ##   ##     ## ##    ##  ##    ##
  //#    ##    ##  #######     ###    ##     ## ##     ##  ######

  describe("with a buffer not being a variable source", function () {
    beforeEach(async function () {
      registerViewProvider();
      await lumine.workspace.open("project/lib/main.coffee").then((o) => (editor = o));

      colorBuffer = project.colorBufferForEditor(editor);

      await colorBuffer.variablesAvailable();
    });

    it("knows that it is not part of the source files", async () =>
      assert.ok(!colorBuffer.isVariablesSource()));

    it("knows that it is not part of the ignored files", async () =>
      assert.ok(!colorBuffer.isIgnored()));

    it("scans the buffer for variables for in-buffer use only", async function () {
      assert.deepEqual(colorBuffer.getColorMarkers().length, 4);
      const validMarkers = colorBuffer.getColorMarkers().filter((m) => m.color.isValid());

      return assert.deepEqual(validMarkers.length, 4);
    });

    return describe("when the buffer is edited", function () {
      beforeEach(async function (t) {
        registerViewProvider();
        const colorsUpdateSpy = t.mock.fn();
        t.mock.method(project, "reloadVariablesForPath");
        colorBuffer.onDidUpdateColorMarkers(colorsUpdateSpy);
        editor.moveToBottom();
        editBuffer("\n\n@new-color = red;\n");
        await conditionPromise(() => colorsUpdateSpy.mock.callCount() > 0);
        await waitsForQuiet(() => colorsUpdateSpy.mock.callCount());
      });

      it("finds the newly added color", async function () {
        assert.deepEqual(colorBuffer.getColorMarkers().length, 5);
        const validMarkers = colorBuffer.getColorMarkers().filter((m) => m.color.isValid());

        return assert.deepEqual(validMarkers.length, 5);
      });

      return it("does not ask the project to reload the variables", async function () {
        return assert.equal(project.reloadVariablesForPath.mock.callCount(), 0);
      });
    });
  });

  //#    ########  ########  ######  ########  #######  ########  ########
  //#    ##     ## ##       ##    ##    ##    ##     ## ##     ## ##
  //#    ##     ## ##       ##          ##    ##     ## ##     ## ##
  //#    ########  ######    ######     ##    ##     ## ########  ######
  //#    ##   ##   ##             ##    ##    ##     ## ##   ##   ##
  //#    ##    ##  ##       ##    ##    ##    ##     ## ##    ##  ##
  //#    ##     ## ########  ######     ##     #######  ##     ## ########

  return describe("when created with a previous state", function () {
    describe("with variables and colors", function () {
      beforeEach(async function () {
        registerViewProvider();
        await project.initialize();
        {
          project.colorBufferForEditor(editor).destroy();

          const state = jsonFixture("four-variables-buffer.json", {
            id: editor.id,
            root: lumine.project.getPaths()[0],
            colorMarkers: __range__(-1, -4, true),
          });
          state.editor = editor;
          state.project = project;
          colorBuffer = new ColorBuffer(state);
        }
      });

      it("creates markers from the state object", async () =>
        assert.deepEqual(colorBuffer.getColorMarkers().length, 4));

      it("restores the markers properties", async function () {
        const colorMarker = colorBuffer.getColorMarkers()[3];
        checkColor(colorMarker.color, 255, 255, 255, 0.5);
        return assert.deepEqual(colorMarker.color.variables, ["base-color"]);
      });

      it("restores the editor markers", async () =>
        assert.deepEqual(colorBuffer.getMarkerLayer().findMarkers().length, 4));

      return it("restores the ability to fetch markers", async function () {
        assert.deepEqual(colorBuffer.findColorMarkers().length, 4);

        return colorBuffer.findColorMarkers().map((marker) => assert.notEqual(marker, undefined));
      });
    });

    return describe("with an invalid color", function () {
      beforeEach(async function () {
        registerViewProvider();
        await lumine.workspace.open("invalid-color.styl").then((o) => (editor = o));

        await project.initialize();

        {
          const state = jsonFixture("invalid-color-buffer.json", {
            id: editor.id,
            root: lumine.project.getPaths()[0],
            colorMarkers: [-1],
          });
          state.editor = editor;
          state.project = project;
          colorBuffer = new ColorBuffer(state);
        }
      });

      return it("creates markers from the state object", async function () {
        assert.deepEqual(colorBuffer.getColorMarkers().length, 1);
        return assert.deepEqual(colorBuffer.getValidColorMarkers().length, 0);
      });
    });
  });
});

function __range__(left, right, inclusive) {
  let range = [];
  let ascending = left < right;
  let end = !inclusive ? right : ascending ? right + 1 : right - 1;
  for (let i = left; ascending ? i < end : i > end; ascending ? i++ : i--) {
    range.push(i);
  }
  return range;
}
