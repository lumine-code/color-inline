const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
describe("Color Inline settings startup restoration", () => {
  // Processing fixtures use a real grammar; None deliberately disables this package.
  beforeEach(async () => {
    await lumine.packages.activatePackage("language-text");
  });

  let pack, view;

  beforeEach(async () => {
    if (lumine.packages.getLoadedPackage("color-inline"))
      await lumine.packages.unloadPackage("color-inline", { serialize: false });
    lumine.project.setPaths([]);
    pack = lumine.packages.loadPackage("color-inline");
    pack.initializeForExternalUse("startup restoration spec");
  });

  afterEach(async () => {
    view?.destroy();
    view = null;
    if (lumine.packages.getLoadedPackage("color-inline"))
      await lumine.packages.unloadPackage("color-inline", { serialize: false });
  });

  it("restores settings before activation and retains their project afterwards", async () => {
    view = pack.mainModule.deserializeColorProjectElement();
    const project = view.project;
    assert.notEqual(project, undefined);
    assert.ok(!project.isDestroyed());
    await lumine.packages.activatePackage("color-inline");
    assert.equal(pack.mainModule.getProject(), project);
    assert.equal(view.sourceNames.getModel().isDestroyed(), false);
  });

  it("releases settings mini editors when the owning package deactivates", async () => {
    await lumine.packages.activatePackage("color-inline");
    view = pack.mainModule.deserializeColorProjectElement();
    const editor = view.sourceNames.getModel();
    await pack.deactivate();
    assert.equal(view.destroyed, true);
    assert.equal(editor.isDestroyed(), true);
    assert.equal(view.subscriptions.disposed, true);
  });

  it("closes a restored settings pane when startup stops before activation", async () => {
    view = pack.mainModule.deserializeColorProjectElement();
    const editor = view.sourceNames.getModel();
    await lumine.workspace.open(view, { activatePane: false });
    const pane = lumine.workspace.paneForItem(view);
    await pack.deactivate();
    assert.ok(!pane.getItems().includes(view));
    assert.equal(view.destroyed, true);
    assert.equal(editor.isDestroyed(), true);
  });
});
