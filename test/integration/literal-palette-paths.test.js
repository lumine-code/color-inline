const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

describe("Color Inline literal palette paths", () => {
  let root, previousPaths, main, project, palette;

  beforeEach(async (t) => {
    for (const method of ["openExternal", "openPath", "showItemInFolder", "openApplication"])
      t.mock.method(
        lumine.shell,
        method,
        ((value) => () => {
          return value;
        })(Promise.resolve()),
      );
    t.mock.method(
      lumine.application,
      "openWindow",
      ((value) => () => {
        return value;
      })(Promise.resolve()),
    );
    root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "palette-paths-")));
    fs.writeFileSync(path.join(root, "colors&copy;.css"), "--entity: #f00;\n");
    fs.writeFileSync(path.join(root, "ordinary.css"), "--ordinary: #00f;\n");
    previousPaths = lumine.project.getPaths();
    lumine.project.setPaths([root]);
    lumine.config.set("color-inline.sourceNames", ["**/*.css"]);
    lumine.config.set("color-inline.ignoredNames", []);
    lumine.config.set("core.ignoredNames", []);
    lumine.config.set("color-inline.groupPaletteColors", "none");
    lumine.config.set("color-inline.mergeColorDuplicates", false);
    globalThis.attachToDOM(lumine.workspace.getElement());
    main = (await lumine.packages.activatePackage("color-inline")).mainModule;
    project = main.getProject();
    await project.initialize();
    assert.deepEqual(
      project
        .getColorVariables()
        .map(({ name }) => name)
        .sort(),
      ["var(--entity)", "var(--ordinary)"],
    );
    const model = await main.showPalette();
    palette = lumine.views.getView(model);
    assert.equal(palette.getModel().getColorsCount(), 2);
  });

  afterEach(async () => {
    for (const editor of lumine.workspace.getTextEditors()) {
      if (editor.getPath()?.startsWith(root + path.sep)) editor.destroy();
    }
    for (const item of lumine.workspace.getPaneItems()) {
      if (item.getURI?.() === "color-inline://palette")
        await lumine.workspace.paneForItem(item).destroyItem(item);
    }
    if (lumine.packages.isPackageActive("color-inline"))
      await lumine.packages.deactivatePackage("color-inline");
    if (lumine.packages.isPackageLoaded("color-inline"))
      await lumine.packages.unloadPackage("color-inline");
    lumine.project.setPaths(previousPaths);
    await lumine.fileWatchClient.settlePendingTeardown();
    if (root) {
      const temporary = fs.realpathSync.native(os.tmpdir());
      const target = fs.realpathSync.native(root);
      const relative = path.relative(temporary, target);
      if (
        !relative ||
        path.isAbsolute(relative) ||
        relative === ".." ||
        relative.startsWith(`..${path.sep}`)
      )
        throw new Error("Palette fixture cleanup escaped its private temporary directory.");
      fs.unlinkSync(path.join(target, "colors&copy;.css"));
      fs.unlinkSync(path.join(target, "ordinary.css"));
      fs.rmdirSync(target);
    }
    main = project = palette = root = null;
  });

  const row = (name) =>
    [...palette.querySelectorAll(".color-inline-color-item")].find(
      (element) => element.querySelector(".name")?.textContent === name,
    );

  it("renders an HTML-looking filename exactly as a literal path", () => {
    const occurrence = row("var(--entity)");
    assert.notEqual(occurrence, undefined);
    assert.equal(occurrence.querySelector(".path").textContent, "colors&copy;.css");
  });

  it("keeps ordinary paths and native variable navigation", async () => {
    const occurrence = row("var(--ordinary)");
    assert.equal(occurrence.querySelector(".path").textContent, "ordinary.css");
    const variable = project.getColorVariables().find(({ name }) => name === "var(--ordinary)");
    await project.showVariableInFile(variable);
    const active = lumine.workspace.getActiveTextEditor();
    assert.equal(active.getPath(), path.join(root, "ordinary.css"));
    assert.equal(active.getText(), "--ordinary: #00f;\n");
    active.destroy();
  });
});
