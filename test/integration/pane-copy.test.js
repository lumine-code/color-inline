const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
describe("Color Inline singleton pane items", () => {
  // Processing fixtures use a real grammar; None deliberately disables this package.
  beforeEach(async () => {
    await lumine.packages.activatePackage("language-text");
  });

  let project, models;
  beforeEach(async () => {
    globalThis.attachToDOM(lumine.workspace.getElement());
    const main = (await lumine.packages.activatePackage("color-inline")).mainModule;
    project = main.getProject();
    await project.initialize();
    models = [];
  });
  afterEach(() => {
    for (const model of models) model.destroy();
  });

  it("keeps different result sets in separate cards while silently skipping copies", async (t) => {
    const Search = require("../../lib/project/color-search");
    const first = new Search({ project, sourceNames: [] });
    const second = new Search({ project, sourceNames: [] });
    models.push(first, second);
    await lumine.workspace.open(first);
    await lumine.workspace.open(second);
    assert.notEqual(first.getSingletonKey(), second.getSingletonKey());
    assert.ok(lumine.workspace.getPaneItems().includes(first));
    assert.ok(lumine.workspace.getPaneItems().includes(second));
    const panes = lumine.workspace.getPanes();
    const warnings = t.mock.method(lumine.notifications, "addWarning", () => {});
    const errors = t.mock.method(lumine.notifications, "addError", () => {});
    assert.equal(await lumine.workspace.copyPaneItem(first, { splitDirection: "right" }), null);
    assert.deepEqual(lumine.workspace.getPanes(), panes);
    assert.equal(warnings.mock.callCount(), 0);
    assert.equal(errors.mock.callCount(), 0);
    const restored = Search.deserialize(first.serialize());
    models.push(restored);
    assert.equal(restored.getSingletonKey(), first.getSingletonKey());
  });

  it("reuses the workspace palette and moves its exact view", async () => {
    const Palette = require("../../lib/palette/palette");
    const first = new Palette();
    const duplicate = new Palette();
    models.push(first, duplicate);
    await lumine.workspace.open(first);
    const root = lumine.views.getView(first);
    const panes = lumine.workspace.getPanes();
    assert.equal(await lumine.workspace.open(duplicate, { split: "right" }), first);
    assert.deepEqual(lumine.workspace.getPanes(), panes);
    assert.equal(await lumine.workspace.copyPaneItem(first, { splitDirection: "down" }), null);
    const moved = await lumine.workspace.movePaneItem(first, { splitDirection: "left" });
    assert.equal(moved.item, first);
    assert.equal(lumine.views.getView(first), root);
  });

  it("binds a restored search to the already active project and finishes its first scan", async (t) => {
    const main = lumine.packages.getActivePackage("color-inline").mainModule;
    const Search = require("../../lib/project/color-search");
    const first = new Search({ project, sourceNames: [] });
    const restored = main.deserializeColorSearch(first.serialize());
    models.push(first, restored);
    assert.ok(restored.project === project);
    t.mock.method(require("../../lib/scanning/paths-loader"), "loadPaths", async () => ({
      dirtied: [],
    }));
    const complete = t.mock.fn();
    restored.onDidCompleteSearch(complete);
    await lumine.workspace.open(restored);
    await globalThis.flushMicrotasks();
    assert.equal(complete.mock.callCount(), 1);
    const root = lumine.views.getView(restored);
    assert.ok(root.querySelector(".no-results-overlay"));
    assert.equal(root.querySelector(".search-color-inline-results").ariaBusy, "false");
  });

  it("uses the existing text editor in another split for a precise match", async () => {
    const workspace = lumine.workspace;
    const filePath = require("node:path").resolve(
      __dirname,
      "../../spec/fixtures/project-no-sources/main.css",
    );
    const editor = await workspace.open(filePath, { opener: "text-editor" });
    const Search = require("../../lib/project/color-search");
    const Color = require("../../lib/colors/color");
    const model = new Search({ project, sourceNames: [] });
    models.push(model);
    model.snapshot = [
      {
        filePath,
        matches: [
          {
            matchText: "black",
            lineText: editor.lineTextForBufferRow(1),
            lineTextOffset: 0,
            color: new Color(0, 0, 0, 1),
            range: [
              [1, 9],
              [1, 14],
            ],
          },
        ],
      },
    ];
    await workspace.open(model, { split: "right" });
    const pane = workspace.paneForItem(model);
    assert.notEqual(pane, workspace.paneForItem(editor));
    const root = lumine.views.getView(model);
    const view = root.querySelector("color-inline-color-results");
    await view.openMatch(view.querySelector(".search-result"));
    assert.equal(workspace.getActiveTextEditor(), editor);
    assert.equal(editor.getSelectedText(), "black");
    assert.equal(pane.getActiveItem(), model);
    assert.deepEqual(
      workspace.getTextEditors().filter((item) => item.getPath() === filePath),
      [editor],
    );
  });

  it("keeps the result list, collapsed paths and reading position across hidden and split panes", async (t) => {
    const workspace = lumine.workspace;
    const host = workspace.getElement();
    host.style.cssText = "position:fixed;inset:0;width:900px;height:520px";
    const Search = require("../../lib/project/color-search");
    const Color = require("../../lib/colors/color");
    const model = new Search({ project, sourceNames: [] });
    models.push(model);
    const color = new Color(255, 0, 0, 1);
    const files = Array.from({ length: 18 }, (_, index) => ({
      filePath: "file-" + index + ".css",
      matches: Array.from({ length: 42 }, (_, row) => ({
        matchText: "#ff0000",
        lineText: "color: #ff0000;",
        lineTextOffset: 0,
        color,
        range: [
          [row, 7],
          [row, 14],
        ],
      })),
    }));
    t.mock.method(model, "search", () => {
      model.emitter.emit("did-start-search");
      model.fileResults = files;
      for (const file of files) model.emitter.emit("did-find-matches", file);
      model.results = files.flatMap((file) => file.matches);
      model.emitter.emit("did-complete-search", model.results);
    });
    const editor = await workspace.open();
    await workspace.open(model);
    const root = lumine.views.getView(model);
    const pane = workspace.paneForItem(model);
    const port = root.querySelector(".search-color-inline-results");
    const group = port.querySelector(".list-nested-item");
    assert.equal(port.querySelectorAll(".search-result").length, 756);
    port.parentElement.style.backgroundColor = "rgb(23, 45, 67)";
    assert.equal(getComputedStyle(port).backgroundColor, "rgb(23, 45, 67)");
    group.querySelector(".path-details").click();
    assert.ok(group.classList.contains("collapsed"));
    root.focus();
    assert.ok(document.activeElement === port);
    assert.equal(root.localName, "div");
    assert.equal(root.hasAttribute("data-retain-pane-layout"), true);
    assert.equal(root.matches("[tabindex],[contenteditable],[role]"), false);
    const selection = document.getSelection();
    t.after(() => selection.removeAllRanges());
    const text = group.nextElementSibling.querySelector(".color-match").firstChild;
    selection.setBaseAndExtent(text, 7, text, 1);
    const open = t.mock.method(
      root.querySelector("color-inline-color-results"),
      "openMatch",
      async () => {},
    );
    text.parentElement.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
    assert.equal(open.mock.callCount(), 0);
    text.parentElement.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));
    text.parentElement.dispatchEvent(new Event("selectstart", { bubbles: true }));
    text.parentElement.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
    assert.equal(open.mock.callCount(), 0);
    text.parentElement.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));
    text.parentElement.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
    assert.equal(open.mock.callCount(), 1);
    port.scrollTop = 850;
    const top = port.scrollTop;
    assert.ok(top > 0);
    pane.activateItem(editor);
    await new Promise(requestAnimationFrame);
    assert.ok(root.hasAttribute("data-pane-layout-inactive"));
    assert.equal(getComputedStyle(root).contentVisibility, "hidden");
    assert.equal(port.checkVisibility(), false);
    root.focus();
    assert.ok(!root.contains(document.activeElement));
    assert.ok(!document.elementsFromPoint(200, 150).some((n) => root.contains(n)));
    host.style.width = "640px";
    pane.activateItem(model);
    await new Promise(requestAnimationFrame);
    assert.ok(document.activeElement === port);
    assert.equal(port.scrollTop, top);
    assert.equal(selection.anchorNode, text);
    assert.equal(selection.anchorOffset, 7);
    assert.equal(selection.focusOffset, 1);
    assert.equal(selection.toString(), "ff0000");
    assert.equal(port.querySelector(".list-nested-item"), group);
    assert.ok(group.classList.contains("collapsed"));
    await workspace.movePaneItem(model, { splitDirection: "right" });
    assert.equal(lumine.views.getView(model), root);
    assert.equal(port.scrollTop, top);
    assert.equal(port.querySelectorAll(".search-result").length, 756);
    assert.ok(group.classList.contains("collapsed"));
    lumine.commands.dispatch(port, "core:move-to-bottom");
    assert.ok(port.scrollTop > top);
    lumine.commands.dispatch(port, "core:move-to-top");
    assert.equal(port.scrollTop, 0);
  });
});
