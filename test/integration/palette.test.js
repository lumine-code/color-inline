const { describe, beforeEach, it } = require("node:test");
const assert = require("node:assert/strict");

const Color = require("../../lib/color");
const Palette = require("../../lib/palette");

describe("Palette", function () {
  let palette, colors;

  const createVar = (name, color, path, line) => ({
    name,
    color,
    path,
    line,
  });

  beforeEach(function () {
    colors = [
      createVar("red", new Color("#ff0000"), "file.styl", 0),
      createVar("green", new Color("#00ff00"), "file.styl", 1),
      createVar("blue", new Color("#0000ff"), "file.styl", 2),
      createVar("redCopy", new Color("#ff0000"), "file.styl", 3),
      createVar("red", new Color("#ff0000"), "file2.styl", 0),
    ];
    return (palette = new Palette(colors));
  });

  describe("::getColorsCount", () =>
    it("returns the number of colors in the palette", () =>
      assert.deepEqual(palette.getColorsCount(), 5)));

  describe("::getColorsNames", () =>
    it("returns the names of the colors in the palette", () =>
      assert.deepEqual(palette.getColorsNames(), ["red", "green", "blue", "redCopy", "red"])));

  describe("::sortedByName", () =>
    it("returns the colors and names sorted by name", () =>
      assert.deepEqual(palette.sortedByName(), [
        colors[2],
        colors[1],
        colors[0],
        colors[4],
        colors[3],
      ])));

  return describe("::sortedByColor", () =>
    it("returns the colors and names sorted by colors", () =>
      assert.deepEqual(palette.sortedByColor(), [
        colors[0],
        colors[3],
        colors[4],
        colors[1],
        colors[2],
      ])));
});
