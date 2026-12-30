const { checkColor } = require("../../spec/helpers/matchers");
const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const { registerViewProvider } = require("../../spec/helpers/view-provider");
const fs = require("fs");
const path = require("path");
const LANGUAGE_COFFEE_SCRIPT_PATH = path.join(__dirname, "../../..", "language-coffee-script");
const LANGUAGE_LESS_PATH = path.join(__dirname, "../../..", "language-less");
require("../../spec/helpers/spec-helper");

const { mousedown } = require("../../spec/helpers/events");
const Color = require("../../lib/colors/color");
const ColorBufferElement = require("../../lib/buffers/color-buffer-element");

const _sleep = async function (duration) {
  const t = new Date();
  await conditionPromise(() => new Date() - t > duration);
};

describe("ColorBufferElement", function () {
  // Processing fixtures use a real grammar; None deliberately disables this package.
  beforeEach(async () => {
    await lumine.packages.activatePackage("language-text");
  });

  let editor, editorElement, colorBuffer, colors, project, colorBufferElement, testContent;

  const isVisible = (decoration) => !/-in-selection/.test(decoration.properties.class);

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

  const _jsonFixture = function (fixture, data) {
    const jsonPath = path.resolve(__dirname, "../../spec", "fixtures", fixture);
    let json = fs.readFileSync(jsonPath).toString();
    json = json.replace(/#\{(\w+)\}/g, (m, w) => data[w]);

    return JSON.parse(json);
  };

  const getEditorDecorations = (_type, targetEditor = editor) =>
    targetEditor
      .getDecorations()
      .filter((d) => d.properties.class.startsWith("color-inline-background"));

  beforeEach(async function () {
    registerViewProvider();
    const workspaceElement = lumine.views.getView(lumine.workspace);
    globalThis.attachToDOM(workspaceElement);
    testContent = document.body.querySelector("#test-content");

    testContent.appendChild(workspaceElement);

    lumine.config.set("editor.softWrap", true);
    lumine.config.set("editor.softWrapMaxColumn", 40);

    lumine.config.set("color-inline.delayBeforeScan", 0);
    lumine.config.set("color-inline.sourceNames", ["*.styl", "*.less"]);

    await lumine.workspace.open("four-variables.styl").then(function (o) {
      editor = o;
      return (editorElement = lumine.views.getView(editor));
    });

    await lumine.packages.activatePackage("color-inline").then(function (pkg) {
      colors = pkg.mainModule;
      return (project = colors.getProject());
    });
  });

  afterEach(async () => (colorBuffer != null ? colorBuffer.destroy() : undefined));

  return describe("when an editor is opened", function () {
    beforeEach(async function () {
      registerViewProvider();
      colorBuffer = project.colorBufferForEditor(editor);
      colorBufferElement = lumine.views.getView(colorBuffer);
      return colorBufferElement.attach();
    });

    it("is associated to the ColorBuffer model", async function () {
      assert.notEqual(colorBufferElement, undefined);
      return assert.equal(colorBufferElement.getModel(), colorBuffer);
    });

    it("attaches itself in the target text editor element", async function () {
      assert.ok(colorBufferElement.parentNode instanceof HTMLElement);
      return assert.ok(
        editorElement.querySelector(".lines color-inline-markers") instanceof HTMLElement,
      );
    });

    describe("when the color buffer is initialized", function () {
      beforeEach(async () => await colorBuffer.initialize());

      it("creates markers views for every visible buffer marker", async () =>
        assert.deepEqual(getEditorDecorations("background").length, 3));

      it("ignores a swatch retired before the selection update runs", () => {
        const [marker] = colorBuffer.getValidColorMarkers();
        marker.destroy();
        assert.doesNotThrow(() => colorBufferElement.updateSelections());
      });

      it("does not schedule selection work with no swatches on screen", async () => {
        editor.setText("plain text");
        await conditionPromise(
          () => !colorBufferElement.displayedMarkers.length,
          "all previous swatches to retire",
        );
        lumine.views.performDocumentUpdate();
        editor.setCursorBufferPosition([0, 3]);
        assert.ok(!colorBufferElement.updateRequested, "no pending selection update");
      });

      async function manySwatches() {
        editor.update({ softWrapped: false });
        editor.setText(Array(300).fill("#abcdef").join("\n"));
        await conditionPromise(
          () => colorBufferElement.displayedMarkers.length === 300,
          "the complete palette to be decorated",
        );
        const byRow = new Map(
          colorBufferElement.displayedMarkers.map((marker) => [
            marker.getBufferRange().start.row,
            marker,
          ]),
        );
        return (row) => colorBufferElement.decorationByMarkerId[byRow.get(row).id];
      }

      it("checks only old and new swatches for sparse selections including both endpoints", async (t) => {
        const decoration = await manySwatches();
        editor.setCursorBufferPosition([3, 0]);
        colorBufferElement.updateSelections();
        assert.ok(!isVisible(decoration(3)));
        const check = t.mock.method(editor, "selectionIntersectsBufferRange");
        editor.setSelectedBufferRanges(
          [
            [
              [15, 7],
              [15, 7],
            ],
            [
              [270, 1],
              [271, 3],
            ],
          ],
          { autoscroll: false },
        );
        check.mock.resetCalls();
        colorBufferElement.updateSelections();
        assert.equal(check.mock.callCount(), 4);
        assert.ok(isVisible(decoration(3)));
        for (const row of [15, 270, 271]) assert.ok(!isVisible(decoration(row)));
        editor.setCursorBufferPosition([290, 2]);
        colorBufferElement.updateSelections();
        for (const row of [15, 270, 271]) assert.ok(isVisible(decoration(row)));
        assert.ok(!isVisible(decoration(290)));

        const preview = editor.beginColumnSelection([1, 1]);
        preview.update([4, 5]);
        colorBufferElement.updateSelections();
        for (const row of [1, 2, 3, 4]) assert.ok(!isVisible(decoration(row)));
        preview.cancel();
        colorBufferElement.updateSelections();
        for (const row of [1, 2, 3, 4]) assert.ok(isVisible(decoration(row)));
        assert.ok(!isVisible(decoration(290)));
      });

      it("lets a nested selection pass own a replacement and stops after destruction", async () => {
        const decoration = await manySwatches();
        editor.setCursorBufferPosition([2, 3]);
        colorBufferElement.updateSelections();
        const original = decoration(2);
        const subscription = original.onDidChangeProperties(() => {
          subscription.dispose();
          editor.setCursorBufferPosition([250, 1], { autoscroll: false });
          colorBufferElement.updateSelections();
        });
        editor.setSelectedBufferRange(
          [
            [20, 0],
            [24, 4],
          ],
          { autoscroll: false },
        );
        colorBufferElement.updateSelections();
        assert.ok(isVisible(original));
        assert.ok(isVisible(decoration(20)));
        assert.ok(!isVisible(decoration(250)));
        lumine.config.set("color-inline.markerType", "outline");
        assert.ok(decoration(2) !== original, "mode change replaced the text decoration");
        assert.ok(!isVisible(decoration(250)));
        decoration(250).onDidChangeProperties(() => colorBufferElement.destroy());
        editor.setSelectedBufferRange(
          [
            [1, 0],
            [3, 7],
          ],
          { autoscroll: false },
        );
        colorBufferElement.updateSelections();
        assert.ok(colorBufferElement.destroyed);
        assert.equal(colorBufferElement.selectedMarkers.size, 0);
      });

      it("tracks a column preview without scanning every cursor for every swatch", (testContext) => {
        const [marker] = colorBuffer.getValidColorMarkers();
        const decoration = getEditorDecorations("background").find(
          (item) => item.getMarker() === marker.marker,
        );
        const range = marker.getScreenRange();
        editor.setCursorBufferPosition(editor.getEofBufferPosition());
        const scan = testContext.mock.method(editor, "getSelections");
        const session = editor.beginColumnSelection(range.start);
        session.update(range.end);
        colorBufferElement.updateSelections();
        assert.equal(isVisible(decoration), false);
        assert.equal(scan.mock.callCount(), 0);
        session.cancel();
        lumine.views.performDocumentUpdate();
        assert.equal(isVisible(decoration), true);
      });

      it("defers selection projection in a hidden editor and refreshes it when shown", (testContext) => {
        const [marker] = colorBuffer.getValidColorMarkers();
        const decoration = getEditorDecorations("background").find(
          (item) => item.getMarker() === marker.marker,
        );
        const component = editorElement.getComponent();
        const style = editorElement.style.display;
        const projectRange = testContext.mock.method(editor, "selectionIntersectsBufferRange");
        try {
          editorElement.style.display = "none";
          component.didHide();
          editor.setSelectedBufferRange(marker.getBufferRange(), { autoscroll: false });
          editor.update({ softWrapMaxColumn: 8 });
          lumine.views.performDocumentUpdate();

          assert.equal(projectRange.mock.callCount(), 0);
          assert.equal(isVisible(decoration), true);

          editorElement.style.display = style;
          component.didShow();
          lumine.views.performDocumentUpdate();

          assert.ok(projectRange.mock.callCount() > 0);
          assert.deepEqual(marker.getScreenRange(), marker.marker.getScreenRange());
          assert.equal(isVisible(decoration), false);
        } finally {
          editorElement.style.display = style;
        }
      });

      it("refreshes annotation contrast when user styles change the syntax background", async () => {
        const themes = lumine.themes.getActiveThemeNames();
        const originalText = editor.getText();
        const white = lumine.styles.addStyleSheet(
          ":root { --syntax-background-color: white; } lumine-text-editor:not([mini]) { background-color: var(--syntax-background-color); }",
          { priority: 2 },
        );
        let dark;
        try {
          editor.setText("color: rgba(70, 72, 83, 0.06)");
          editor.setCursorBufferPosition([0, 0]);
          await colorBuffer.update();
          await waitForFrames(() => editorElement.querySelector(".color-inline-background"));
          assert.equal(
            getComputedStyle(editorElement.querySelector(".color-inline-background")).color,
            "rgb(0, 0, 0)",
          );
          const [original] = getEditorDecorations("background");
          dark = lumine.styles.addStyleSheet(
            ":root { --syntax-background-color: color-mix(in srgb, #102030, #102030); }",
            { priority: 2 },
          );
          await waitForFrames(() => {
            const annotation = editorElement.querySelector(".color-inline-background");
            return annotation && getComputedStyle(annotation).color === "rgb(255, 255, 255)";
          });
          assert.deepEqual(lumine.themes.getActiveThemeNames(), themes);
          assert.equal(colorBuffer.getValidColorMarkers().length, 1);
          assert.ok(
            getEditorDecorations("background")[0] === original,
            "Changing contrast should retain the existing decoration",
          );
        } finally {
          dark?.dispose();
          white.dispose();
          editor.setText(originalText);
        }
      });

      describe("when the project variables are initialized", () =>
        it("creates markers for the new valid colors", async function () {
          await colorBuffer.variablesAvailable();
          assert.deepEqual(getEditorDecorations("background").length, 4);
        }));

      describe("when a selection intersects a marker range", function () {
        beforeEach(async (testContext) =>
          testContext.mock.method(colorBufferElement, "updateSelections"),
        );

        describe("after the markers views was created", function () {
          beforeEach(async function () {
            registerViewProvider();
            await colorBuffer.variablesAvailable();
            await editor.setSelectedBufferRange([
              [2, 12],
              [2, 14],
            ]);
            const previousUpdates = colorBufferElement.updateSelections.mock.callCount();
            await conditionPromise(
              () => colorBufferElement.updateSelections.mock.callCount() > previousUpdates,
            );
          });

          return it("hides the intersected marker", async function () {
            const decorations = getEditorDecorations("background");

            assert.ok(isVisible(decorations[0]));
            assert.ok(isVisible(decorations[1]));
            assert.ok(isVisible(decorations[2]));
            return assert.ok(!isVisible(decorations[3]));
          });
        });

        return describe("before all the markers views was created", function () {
          beforeEach(async function () {
            registerViewProvider();
            await editor.setSelectedBufferRange([
              [0, 0],
              [2, 14],
            ]);
            const previousUpdates = colorBufferElement.updateSelections.mock.callCount();
            await conditionPromise(
              () => colorBufferElement.updateSelections.mock.callCount() > previousUpdates,
            );
          });

          it("hides the existing markers", async function () {
            const decorations = getEditorDecorations("background");

            assert.ok(!isVisible(decorations[0]));
            assert.ok(isVisible(decorations[1]));
            return assert.ok(isVisible(decorations[2]));
          });

          return describe("and the markers are updated", function () {
            beforeEach(async function () {
              registerViewProvider();
              await colorBuffer.variablesAvailable();
              await conditionPromise(
                () => getEditorDecorations("background").length === 4,
                "new marker decorated",
              );
            });

            return it("hides the created markers", async function () {
              const decorations = getEditorDecorations("background");
              assert.ok(!isVisible(decorations[0]));
              assert.ok(isVisible(decorations[1]));
              assert.ok(isVisible(decorations[2]));
              return assert.ok(!isVisible(decorations[3]));
            });
          });
        });
      });

      describe("when some markers are destroyed", function () {
        let spy;
        beforeEach(async function (testContext) {
          registerViewProvider();
          spy = testContext.mock.fn();
          colorBufferElement.onDidUpdate(spy);
          editBuffer("", { start: [4, 0], end: [8, 0] });
          await conditionPromise(() => spy.mock.callCount() > 0);
        });

        return it("releases the unused markers", async () =>
          assert.deepEqual(getEditorDecorations("background").length, 2));
      });

      describe("when the current pane is splitted to the right", function () {
        beforeEach(async function () {
          registerViewProvider();
          await colorBuffer.variablesAvailable();
          // The spec wants the same editor in both panes. `pane:split-right`
          // has not carried the active item across since long before this fork,
          // and the version gate that used to pick between the two read the
          // editor's minor as `0`, so it took the branch that leaves the new
          // pane empty and then waited forever for a second text editor.
          lumine.commands.dispatch(editorElement, "pane:split-right-and-copy-active-item");

          await conditionPromise(
            () => (editor = lumine.workspace.getTextEditors()[1]),
            "text editor",
          );

          await conditionPromise(
            () => (colorBufferElement = lumine.views.getView(project.colorBufferForEditor(editor))),
            "color buffer element",
          );
          colorBuffer = project.colorBufferForEditor(editor);
          await colorBuffer.initialize();
          await colorBuffer.variablesAvailable();
        });

        return it("should keep all the buffer elements attached", async function () {
          const editors = lumine.workspace.getTextEditors();

          return editors.forEach(function (editor) {
            editorElement = lumine.views.getView(editor);
            colorBufferElement = editorElement.querySelector("color-inline-markers");
            assert.ok(colorBufferElement instanceof HTMLElement);

            return assert.deepEqual(getEditorDecorations("background", editor).length, 4);
          });
        });
      });

      describe("when the marker type is set to dot", function () {
        beforeEach(async function () {
          await colorBuffer.initialize();
          lumine.config.set("color-inline.markerType", "dot");
        });

        it("does no offset work while a vertical scroll keeps the same visible rows", async function (testContext) {
          testContext.mock.method(colorBufferElement, "scheduleDotDecorationsOffsetsUpdate");

          editorElement.emitter.emit("did-change-scroll-top", 10);
          await new Promise((resolve) => requestAnimationFrame(resolve));

          assert.equal(colorBufferElement.scheduleDotDecorationsOffsetsUpdate.mock.callCount(), 0);
        });

        it("positions dots when their row first enters the viewport", async (t) => {
          const [marker] = colorBuffer.getValidColorMarkers();
          const { row } = marker.marker.getStartScreenPosition();
          const decoration = colorBufferElement.decorationByMarkerId[marker.id];
          const item = decoration.getProperties().item;
          let visibleRow = row + 1;
          t.mock.method(editorElement, "getFirstVisibleScreenRow", () => visibleRow);
          t.mock.method(editorElement, "getLastVisibleScreenRow", () => visibleRow);
          item.style.left = "-123px";
          colorBufferElement.updateGutterDecorations();
          assert.equal(item.style.left, "-123px");
          visibleRow = row;
          editorElement.emitter.emit("did-change-scroll-top", 0);
          await waitForFrames(() => item.style.left !== "-123px");
          assert.equal(colorBufferElement.decorationByMarkerId[marker.id], decoration);
          const expected =
            editorElement.pixelPositionForScreenPosition([row, Infinity]).left -
            editorElement.getScrollLeft();
          assert.ok(Math.abs(parseFloat(item.style.left) - expected) < 0.01);
        });

        it("mounts the selected dots on the first frame after jumps and reuses them on reversals", async () => {
          editorElement.style.cssText = "position:fixed;inset:0;width:800px;height:480px";
          editorElement.setUpdatedSynchronously(false);
          const lines = Array(400).fill("#abcdef");
          lines[350] = "#123456 #abcdef #654321";
          editor.setText(lines.join("\n"));
          await conditionPromise(
            () => colorBufferElement.displayedMarkers.length === 402,
            "color markers for the whole document",
          );
          await waitForFrames(() => editorElement.getLastVisibleScreenRow() > 10);
          const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
          const jump = async (row) => {
            editorElement.setScrollTop(editor.getLineHeightInPixels() * row);
            await frame();
            const first = editorElement.getFirstVisibleScreenRow();
            const last = editorElement.getLastVisibleScreenRow();
            assert.ok(Math.abs(first - row) <= 1);
            const decorations = colorBufferElement.decorationByMarkerId;
            assert.ok(Object.keys(decorations).length < 100);
            for (const marker of colorBuffer.findColorMarkers({
              startsInScreenRange: [
                [first, 0],
                [last, Infinity],
              ],
            })) {
              const { item, class: classes } = decorations[marker.id].getProperties();
              assert.ok(item.isConnected);
              assert.ok(parseFloat(item.style.left) > 0);
              assert.equal(
                classes.endsWith("-in-selection"),
                editor.selectionIntersectsBufferRange(marker.getBufferRange()),
              );
            }
          };
          editor.setSelectedBufferRange(
            [
              [185, 0],
              [185, 7],
            ],
            { autoscroll: false },
          );
          await jump(180);
          const marker = colorBuffer.getColorMarkerAtBufferPosition([185, 1]);
          const selected = colorBufferElement.decorationByMarkerId[marker.id];
          assert.ok(selected.getProperties().class.endsWith("-in-selection"));
          await jump(183);
          await jump(180);
          assert.equal(colorBufferElement.decorationByMarkerId[marker.id], selected);
          await jump(0);
          assert.equal(colorBufferElement.decorationByMarkerId[marker.id], undefined);
          await jump(180);
          assert.notEqual(colorBufferElement.decorationByMarkerId[marker.id], selected);

          lumine.config.set("color-inline.markerType", "gutter");
          await frame();
          const gutter = editorElement.querySelector('[gutter-name="color-inline-gutter"]');
          assert.equal(gutter.style.minWidth, "42px");
          editorElement.setScrollTop(0);
          await frame();
          assert.equal(gutter.style.minWidth, "42px");
          assert.ok(Object.keys(colorBufferElement.decorationByMarkerId).length < 100);
        });

        it("coalesces horizontal scroll events into one offset update", async function (testContext) {
          testContext.mock.method(colorBufferElement, "updateDotDecorationsOffsets");

          editorElement.emitter.emit("did-change-scroll-left", 10);
          editorElement.emitter.emit("did-change-scroll-left", 20);
          editorElement.emitter.emit("did-change-scroll-left", 30);
          await new Promise((resolve) => requestAnimationFrame(resolve));

          assert.equal(colorBufferElement.updateDotDecorationsOffsets.mock.callCount(), 1);
        });

        it("cancels detached offsets and allows new offsets after reattaching", async function (testContext) {
          const update = testContext.mock.method(colorBufferElement, "updateDotDecorationsOffsets");
          const ownerWindow = editorElement.ownerDocument.defaultView;
          colorBufferElement.scheduleDotDecorationsOffsetsUpdate();
          assert.equal(colorBufferElement.dotDecorationsOffsetsFrame.pending, true);

          colorBufferElement.detach();
          assert.equal(colorBufferElement.dotDecorationsOffsetsFrame.pending, false);
          await new Promise((resolve) => ownerWindow.requestAnimationFrame(resolve));
          assert.equal(update.mock.callCount(), 0);

          colorBufferElement.attach();
          // Reattaching immediately places the visible marks. The next
          // scroll must still request exactly one fresh animation frame.
          assert.equal(update.mock.callCount(), 1);
          update.mock.resetCalls();
          colorBufferElement.scheduleDotDecorationsOffsetsUpdate();
          await new Promise((resolve) => ownerWindow.requestAnimationFrame(resolve));
          assert.equal(update.mock.callCount(), 1);
        });

        return it("cancels a pending offset update when the marker type changes", async function (testContext) {
          testContext.mock.method(colorBufferElement, "updateDotDecorationsOffsets");

          editorElement.emitter.emit("did-change-scroll-left", 10);
          lumine.config.set("color-inline.markerType", "background");
          await new Promise((resolve) => requestAnimationFrame(resolve));

          assert.equal(colorBufferElement.updateDotDecorationsOffsets.mock.callCount(), 0);
          assert.equal(colorBufferElement.dotDecorationsOffsetsFrame.pending, false);
        });
      });

      return describe("when the marker type is set to gutter", function () {
        let gutter;

        beforeEach(async function () {
          registerViewProvider();
          await colorBuffer.initialize();
          lumine.config.set("color-inline.markerType", "gutter");
          gutter = editorElement.querySelector('[gutter-name="color-inline-gutter"]');
        });

        it("removes the background styles and decorations", () => {
          assert.equal(colorBufferElement.querySelectorAll("style").length, 0);
          assert.equal(getEditorDecorations("background").length, 0);
        });

        it("adds a custom gutter to the text editor", async () =>
          assert.ok(gutter instanceof HTMLElement));

        it("keeps the selection when middle-clicking a color marker", () => {
          editor.setSelectedBufferRange([
            [0, 0],
            [0, 2],
          ]);
          const marker = gutter.querySelector(".color-inline-gutter-marker span");
          marker.dispatchEvent(
            new MouseEvent("mousedown", { button: 1, bubbles: true, cancelable: true }),
          );
          assert.deepEqual(editor.getSelectedBufferRange().serialize(), [
            [0, 0],
            [0, 2],
          ]);
        });

        it("sets the size of the gutter based on the number of markers in the same row", async () =>
          assert.deepEqual(gutter.style.minWidth, "14px"));

        it("adds a gutter decoration for each color marker", async function () {
          const decorations = editor.getDecorations().filter((d) => d.properties.type === "gutter");
          return assert.deepEqual(decorations.length, 3);
        });

        describe("when the variables become available", function () {
          beforeEach(async () => await colorBuffer.variablesAvailable());

          it("creates decorations for the new valid colors", async function () {
            const decorations = editor
              .getDecorations()
              .filter((d) => d.properties.type === "gutter");
            return assert.deepEqual(decorations.length, 4);
          });

          return describe("when many markers are added on the same line", function () {
            beforeEach(async function (testContext) {
              registerViewProvider();
              const updateSpy = testContext.mock.fn();
              colorBufferElement.onDidUpdate(updateSpy);

              editor.moveToBottom();
              editBuffer("\nlist = #123456, #987654, #abcdef\n");
              await conditionPromise(() => updateSpy.mock.callCount() > 0);
            });

            it("adds the new decorations to the gutter", async function () {
              const decorations = editor
                .getDecorations()
                .filter((d) => d.properties.type === "gutter");

              return assert.deepEqual(decorations.length, 7);
            });

            it("sets the size of the gutter based on the number of markers in the same row", async () =>
              assert.deepEqual(gutter.style.minWidth, "42px"));

            return describe("clicking on a gutter decoration", function () {
              beforeEach(async function () {
                registerViewProvider();

                const decoration = editorElement.querySelector(".color-inline-gutter-marker span");
                return mousedown(decoration);
              });

              it("selects the text in the editor", async () =>
                assert.deepEqual(editor.getSelectedScreenRange().serialize(), [
                  [0, 13],
                  [0, 17],
                ]));

              return it("selects exactly the marker content", async () =>
                assert.deepEqual(editor.getSelectedText(), "#fff"));
            });
          });
        });

        describe("when the marker is changed again", function () {
          beforeEach(async () => lumine.config.set("color-inline.markerType", "background"));

          it("removes the gutter", async () =>
            assert.ok(
              !(
                editorElement.querySelector('[gutter-name="color-inline-gutter"]') instanceof
                HTMLElement
              ),
            ));

          return it("recreates the markers", async () =>
            assert.deepEqual(getEditorDecorations("background").length, 3));
        });

        return describe("when a new buffer is opened", function () {
          beforeEach(async function () {
            registerViewProvider();
            await lumine.workspace.open("project/styles/variables.styl").then(function (e) {
              editor = e;
              editorElement = lumine.views.getView(editor);
              colorBuffer = project.colorBufferForEditor(editor);
              return (colorBufferElement = lumine.views.getView(colorBuffer));
            });

            await colorBuffer.initialize();
            await colorBuffer.variablesAvailable();

            gutter = editorElement.querySelector('[gutter-name="color-inline-gutter"]');
          });

          return it("creates the decorations in the new buffer gutter", async function () {
            const decorations = editor
              .getDecorations()
              .filter((d) => d.properties.type === "gutter");

            return assert.deepEqual(decorations.length, 10);
          });
        });
      });
    });

    describe("when the editor is moved to another pane", function () {
      let pane, newPane;
      beforeEach(async function () {
        registerViewProvider();
        pane = lumine.workspace.getActivePane();
        newPane = pane.splitDown();
        colorBuffer = project.colorBufferForEditor(editor);
        colorBufferElement = lumine.views.getView(colorBuffer);

        pane.moveItemToPane(editor, newPane, 0);

        await conditionPromise(() => getEditorDecorations("background").length);
      });

      return it("moves the editor with the buffer to the new pane", async () =>
        assert.deepEqual(getEditorDecorations("background").length, 3));
    });

    describe("when color-inline.supportedFiletypes settings is defined", function () {
      const loadBuffer = async function (filePath) {
        await lumine.workspace.open(filePath).then(function (o) {
          editor = o;
          editorElement = lumine.views.getView(editor);
          colorBuffer = project.colorBufferForEditor(editor);
          colorBufferElement = lumine.views.getView(colorBuffer);
          return colorBufferElement.attach();
        });

        // File-type exclusions use the grammar's scopes, which are available
        // after its asynchronous tokenization has settled.
        await editor.languageMode.ready;
        await editor.languageMode.atTransactionEnd?.();
        await colorBuffer.initialize();
        await colorBuffer.variablesAvailable();
      };

      beforeEach(async function () {
        registerViewProvider();
        await lumine.packages.activatePackage(LANGUAGE_COFFEE_SCRIPT_PATH);
        await lumine.packages.activatePackage(LANGUAGE_LESS_PATH);
      });

      describe("with the default wildcard", function () {
        beforeEach(async () => lumine.config.set("color-inline.supportedFiletypes", ["*"]));

        it("supports every filetype", async function () {
          await loadBuffer("scope-filter.coffee");
          assert.deepEqual(getEditorDecorations("background").length, 2);

          await loadBuffer("project/vendor/css/variables.less");
          assert.deepEqual(getEditorDecorations("background").length, 20);
        });

        return it("keeps an ignored source's local colors when project variables change", async function (testContext) {
          await loadBuffer("project/vendor/css/variables.less");
          assert.equal(colorBuffer.isIgnored(), true);
          assert.equal(getEditorDecorations("background").length, 20);
          const scanned = testContext.mock.method(colorBuffer, "scanBufferForColors");
          project.emitter.emit("did-update-variables", { created: [], updated: [], destroyed: [] });
          await conditionPromise(() => scanned.mock.callCount() > 0);
          await scanned.mock.calls.at(-1).result;
          await colorBuffer.markerUpdatePromise;
          assert.equal(getEditorDecorations("background").length, 20);
        });
      });

      describe("with a filetype", function () {
        beforeEach(async () => lumine.config.set("color-inline.supportedFiletypes", ["coffee"]));

        return it("supports the specified file type", async function () {
          await loadBuffer("scope-filter.coffee");
          assert.deepEqual(getEditorDecorations("background").length, 2);

          await loadBuffer("project/vendor/css/variables.less");
          assert.deepEqual(getEditorDecorations("background").length, 0);
        });
      });

      return describe("with many filetypes", function () {
        beforeEach(async function () {
          registerViewProvider();
          lumine.config.set("color-inline.supportedFiletypes", ["coffee"]);
          return project.setSupportedFiletypes(["less"]);
        });

        it("supports the specified file types", async function () {
          await loadBuffer("scope-filter.coffee");
          assert.deepEqual(getEditorDecorations("background").length, 2);

          await loadBuffer("project/vendor/css/variables.less");
          assert.deepEqual(getEditorDecorations("background").length, 20);

          await loadBuffer("four-variables.styl");
          assert.deepEqual(getEditorDecorations("background").length, 0);
        });

        return describe("with global file types ignored", function () {
          beforeEach(async function () {
            registerViewProvider();
            lumine.config.set("color-inline.supportedFiletypes", ["coffee"]);
            project.setIgnoreGlobalSupportedFiletypes(true);
            return project.setSupportedFiletypes(["less"]);
          });

          return it("supports the specified file types", async function () {
            await loadBuffer("scope-filter.coffee");
            assert.deepEqual(getEditorDecorations("background").length, 0);

            await loadBuffer("project/vendor/css/variables.less");
            assert.deepEqual(getEditorDecorations("background").length, 20);

            await loadBuffer("four-variables.styl");
            assert.deepEqual(getEditorDecorations("background").length, 0);
          });
        });
      });
    });

    return describe("when color-inline.ignoredScopes settings is defined", function () {
      beforeEach(async function () {
        registerViewProvider();
        await lumine.packages.activatePackage(LANGUAGE_COFFEE_SCRIPT_PATH);

        await lumine.workspace.open("scope-filter.coffee").then(function (o) {
          editor = o;
          editorElement = lumine.views.getView(editor);
          colorBuffer = project.colorBufferForEditor(editor);
          colorBufferElement = lumine.views.getView(colorBuffer);
          return colorBufferElement.attach();
        });

        await editor.languageMode.ready;
        await editor.languageMode.atTransactionEnd();
        await colorBuffer.initialize();
        await colorBuffer.variablesAvailable();
      });

      describe("with one filter", function () {
        beforeEach(async () => lumine.config.set("color-inline.ignoredScopes", ["\\.comment"]));

        return it("ignores the colors that matches the defined scopes", async () =>
          assert.deepEqual(getEditorDecorations("background").length, 1));
      });

      describe("with two filters", function () {
        beforeEach(async () =>
          lumine.config.set("color-inline.ignoredScopes", ["\\.string", "\\.comment"]),
        );

        return it("ignores the colors that matches the defined scopes", async () =>
          assert.deepEqual(getEditorDecorations("background").length, 0));
      });

      describe("with an invalid filter", function () {
        beforeEach(async () => lumine.config.set("color-inline.ignoredScopes", ["\\"]));

        return it("ignores the filter", async () =>
          assert.deepEqual(getEditorDecorations("background").length, 2));
      });

      return describe("when the project ignoredScopes is defined", function () {
        beforeEach(async function () {
          registerViewProvider();
          lumine.config.set("color-inline.ignoredScopes", ["\\.string"]);
          return project.setIgnoredScopes(["\\.comment"]);
        });

        return it("ignores the colors that matches the defined scopes", async () =>
          assert.deepEqual(getEditorDecorations("background").length, 0));
      });
    });
  });
});

describe("ColorBufferElement decoration styles", function () {
  let element;

  const cssFor = (color, type, backdrop) =>
    element.getHighlightDecorationCSS({ className: "swatch", color }, type, backdrop);

  beforeEach(() => (element = new ColorBufferElement()));

  describe("::getHighlightDecorationCSS", function () {
    it("uses a solid background for an opaque color", function () {
      const css = cssFor(new Color(255, 0, 0), "background", new Color("#ffffff"));

      assert.ok(css.includes("background-color: rgb(255,0,0)"));
      assert.ok(!css.includes("background-image:"));
      return assert.ok(!css.includes("repeating-conic-gradient"));
    });

    it("paints the color once, so its alpha reads as written", function () {
      const css = cssFor(new Color(255, 0, 0, 0.5), "background", new Color("#ffffff"));

      assert.ok(!css.includes("background-color:"));
      return assert.ok(css.includes("linear-gradient(to bottom, rgba(255,0,0,0.5) 0%"));
    });

    it("takes the text color from what the marker composites to", function () {
      const barelyThere = new Color(70, 72, 83, 0.06);

      assert.ok(cssFor(barelyThere, "background", new Color("#ffffff")).includes("color: black"));
      return assert.ok(
        cssFor(barelyThere, "background", new Color("#282c34")).includes("color: white"),
      );
    });

    it("reads the color on its own when the backdrop is unknown", () =>
      assert.ok(
        cssFor(new Color(255, 255, 255, 0.06), "background", null).includes("color: black"),
      ));

    it("uses a solid underline for an opaque color", function () {
      const css = cssFor(new Color(255, 0, 0), "underline", null);

      assert.ok(css.includes("background-color: rgb(255,0,0)"));
      return assert.ok(!css.includes("repeating-conic-gradient"));
    });

    return it("paints a transparent underline once as well", function () {
      const css = cssFor(new Color(255, 0, 0, 0.5), "underline", null);

      assert.ok(!css.includes("background-color:"));
      return assert.ok(css.includes("repeating-conic-gradient"));
    });
  });

  describe("shared highlight styles", () => {
    const makeMarker = (id, color) => ({ id, marker: {}, color });

    function mount(t, markers, type = "background") {
      const host = document.createElement("div");
      host.style.background = "white";
      globalThis.attachToDOM(host);
      host.isVisible = () => false;
      element.editorElement = host;
      element.editor = {
        isDestroyed: () => false,
        decorateMarker: (_marker, properties) => ({ properties, destroy: t.mock.fn() }),
      };
      element.colorBuffer = { getValidColorMarkers: () => markers.slice() };
      element.previousType = type;
      host.appendChild(element);
      t.after(() => element.destroy());
      return host;
    }

    function sample(host, id) {
      const node = host.ownerDocument.createElement("span");
      node.className = element.decorationByMarkerId[id].properties.class;
      host.appendChild(node);
      return node;
    }

    it("shares rules by exact color and retains independent markers until their last use", (t) => {
      const repeated = Array.from({ length: 256 }, (_, i) => makeMarker(i, new Color("#112233")));
      // These colors serialize to the same CSS bytes but straddle the contrast threshold.
      const markers = [
        ...repeated,
        makeMarker(256, new Color(13.6, 13.6, 13.6, 0.33)),
        makeMarker(257, new Color(14.4, 14.4, 14.4, 0.33)),
      ];
      const host = mount(t, markers);
      const style = element.querySelector("style");
      assert.equal(element.querySelectorAll("style").length, 1);
      assert.equal(style.sheet.cssRules.length, 3);
      assert.equal(Object.keys(element.decorationByMarkerId).length, 258);
      const first = sample(host, 0);
      assert.equal(getComputedStyle(first).backgroundColor, "rgb(17, 34, 51)");
      assert.equal(getComputedStyle(sample(host, 256)).color, "rgb(255, 255, 255)");
      assert.equal(getComputedStyle(sample(host, 257)).color, "rgb(0, 0, 0)");
      const text = style.firstChild;
      const retired = element.decorationByMarkerId[0];
      const retained = element.decorationByMarkerId[256];
      markers.splice(0, 256, makeMarker(0, new Color("#112233")));
      element.update();
      assert.equal(retired.destroy.mock.callCount(), 1);
      assert.ok(element.decorationByMarkerId[0] !== retired, "The replacement owns its id");
      assert.ok(element.decorationByMarkerId[256] === retained, "The other decoration survives");
      assert.ok(style.firstChild === text, "An unchanged palette should not republish the sheet");
      assert.equal(sample(host, 0).className, first.className);
      markers.shift();
      element.update();
      assert.equal(style.sheet.cssRules.length, 2);
      assert.equal(getComputedStyle(first).backgroundColor, "rgba(0, 0, 0, 0)");
      markers.length = 0;
      element.update();
      assert.equal(element.querySelectorAll("style").length, 0);
    });

    it("keeps sparse edits and recalculates contrast in a new document", (t) => {
      const markers = Array.from({ length: 12 }, (_, i) => makeMarker(i, new Color(i, 2, 3)));
      markers.push(makeMarker(12, new Color(32, 32, 32, 0.1)));
      const host = mount(t, markers);
      const alpha = sample(host, 12);
      assert.equal(getComputedStyle(alpha).color, "rgb(0, 0, 0)");
      const style = element.querySelector("style");
      const retained = style.sheet.cssRules[1];
      for (const id of [0, 2, 3]) markers[id] = makeMarker(id, new Color(55, 66, id));
      element.update();
      assert.ok(style.sheet.cssRules[0] === retained, "A sparse update keeps untouched rules");
      const nodes = markers.slice(0, 12).map(({ id }) => sample(host, id));
      const checkColors = (win) => {
        for (const [i, node] of nodes.entries()) {
          const expected = [0, 2, 3].includes(i) ? `rgb(55, 66, ${i})` : `rgb(${i}, 2, 3)`;
          assert.equal(win.getComputedStyle(node).backgroundColor, expected);
        }
      };
      checkColors(window);
      const frame = document.createElement("iframe");
      globalThis.attachToDOM(frame);
      host.style.background = "black";
      frame.contentDocument.body.appendChild(host);
      checkColors(frame.contentWindow);
      assert.equal(frame.contentWindow.getComputedStyle(alpha).color, "rgb(255, 255, 255)");
      assert.equal(style.sheet.cssRules.length, markers.length);
    });

    for (const type of ["underline", "outline"]) {
      it(`styles shared ${type} regions independently of the editor background`, (t) => {
        t.mock.method(element, "getEditorBackgroundColor", () => assert.fail("read backdrop"));
        const host = mount(
          t,
          [0, 1].map((id) => makeMarker(id, new Color(4, 5, 6))),
          type,
        );
        assert.equal(element.querySelector("style").sheet.cssRules.length, 1);
        for (const id of [0, 1]) {
          const region = document.createElement("div");
          region.className = "region";
          sample(host, id).appendChild(region);
          const property = type === "underline" ? "backgroundColor" : "borderTopColor";
          assert.equal(getComputedStyle(region)[property], "rgb(4, 5, 6)");
        }
      });
    }
  });

  describe("::getGutterDecorationItem", function () {
    const spanFor = (color) =>
      element.getGutterDecorationItem({ id: 42, color }).querySelector("span");

    it("uses a solid background for an opaque color", function () {
      const span = spanFor(new Color(255, 0, 0));

      assert.equal(span.style.backgroundColor, "rgb(255, 0, 0)");
      assert.equal(span.style.backgroundImage, "");
      return assert.equal(span.dataset.markerId, "42");
    });

    return it("keeps the transparency grid for a translucent color", function () {
      const span = spanFor(new Color(255, 0, 0, 0.5));

      assert.ok(span.style.backgroundImage.includes("rgba(255, 0, 0, 0.5)"));
      assert.ok(span.style.backgroundImage.includes("repeating-conic-gradient"));
      return assert.equal(span.style.backgroundSize, "auto, 10px 10px");
    });
  });

  describe("::updateDotDecorationsOffsets", function () {
    it("keeps unchanged decorations and retires a replaced marker before reusing its id", (t) => {
      const marker = (id) => ({ id, marker: {}, color: new Color("#abcdef") });
      let markers = [marker(1), marker(2)];
      const decorateMarker = t.mock.fn(() => ({ destroy: t.mock.fn() }));
      element.editor = { isDestroyed: () => false };
      element.editorElement = { isVisible: () => false };
      element.colorBuffer = { getValidColorMarkers: () => markers };
      element.gutter = { decorateMarker };
      element.decorationByMarkerId = {};
      element.updateGutterDecorations("dot");
      const first = element.decorationByMarkerId[1];
      const second = element.decorationByMarkerId[2];
      markers = [markers[1], marker(1)];
      element.updateGutterDecorations("dot");
      assert.equal(first.destroy.mock.callCount(), 1);
      assert.equal(second.destroy.mock.callCount(), 0);
      assert.equal(element.decorationByMarkerId[2], second);
      assert.notEqual(element.decorationByMarkerId[1], first);
      assert.equal(decorateMarker.mock.callCount(), 3);
    });

    it("queries only visible markers and keeps their display order within each row", function (testContext) {
      const items = [{ style: {} }, { style: {} }, { style: {} }];
      const markers = items.map((item, index) => ({
        id: index + 1,
        marker: {
          getStartScreenPosition: testContext.mock.fn(globalThis.mockResult.value({ row: 10 })),
        },
      }));
      const returnValue = { row: 10 };
      markers.push({
        id: 99,
        marker: {
          getStartScreenPosition: testContext.mock.fn(() => returnValue),
        },
      });
      const pixelPosition = testContext.mock.fn(globalThis.mockResult.value({ left: 100 }));
      element.editor = { isDestroyed: () => false };
      element.editorElement = {
        getScrollLeft: () => 5,
        pixelPositionForScreenPosition: pixelPosition,
      };
      const offscreen = {
        id: 100,
        marker: { getStartScreenPosition: () => assert.fail("measured an offscreen marker") },
      };
      element.displayedMarkers = [...markers, offscreen];
      element.gutterOrder = new Map(
        element.displayedMarkers.map((marker, index) => [marker.id, index]),
      );
      element.colorBuffer = {
        findColorMarkers({ startsInScreenRange }) {
          assert.deepEqual(startsInScreenRange, [
            [0, 0],
            [20, Infinity],
          ]);
          return markers.toReversed();
        },
      };
      element.decorationByMarkerId = Object.fromEntries(
        items.map((item, index) => [index + 1, { getProperties: () => ({ item }) }]),
      );
      lumine.config.set("color-inline.maxDecorationsInGutter", 100);

      assert.equal(element.updateDotDecorationsOffsets(0, 20), 3);
      assert.equal(
        markers.every((marker) => marker.marker.getStartScreenPosition.mock.callCount() === 1),
        true,
      );
      assert.equal(pixelPosition.mock.callCount(), 1);
      assert.deepEqual(
        items.map((item) => item.style.left),
        ["95px", "109px", "123px"],
      );
      element.editorElement.getScrollLeft = () => 15;
      assert.equal(element.updateDotDecorationsOffsets(0, 20), 3);
      assert.equal(pixelPosition.mock.callCount(), 1);
      assert.deepEqual(
        items.map((item) => item.style.left),
        ["85px", "99px", "113px"],
      );
    });
  });

  return describe("::getEditorBackgroundColor", function () {
    let host;

    beforeEach(function () {
      host = document.createElement("div");
      return globalThis.attachToDOM(host);
    });

    it("reads the color the editor paints", function () {
      host.innerHTML = "<div style='background-color: rgb(40, 44, 52)'></div>";
      element.editorElement = host.firstElementChild;

      return checkColor(element.getEditorBackgroundColor(), 40, 44, 52, 1);
    });

    it("composites what an editor painting no background of its own sits on", function () {
      host.style.backgroundColor = "rgb(255, 255, 255)";
      host.innerHTML = "<div style='background-color: rgba(0, 0, 0, 0.5)'></div>";
      element.editorElement = host.firstElementChild;

      return checkColor(element.getEditorBackgroundColor(), 128, 128, 128, 1);
    });

    it("reads modern computed color spaces through the browser's sRGB conversion", () => {
      host.innerHTML = "<div></div>";
      element.editorElement = host.firstElementChild;
      for (const value of ["color(srgb 0.1 0.2 0.3)", "lch(0% 0 0)", "color(display-p3 1 1 1)"]) {
        element.editorElement.style.backgroundColor = value;
        const backdrop = element.getEditorBackgroundColor();
        assert.notEqual(backdrop, null, value);
        assert.equal(backdrop.alpha, 1);
        if (value.startsWith("lch")) checkColor(backdrop, 0, 0, 0, 1);
        else if (value.includes("display-p3")) checkColor(backdrop, 255, 255, 255, 1);
        else checkColor(backdrop, 26, 51, 77, 1);
      }
    });

    it("composites a modern translucent layer over its parent", () => {
      host.style.backgroundColor = "white";
      host.innerHTML = "<div style='background-color: color(srgb 0 0 0 / 0.5)'></div>";
      element.editorElement = host.firstElementChild;
      const backdrop = element.getEditorBackgroundColor();
      assert.equal(backdrop.alpha, 1);
      for (const channel of backdrop.rgb) {
        assert.ok(channel >= 127);
        assert.ok(channel <= 128);
      }
    });

    return it("returns null when the background cannot be read", function () {
      element.editorElement = document.createElement("div");

      return assert.equal(element.getEditorBackgroundColor(), null);
    });
  });
});
