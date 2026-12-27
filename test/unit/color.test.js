"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { checkComponents, checkColor } = require("../../spec/helpers/matchers");
const Color = require("../../lib/colors/color");

const sample = () => new Color("#66ff6933");

describe("Color", () => {
  it("accepts separate RGBA components", () =>
    checkColor(new Color(255, 127, 64, 0.5), 255, 127, 64, 0.5));
  it("copies a color with its variable references", () => {
    const source = sample();
    source.variables = ["accent"];
    const copy = new Color(source);
    assert.deepEqual(copy.rgba, source.rgba);
    assert.deepEqual(copy.variables, ["accent"]);
  });
  it("reads a six-digit RGB value", () =>
    assert.deepEqual(new Color("#ff6933").rgba, [255, 105, 51, 1]));
  it("reads an eight-digit ARGB value", () => assert.deepEqual(sample().rgba, [255, 105, 51, 0.4]));
  it("resolves SVG names", () => checkColor(new Color("orange"), "#ffa500"));

  it("starts with valid components", () => assert.equal(new Color().isValid(), true));
  it("rejects NaN in any component", () => {
    for (let channel = 0; channel < 4; channel++) {
      const values = [0, 0, 1, 1];
      values[channel] = NaN;
      assert.equal(new Color(...values).isValid(), false);
    }
  });
  it("respects the invalid flag", () => {
    const color = new Color();
    color.invalid = true;
    assert.equal(color.isValid(), false);
  });
  it("recognizes a literal", () => assert.ok(new Color("orange").isLiteral()));
  it("recognizes a variable reference", () => {
    const color = new Color(0, 0, 0, 1);
    color.variables = ["foo"];
    assert.equal(color.isLiteral(), false);
  });

  // Read the same translucent color in each space, then replace its channels.
  // Three-channel setters preserve the original alpha.
  for (const [space, expected, input, rgba] of [
    ["rgb", [255, 105, 51], [1, 2, 3], [1, 2, 3, 0.4]],
    ["rgba", [255, 105, 51, 0.4], [1, 2, 3, 0.7], [1, 2, 3, 0.7]],
    ["argb", [0.4, 255, 105, 51], [0.7, 1, 2, 3], [1, 2, 3, 0.7]],
    ["hsv", [16, 80, 100], [200, 50, 50], [64, 106, 128, 0.4]],
    ["hsva", [16, 80, 100, 0.4], [200, 50, 50, 0.7], [64, 106, 128, 0.7]],
    ["hcg", [16, 80, 100], [200, 50, 50], [64, 149, 191, 0.4]],
    ["hcga", [16, 80, 100, 0.4], [200, 50, 50, 0.7], [64, 149, 191, 0.7]],
    ["hsl", [16, 100, 60], [200, 50, 50], [64, 149, 191, 0.4]],
    ["hsla", [16, 100, 60, 0.4], [200, 50, 50, 0.7], [64, 149, 191, 0.7]],
    ["hwb", [16, 20, 0], [210, 40, 40], [102, 128, 153, 0.4]],
    ["hwba", [16, 20, 0, 0.4], [210, 40, 40, 0.7], [102, 128, 153, 0.7]],
  ]) {
    it(`reads ${space} channels`, () => {
      const values = sample()[space];
      if (space.includes("rgb")) assert.deepEqual(values, expected);
      else {
        checkComponents(values, expected);
        if (expected.length === 4) assert.equal(values[3], expected[3]);
      }
    });
    it(`sets ${space} channels`, () => {
      const color = sample();
      color[space] = input.slice();
      checkColor(color, ...rgba);
      assert.equal(color.alpha, rgba[3]);
    });
  }

  for (const [format, expected, input, alpha] of [
    ["hex", "ff6933", "00ff00", 0.4],
    ["hexARGB", "66ff6933", "ff00ff00", 1],
  ]) {
    it(`returns ${format} digits`, () => assert.equal(sample()[format], expected));
    it(`sets ${format} digits`, () => {
      const color = sample();
      color[format] = input;
      assert.deepEqual(color.rgba, [0, 255, 0, alpha]);
    });
  }

  for (const [index, component] of ["hue", "saturation", "lightness"].entries()) {
    it(`reads ${component} from HSL`, () => {
      const color = sample();
      assert.equal(color[component], color.hsl[index]);
    });
    it(`changes only ${component} in HSL`, () => {
      const color = sample();
      color[component] = 20;
      const expected = [16, 100, 60];
      expected[index] = 20;
      checkComponents(color.hsl, expected);
      assert.equal(color.alpha, 0.4);
    });
  }

  it("converts orange to fractional CMYK", () => {
    checkComponents(new Color("#ff7f00").cmyk, [0, 128 / 255, 1, 0], 6);
  });
  it("sets CMYK channels", () => {
    const color = sample();
    color.alpha = 1;
    color.cmyk = [0, 0.5, 1, 0];
    checkColor(color, "#ff7f00");
  });
  it("clones the current components into a separate instance", () => {
    const color = sample(),
      copy = color.clone();
    assert.notEqual(copy, color);
    assert.deepEqual(copy.rgba, color.rgba);
  });

  it("emits rgba() for translucent colors", () =>
    assert.equal(sample().toCSS(), "rgba(255,105,51,0.4)"));
  it("emits rgb() for opaque colors", () => {
    const color = sample();
    color.alpha = 1;
    assert.equal(color.toCSS(), "rgb(255,105,51)");
  });
  it("expands a CSS color name to rgb()", () =>
    assert.equal(new Color("orange").toCSS(), "rgb(255,165,0)"));
  it("interpolates halfway from red to blue", () => {
    checkColor(new Color("#ff0000").interpolate(new Color("#0000ff"), 0.5), "#7f007f");
  });
  it("applies a custom blend function", () => {
    checkColor(
      new Color("#ff0000").blend(new Color("#0000ff"), (a, b) => a / 2 + b / 2),
      "#800080",
    );
  });
  it("replaces alpha on a copy", () => {
    const color = sample();
    for (const alpha of [1, 0.7, 0.1]) checkColor(color.transparentize(alpha), 255, 105, 51, alpha);
    assert.equal(color.alpha, 0.4);
  });
  it("keeps an opaque foreground", () =>
    checkColor(new Color(255, 105, 51).over(new Color("#000000")), 255, 105, 51, 1));
  it("composites over a solid backdrop", () => {
    checkColor(new Color(0, 0, 0, 0.5).over(new Color("#ffffff")), 128, 128, 128, 1);
    checkColor(new Color(255, 255, 255, 0.25).over(new Color("#000000")), 64, 64, 64, 1);
  });
  it("retains the backdrop's transparency", () =>
    checkColor(new Color(0, 0, 0, 0.5).over(new Color(255, 255, 255, 0.5)), 85, 85, 85, 0.75));
  it("keeps the input when there is no backdrop", () =>
    checkColor(new Color(255, 105, 51, 0.1).over(null), 255, 105, 51, 0.1));
  it("computes relative luma", () => assert.ok(Math.abs(sample().luma - 0.31602) < 0.00001));
});
