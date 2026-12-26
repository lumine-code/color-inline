const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const { isDeepStrictEqual } = require("node:util");
describe("Color Inline native palette and project settings", () => {
  // Processing fixtures use a real grammar; None deliberately disables this package.
  beforeEach(async () => {
    await lumine.packages.activatePackage("language-text");
  });

  let main, project, views, restored;
  beforeEach(async () => {
    lumine.project.setPaths([]);
    main = (await lumine.packages.activatePackage("color-inline")).mainModule;
    project = main.getProject();
    await project.initialize();
    views = [];
    restored = [];
  });
  afterEach(async () => {
    for (const view of views) {
      view.destroy?.();
      view.subscriptions?.dispose();
      view.remove();
    }
    for (const item of restored) item.destroy();
    await lumine.packages.deactivatePackage("color-inline");
  });
  function paletteView() {
    const Palette = require("../../lib/palette");
    const Color = require("../../lib/color");
    const View = require("../../lib/palette-element");
    const variable = {
      id: 123,
      name: "owned-color",
      color: new Color(17, 34, 51, 1),
      path: require("node:path").join(lumine.getConfigDirPath(), "owned-palette.css"),
      line: 0,
    };
    const view = new View();
    view.setModel(new Palette([variable]));
    views.push(view);
    globalThis.attachToDOM(view);
    return { view, variable };
  }

  it("uses the owning occurrence when its nested path text is clicked", (t) => {
    const { view, variable } = paletteView();
    t.mock.method(project, "getVariableById", (id) => (id === variable.id ? variable : undefined));
    const show = t.mock.method(project, "showVariableInFile", async () => {});
    view.querySelector("[data-variable-id] .path").click();
    assert.ok(show.mock.calls.some((call) => isDeepStrictEqual(call.arguments, [variable])));
  });

  it("reflects a saved by-color sort in the native select", () => {
    lumine.config.set("color-inline.sortPaletteColors", "by color");
    const { view } = paletteView();
    assert.equal(view.sort.value, "by color");
  });

  it("retains live palette controls after a normal DOM move", () => {
    const { view } = paletteView();
    view.remove();
    globalThis.attachToDOM(view);
    view.sort.value = "by name";
    view.sort.dispatchEvent(new Event("change", { bubbles: true }));
    assert.equal(lumine.config.get("color-inline.sortPaletteColors"), "by name");
    assert.equal(view.sortPaletteColors, "by name");
  });

  it("preserves supported filetypes and Sass override through actual settings and project serialization", () => {
    lumine.config.set("color-inline.sassShadeAndTintImplementation", "compass");
    const view = lumine.views.getView(project);
    views.push(view);
    globalThis.attachToDOM(view);
    view.supportedFiletypes.getModel().setText("css, scss");
    view.supportedFiletypes.getModel().getBuffer().emitter.emit("did-stop-changing");
    view.ignoreGlobalSupportedFiletypes.checked = true;
    view.ignoreGlobalSupportedFiletypes.dispatchEvent(new Event("change", { bubbles: true }));
    view.sassShadeAndTintImplementation.value = "bourbon";
    view.sassShadeAndTintImplementation.dispatchEvent(new Event("change", { bubbles: true }));
    assert.equal(project.scopeFromFileName("owned.scss"), "scss:bourbon");
    const ColorProject = require("../../lib/color-project");
    const replacement = ColorProject.deserialize(project.serialize());
    restored.push(replacement);
    assert.deepEqual(replacement.supportedFiletypes, ["css", "scss"]);
    assert.equal(replacement.ignoreGlobalSupportedFiletypes, true);
    assert.equal(replacement.scopeFromFileName("owned.scss"), "scss:bourbon");
  });

  it("destroys owned settings mini editors when Core closes the settings pane item", async () => {
    const view = lumine.views.getView(project);
    views.push(view);
    const editor = view.sourceNames.getModel();
    await lumine.workspace.open(view);
    const pane = lumine.workspace.paneForItem(view);
    await pane.destroyItem(view);
    assert.ok(!pane.getItems().includes(view));
    assert.equal(editor.isDestroyed(), true);
    assert.equal(view.subscriptions.disposed, true);
    assert.ok(!project.isDestroyed());
    const replacement = await lumine.workspace.open("color-inline://settings");
    views.push(replacement);
    assert.notEqual(replacement, view);
    assert.equal(replacement.sourceNames.getModel().isDestroyed(), false);
  });
});
