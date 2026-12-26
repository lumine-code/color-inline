const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

describe("extension-derived color scopes in real project editors", () => {
  // Processing fixtures use a real grammar; None deliberately disables this package.
  beforeEach(async () => {
    await lumine.packages.activatePackage("language-text");
  });

  let root, previousPaths, main, project, paths;
  const content = "body { color: #11223344; background: rgb(1, 2, 3); }\n";
  beforeEach(async () => {
    globalThis.attachToDOM(lumine.workspace.getElement());
    root = fs.mkdtempSync(path.join(os.tmpdir(), "color-inline-extension-"));
    paths = [];
    previousPaths = lumine.project.getPaths();
    for (const name of ["lower.css", "upper.CSS", "renamed.CsS"]) {
      const file = path.join(root, name);
      paths.push(file);
      fs.writeFileSync(file, content);
    }
    lumine.project.setPaths([root]);
    lumine.config.set("color-inline.sourceNames", ["**/*.css", "**/*.CSS", "**/*.CsS"]);
    lumine.config.set("color-inline.ignoredNames", []);
    lumine.config.set("color-inline.ignoredScopes", []);
    lumine.config.set("color-inline.ignoredBufferNames", []);
    lumine.config.set("color-inline.delayBeforeScan", 0);
    lumine.config.set("color-inline.markerType", "background");
    ({ mainModule: main } = await lumine.packages.activatePackage(path.join(__dirname, "../..")));
    project = main.getProject();
    await project.initialize();
  });
  afterEach(async () => {
    await lumine.packages.deactivatePackage("color-inline");
    for (const editor of lumine.workspace.getTextEditors()) editor.destroy();
    lumine.project.setPaths(previousPaths);
    // These are only the three known fixture files; no recursive deletion.
    for (const file of paths) fs.unlinkSync(file);
    fs.rmdirSync(root);
  });

  async function open(index) {
    const editor = await lumine.workspace.open(paths[index]);
    const buffer = project.colorBufferForEditor(editor);
    await buffer.initialize();
    const view = lumine.views.getView(buffer);
    view.update();
    return { editor, buffer, view };
  }
  const alphaMarker = (buffer) =>
    buffer.getColorMarkers().find((marker) => marker.text === "#11223344");
  function expectCssColor({ editor, buffer, view }) {
    const marker = alphaMarker(buffer);
    assert.notEqual(marker, undefined);
    assert.deepEqual(marker.color.rgba, [17, 34, 51, 68 / 255]);
    const decoration = view.decorationByMarkerId[marker.id];
    assert.ok(decoration.getProperties().class.includes("color-inline-background"));
    assert.equal(editor.getTextInBufferRange(decoration.getMarker().getBufferRange()), "#11223344");
    assert.match(view.styleByMarkerId[marker.id].textContent, /rgba\(17,\s*34,\s*51,/);
    assert.deepEqual(
      buffer.getColorMarkers().find((marker) => marker.text === "rgb(1, 2, 3)").color.rgba,
      [1, 2, 3, 1],
    );
  }

  it("keeps CSS alpha byte order in both lower and uppercase project files and their decorations", async () => {
    expectCssColor(await open(0));
    expectCssColor(await open(1));
  });

  it("keeps the same color after a live editor path changes to mixed-case CSS", async () => {
    const entry = await open(0);
    expectCssColor(entry);
    entry.editor.getBuffer().setPath(paths[2]);
    await entry.buffer.update();
    entry.view.update();
    expectCssColor(entry);
    assert.equal(entry.editor.getText(), content);
  });

  it("preserves intentional registry scope names and defaults-file semantics", () => {
    const registry = project.getColorExpressionsRegistry();
    const name = "case-sensitive-scope-control";
    registry.createExpression(name, "CUSTOM", 9, ["MyScope"], function () {});
    try {
      assert.ok(
        registry
          .getExpressionsForScope("MyScope")
          .map((entry) => entry.name)
          .includes(name),
      );
      assert.ok(
        !registry
          .getExpressionsForScope("myscope")
          .map((entry) => entry.name)
          .includes(name),
      );
      const customScope = project.scopeFromFileName(path.join(root, "custom.MyScope"));
      assert.equal(customScope, "MyScope");
      assert.ok(
        registry
          .getExpressionsForScope(customScope)
          .map((entry) => entry.name)
          .includes(name),
      );
      assert.equal(project.scopeFromFileName(path.join(root, ".color-inline")), "color-inline");
      assert.equal(
        project.variables.getContext().scopeFromFileName(path.join(root, ".color-inline")),
        "*",
      );
    } finally {
      registry.removeExpression(name);
    }
  });

  it("releases the editor markers and native decorations on package deactivation", async () => {
    const entry = await open(1);
    const markers = entry.buffer.getColorMarkers().slice();
    await lumine.packages.deactivatePackage("color-inline");
    assert.equal(
      markers.every((marker) => marker.destroyed),
      true,
    );
    assert.equal(entry.view.colorBuffer, null);
    assert.deepEqual(
      entry.editor
        .getDecorations()
        .filter((decoration) =>
          decoration.getProperties().class?.startsWith("color-inline-background"),
        ),
      [],
    );
  });
});
