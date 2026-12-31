const { describe, beforeEach, it, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const manifest = require("../../package.json");

describe("color-inline bootstrap", () => {
  // Processing fixtures use a real grammar; None deliberately disables this package.
  beforeEach(async () => {
    await lumine.packages.activatePackage("language-text");
  });

  it("keeps lifecycle registrations in JavaScript", () => {
    assert.equal(manifest.requiresRestartOnUpdate, true);
    for (const descriptor of Object.values(manifest.providedServices || {})) {
      assert.equal(descriptor.activation, undefined);
    }
  });

  it("activates the first editor generation once and rebinds views after reload", async (t) => {
    const notifications = t.mock.fn();
    lumine.notifications.onDidAddNotification(notifications);

    const first = await lumine.packages.startPackage("color-inline");
    await lumine.workspace.open("color-inline-activation.css");
    await Promise.resolve();
    assert.equal(lumine.packages.getPackageLifecycleState("color-inline"), "active");
    assert.ok(!first.mainModule.getProject().isDestroyed());
    const firstElement = lumine.views.getView(first.mainModule.getProject().getPalette());
    assert.ok(firstElement.project === first.mainModule.getProject(), "first palette owner");

    await lumine.packages.unloadPackage("color-inline", { serialize: false });
    const second = await lumine.packages.activatePackage("color-inline");
    const secondElement = lumine.views.getView(second.mainModule.getProject().getPalette());

    assert.ok(second !== first, "package must reload");
    assert.ok(secondElement.project === second.mainModule.getProject(), "reloaded palette owner");
    assert.equal(notifications.mock.callCount(), 0);
  });

  describe("deferred project restoration", () => {
    let previousState, projectState, ColorProject, workspaceState;

    beforeEach(async (t) => {
      for (const editor of lumine.workspace.getTextEditors()) editor.destroy();
      workspaceState = lumine.packages.storage.forPackage("color-inline").workspaceState;
      previousState = workspaceState.get("projectSettings", null);
      if (lumine.packages.isPackageLoaded("color-inline")) {
        await lumine.packages.unloadPackage("color-inline", { serialize: false });
      }
      projectState = { ignoredNames: ["temporary/*"] };
      await workspaceState.update("projectSettings", projectState);

      // Unload discards module identities. Spy on the constructors belonging to
      // the generation that is about to activate.
      lumine.packages.loadPackage("color-inline").requireMainModule();
      ColorProject = require("../../lib/project/color-project");
      t.mock.method(ColorProject, "deserialize");
      t.mock.method(
        ColorProject.prototype,
        "loadPathsAndVariables",
        globalThis.mockResult.value(Promise.resolve()),
      );
    });

    afterEach(async () => {
      for (const editor of lumine.workspace.getTextEditors()) editor.destroy();
      if (lumine.packages.isPackageLoaded("color-inline")) {
        await lumine.packages.unloadPackage("color-inline", { serialize: false });
      }
      if (previousState == null) await workspaceState.update("projectSettings", undefined);
      else await workspaceState.update("projectSettings", previousState);
    });

    it("loads project preferences without constructing or scanning an unopened project", async () => {
      const pack = await lumine.packages.startPackage("color-inline");
      await Promise.resolve();

      const serialized = workspaceState.get("projectSettings");
      assert.deepEqual(serialized.ignoredNames, ["temporary/*"]);
      assert.equal(serialized.paths, undefined);
      assert.equal(serialized.variables, undefined);
      assert.equal(serialized.buffers, undefined);

      assert.equal(pack.mainModule.project, null);
      assert.equal(ColorProject.deserialize.mock.callCount(), 0);
      assert.equal(ColorProject.prototype.loadPathsAndVariables.mock.callCount(), 0);
    });

    it("starts the project when a document opens and keeps its index out of preferences", async () => {
      const pack = await lumine.packages.startPackage("color-inline");
      const editor = await lumine.workspace.open("color-inline-deferred.css");
      const project = pack.mainModule.project;
      await project.initialize();

      assert.equal(ColorProject.deserialize.mock.callCount(), 0);
      assert.equal(project.hasColorBufferForEditor(editor), true);
      const serialized = workspaceState.get("projectSettings");
      assert.deepEqual(serialized.ignoredNames, ["temporary/*"]);
      assert.equal(serialized.paths, undefined);
      assert.equal(serialized.variables, undefined);
      assert.equal(serialized.buffers, undefined);
    });

    it("also starts for an untitled document", async () => {
      const pack = await lumine.packages.startPackage("color-inline");
      const editor = await lumine.workspace.open();

      assert.equal(editor.getPath(), undefined);
      assert.equal(ColorProject.deserialize.mock.callCount(), 0);
      assert.equal(pack.mainModule.project.hasColorBufferForEditor(editor), true);
    });

    it("starts on an explicit service operation even without an editor", async () => {
      const pack = await lumine.packages.startPackage("color-inline");
      const service = pack.mainModule.provideColorInlineProject();
      assert.equal(pack.mainModule.project, null);

      const project = service.getProject();
      await project.initialize();

      assert.equal(project, pack.mainModule.project);
      assert.equal(ColorProject.deserialize.mock.callCount(), 0);
      assert.equal(ColorProject.prototype.loadPathsAndVariables.mock.callCount(), 1);
    });
  });
});
