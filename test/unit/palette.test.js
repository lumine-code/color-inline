const { test } = require("node:test");
const assert = require("node:assert/strict");
const Color = require("../../lib/colors/color");
const Palette = require("../../lib/palette/palette");

function samplePalette() {
  const colors = [
    { name: "red", color: new Color("#ff0000"), path: "file.styl", line: 0 },
    { name: "green", color: new Color("#00ff00"), path: "file.styl", line: 1 },
    { name: "blue", color: new Color("#0000ff"), path: "file.styl", line: 2 },
    { name: "redCopy", color: new Color("#ff0000"), path: "file.styl", line: 3 },
    { name: "red", color: new Color("#ff0000"), path: "file2.styl", line: 0 },
  ];
  return new Palette(colors);
}

test("an unobserved palette can be destroyed twice", () => {
  const empty = new Palette();
  empty.destroy();
  empty.destroy();
  assert.equal(empty.destroyed, true);
});

test("a palette counts repeated colors", () => {
  assert.equal(samplePalette().getColorsCount(), 5);
});

test("palette names retain their order and duplicates", () => {
  assert.deepEqual(samplePalette().getColorsNames(), ["red", "green", "blue", "redCopy", "red"]);
});

for (const [sort, indices] of [
  ["sortedByName", [2, 1, 0, 4, 3]],
  ["sortedByColor", [0, 3, 4, 1, 2]],
]) {
  test(sort + " returns the ordered entries without mutating the palette", () => {
    const palette = samplePalette();
    const before = palette.variables.slice();
    assert.deepEqual(
      palette[sort](),
      indices.map((index) => before[index]),
    );
    assert.deepEqual(palette.variables, before);
  });
}
