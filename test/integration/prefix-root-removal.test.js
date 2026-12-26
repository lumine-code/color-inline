const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

describe("Color Inline native project root boundaries", () => {
  let root, previousPaths, project;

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
    root = fs.mkdtempSync(path.join(os.tmpdir(), "color-inline-boundaries-"));
    for (const directory of ["theme", "theme-old"]) fs.mkdirSync(path.join(root, directory));
    previousPaths = lumine.project.getPaths();
    lumine.project.setPaths([path.join(root, "theme"), path.join(root, "theme-old")]);
    lumine.config.set("color-inline.sourceNames", ["**/*.css"]);
    lumine.config.set("color-inline.ignoredNames", []);
    lumine.config.set("core.ignoredNames", []);
    lumine.config.set("color-inline.ignoreVcsIgnoredPaths", false);
  });

  afterEach(async () => {
    if (lumine.packages.isPackageActive("color-inline"))
      await lumine.packages.deactivatePackage("color-inline");
    if (lumine.packages.isPackageLoaded("color-inline"))
      await lumine.packages.unloadPackage("color-inline");
    lumine.project.setPaths(previousPaths);
    await lumine.fileWatchClient.settlePendingTeardown();
    const temporary = fs.realpathSync(os.tmpdir());
    const target = fs.realpathSync(root);
    const relative = path.relative(temporary, target);
    if (
      !relative ||
      path.isAbsolute(relative) ||
      relative === ".." ||
      relative.startsWith(`..${path.sep}`)
    )
      throw new Error("Fixture cleanup escaped the private temporary directory.");
    for (const directory of ["theme", "theme-old"]) {
      const owned = path.join(target, directory);
      for (const entry of fs.readdirSync(owned)) fs.unlinkSync(path.join(owned, entry));
      fs.rmdirSync(owned);
    }
    fs.rmdirSync(target);
    project = root = null;
  });

  async function initialize() {
    project = (await lumine.packages.activatePackage("color-inline")).mainModule.getProject();
    await project.initialize();
  }

  it("removes a sibling root whose name begins with the retained root name", async (t) => {
    const retained = path.join(root, "theme", "vars.css");
    const removed = path.join(root, "theme-old", "vars.css");
    fs.writeFileSync(retained, ":root { --retained: #123; }");
    fs.writeFileSync(removed, ":root { --removed: #456; }");
    await initialize();
    assert.deepEqual(project.getPaths().slice().sort(), [retained, removed].sort());
    assert.equal(
      project.getVariables().some((variable) => variable.path === removed),
      true,
    );
    const update = t.mock.method(project, "updatePaths");
    lumine.project.setPaths([path.join(root, "theme")]);
    assert.ok(update.mock.callCount() > 0);
    await update.mock.calls.at(-1).result;
    assert.deepEqual(project.getPaths(), [retained]);
    assert.equal(
      project.getVariables().some((variable) => variable.path === removed),
      false,
    );
    assert.equal(
      project.getVariables().some((variable) => variable.path === retained),
      true,
    );
  });
});
