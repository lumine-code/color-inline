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
});
