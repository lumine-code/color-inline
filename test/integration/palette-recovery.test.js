const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
describe("Color Inline palette recovery", () => {
  let pack, palette, restored, view;

  beforeEach(() => {
    pack = lumine.packages.loadPackage("color-inline");
    pack.initializeForExternalUse("palette recovery spec");
    const Palette = require("../../lib/palette/palette");
    const Color = require("../../lib/colors/color");
    palette = new Palette([
      { id: 1, name: "red", path: "restored.css", line: 0, color: new Color(255, 0, 0, 0.5) },
      { id: 2, name: "blue", path: "restored.css", line: 1, color: new Color(0, 0, 255, 1) },
    ]);
    restored = lumine.deserializers.deserialize(JSON.parse(JSON.stringify(palette.serialize())));
  });

  afterEach(async () => {
    view?.destroy();
    view?.remove();
    view = null;
    palette.destroy();
    restored.destroy();
    await lumine.packages.deactivatePackage("color-inline");
  });

  it("retains color values and sorting across the JSON session boundary", () => {
    assert.equal(restored.variables[0].color.toCSS(), "rgba(255,0,0,0.5)");
    assert.deepEqual(
      restored.sortedByColor().map(({ name }) => name),
      ["red", "blue"],
    );
  });

  it("renders restored colors before the package activation batch", () => {
    lumine.config.set("color-inline.sortPaletteColors", "by color");
    view = lumine.views.getView(restored);
    globalThis.attachToDOM(view);
    assert.equal(view.querySelectorAll(".color-inline-color-item").length, 2);
    assert.ok(view.textContent.includes("red"));
    assert.ok(view.textContent.includes("blue"));
    assert.equal(pack.mainActivated, false);
  });
});
