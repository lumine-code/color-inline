const { describe, beforeEach, it } = require("node:test");
const assert = require("node:assert/strict");
// The first thing to establish after a port this large: the package loads, its
// commands register, and a buffer actually gets colour markers.
const { Icon } = require("lumine");

describe("color-inline", () => {
  // Processing fixtures use a real grammar; None deliberately disables this package.
  beforeEach(async () => {
    await lumine.packages.activatePackage("language-text");
  });

  let workspaceElement, mainModule;

  beforeEach(async () => {
    workspaceElement = lumine.views.getView(lumine.workspace);
    globalThis.attachToDOM(workspaceElement);
    lumine.config.set("color-inline.delayBeforeScan", 0);

    const pack = await lumine.packages.activatePackage("color-inline");
    mainModule = pack.mainModule;
  });

  it("activates", () => {
    assert.equal(lumine.packages.isPackageActive("color-inline"), true);
  });

  it("registers its workspace commands", () => {
    const commands = lumine.commands
      .findCommands({ target: workspaceElement })
      .map((command) => command.name);

    assert.ok(commands.includes("color-inline:find-colors"));
    assert.ok(commands.includes("color-inline:show-palette"));
    assert.ok(commands.includes("color-inline:project-settings"));
    assert.ok(commands.includes("color-inline:reload"));
  });

  it("defines its custom elements", () => {
    // The view modules are required lazily, so requiring them here is what
    // proves each one registers rather than throwing on the v1 API.
    require("../../lib/buffers/color-buffer-element");
    require("../../lib/project/color-project-element");
    require("../../lib/project/color-results-element");
    require("../../lib/palette/palette-element");

    for (const name of [
      "color-inline-markers",
      "color-inline-color-project",
      "color-inline-color-results",
      "color-inline-palette",
    ]) {
      assert.notEqual(customElements.get(name), undefined);
    }
  });

  it("routes result file paths through the shared icon registry", () => {
    const ColorResultsElement = require("../../lib/project/color-results-element");
    const element = new ColorResultsElement();
    workspaceElement.appendChild(element);
    element.addFileResult({ filePath: "result.css", matches: [] });
    const icon = element.querySelector(".color-result-file-icon");
    assert.ok(icon.classList.contains("icon-file-text"));

    const iconProvider = lumine.icons.addProvider(
      {
        id: "color-inline-spec",
        handles: ["path"],
        usesContext: true,
        iconFor(target) {
          return target.context === "color-inline" ? Icon.classes(["icon-flame"]) : null;
        },
      },
      { priority: 100 },
    );
    assert.ok(icon.classList.contains("icon-flame"));
    iconProvider.dispose();
    element.remove();
  });

  it("builds a project and exposes it through the service", () => {
    const api = mainModule.provideColorInlineProject();
    assert.ok(api.getProject());
  });

  it("announces the autocomplete provider with an API-5 scope selector", () => {
    const provider = mainModule.provideAutocomplete();
    // The bundled autocomplete rejects `selector` outright.
    assert.ok(provider.scopeSelector);
    assert.equal(provider.selector, undefined);
  });

  describe("scanning a buffer", () => {
    it("finds the colors in an editor and marks them", async () => {
      const editor = await lumine.workspace.open("smoke.css");
      editor.setText("a { color: #ff0000; background: rgb(0, 255, 0); }");

      const colorBuffer = mainModule.project.colorBufferForEditor(editor);
      assert.ok(colorBuffer);

      const markers = await colorBuffer.scanBufferForColors();
      assert.equal(markers.length, 2);
      assert.equal(markers[0].color.toCSS(), "rgb(255,0,0)");
      assert.equal(markers[1].color.toCSS(), "rgb(0,255,0)");
    });

    it("finds variable definitions in a buffer", async () => {
      const editor = await lumine.workspace.open("smoke-variables.less");
      editor.setText("@primary: #ff0000;\n@secondary: @primary;\n");

      const colorBuffer = mainModule.project.colorBufferForEditor(editor);
      const variables = await colorBuffer.scanBufferForVariables();

      assert.equal(variables.length, 2);
      assert.equal(variables[0].name, "@primary");
      assert.equal(variables[1].name, "@secondary");
    });
  });
});
