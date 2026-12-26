const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
describe("Color Inline command availability", () => {
  // Processing fixtures use a real grammar; None deliberately disables this package.
  beforeEach(async () => {
    await lumine.packages.activatePackage("language-text");
  });

  let editor;
  beforeEach(async () => {
    globalThis.attachToDOM(lumine.workspace.getElement());
    await lumine.packages.activatePackage("color-inline");
    editor = await lumine.workspace.open();
  });
  afterEach(async () => {
    editor.destroy();
    await lumine.packages.deactivatePackage("color-inline");
  });
  it("keeps copying available readonly while declining every conversion", () => {
    editor.setReadOnly(true);
    for (const format of ["hex", "rgb", "rgba", "hsl", "hsla"]) {
      assert.equal(
        lumine.commands.canDispatch(editor.element, `color-inline:convert-to-${format}`),
        false,
      );
      assert.equal(
        lumine.commands.canDispatch(editor.element, `color-inline:copy-as-${format}`),
        true,
      );
    }
  });
});
