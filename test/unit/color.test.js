const { checkComponents, checkColor } = require("../../spec/helpers/matchers");
const { describe, beforeEach, it } = require("node:test");
const assert = require("node:assert/strict");

function isCloseTo(actual, expected, precision = 2) {
  if (actual === null || expected === null) throw new TypeError("Expected numbers");
  if (Math.abs(expected) === Infinity) return actual === expected;
  const scale = 10 ** (precision + 1);
  return Math.round(Math.abs(expected - actual) * scale) <= (10 ** -precision / 2) * scale;
}

const Color = require("../../lib/color");

describe("Color", function () {
  let color;

  beforeEach(() => (color = new Color("#66ff6933")));

  describe("created with separated components", () =>
    it("creates the color with the provided components", () =>
      checkColor(new Color(255, 127, 64, 0.5), 255, 127, 64, 0.5)));

  it("copies another color without assigning its computed properties", function () {
    color.variables = ["accent"];

    const copy = new Color(color);

    checkColor(copy, color.red, color.green, color.blue, color.alpha);
    assert.deepEqual(copy.variables, ["accent"]);
  });

  describe("created with a hexa rgb string", () =>
    it("creates the color with the provided components", () =>
      checkColor(new Color("#ff6933"), 255, 105, 51, 1)));

  describe("created with a hexa argb string", () =>
    it("creates the color with the provided components", () =>
      checkColor(new Color("#66ff6933"), 255, 105, 51, 0.4)));

  describe("created with the name of a svg color", () =>
    it("creates the color using its name", () => checkColor(new Color("orange"), "#ffa500")));

  describe("::isValid", function () {
    it("returns true when all the color components are valid", () =>
      assert.equal(new Color().isValid(), true));

    it("returns false when one component is NaN", function () {
      assert.equal(new Color(NaN, 0, 0, 1).isValid(), false);
      assert.equal(new Color(0, NaN, 0, 1).isValid(), false);
      assert.equal(new Color(0, 0, NaN, 1).isValid(), false);
      return assert.equal(new Color(0, 0, 1, NaN).isValid(), false);
    });

    return it("returns false when the color has the invalid flag", function () {
      color = new Color();
      color.invalid = true;
      return assert.equal(color.isValid(), false);
    });
  });

  describe("::isLiteral", function () {
    it("returns true when the color does not rely on variables", () =>
      assert.ok(new Color("orange").isLiteral()));

    return it("returns false when the color does rely on variables", function () {
      color = new Color(0, 0, 0, 1);
      color.variables = ["foo"];

      return assert.ok(!color.isLiteral());
    });
  });

  describe("::rgb", function () {
    it("returns an array with the color components", () =>
      checkComponents(color.rgb, [color.red, color.green, color.blue]));

    return it("sets the color components based on the passed-in values", function () {
      color.rgb = [1, 2, 3];

      return checkColor(color, 1, 2, 3, 0.4);
    });
  });

  describe("::rgba", function () {
    it("returns an array with the color and alpha components", () =>
      checkComponents(color.rgba, [color.red, color.green, color.blue, color.alpha]));

    return it("sets the color components based on the passed-in values", function () {
      color.rgba = [1, 2, 3, 0.7];

      return checkColor(color, 1, 2, 3, 0.7);
    });
  });

  describe("::argb", function () {
    it("returns an array with the alpha and color components", () =>
      checkComponents(color.argb, [color.alpha, color.red, color.green, color.blue]));

    return it("sets the color components based on the passed-in values", function () {
      color.argb = [0.7, 1, 2, 3];

      return checkColor(color, 1, 2, 3, 0.7);
    });
  });

  describe("::hsv", function () {
    it("returns an array with the hue, saturation and value components", () =>
      checkComponents(color.hsv, [16, 80, 100]));

    return it("sets the color components based on the passed-in values", function () {
      color.hsv = [200, 50, 50];

      return checkColor(color, 64, 106, 128, 0.4);
    });
  });

  describe("::hsva", function () {
    it("returns an array with the hue, saturation, value and alpha components", () =>
      checkComponents(color.hsva, [16, 80, 100, 0.4]));

    return it("sets the color components based on the passed-in values", function () {
      color.hsva = [200, 50, 50, 0.7];

      return checkColor(color, 64, 106, 128, 0.7);
    });
  });

  describe("::hcg", function () {
    it("returns an array with the hue, chroma and gray components", () =>
      checkComponents(color.hcg, [16, 80, 100]));

    return it("sets the color components based on the passed-in values", function () {
      color.hcg = [200, 50, 50];

      return checkColor(color, 64, 149, 191, 0.4);
    });
  });

  describe("::hcga", function () {
    it("returns an array with the hue, chroma, gray and alpha components", () =>
      checkComponents(color.hcga, [16, 80, 100, 0.4]));

    return it("sets the color components based on the passed-in values", function () {
      color.hcga = [200, 50, 50, 0.7];

      return checkColor(color, 64, 149, 191, 0.7);
    });
  });

  describe("::hsl", function () {
    it("returns an array with the hue, saturation and luminosity components", () =>
      checkComponents(color.hsl, [16, 100, 60]));

    return it("sets the color components based on the passed-in values", function () {
      color.hsl = [200, 50, 50];

      return checkColor(color, 64, 149, 191, 0.4);
    });
  });

  describe("::hsla", function () {
    it("returns an array with the hue, saturation, luminosity and alpha components", () =>
      checkComponents(color.hsla, [16, 100, 60, 0.4]));

    return it("sets the color components based on the passed-in values", function () {
      color.hsla = [200, 50, 50, 0.7];

      return checkColor(color, 64, 149, 191, 0.7);
    });
  });

  describe("::hwb", function () {
    it("returns an array with the hue, whiteness and blackness components", () =>
      checkComponents(color.hwb, [16, 20, 0]));

    return it("sets the color components based on the passed-in values", function () {
      color.hwb = [210, 40, 40];

      return checkColor(color, 102, 128, 153, 0.4);
    });
  });

  describe("::hwba", function () {
    it("returns an array with the hue, whiteness, blackness and alpha components", () =>
      checkComponents(color.hwba, [16, 20, 0, 0.4]));

    return it("sets the color components based on the passed-in values", function () {
      color.hwba = [210, 40, 40, 0.7];

      return checkColor(color, 102, 128, 153, 0.7);
    });
  });

  describe("::hex", function () {
    it("returns the color as a hexadecimal string", () => assert.deepEqual(color.hex, "ff6933"));

    return it("parses the string and sets the color components accordingly", function () {
      color.hex = "00ff00";

      return checkColor(color, 0, 255, 0, 0.4);
    });
  });

  describe("::hexARGB", function () {
    it("returns the color component as a hexadecimal string", () =>
      assert.deepEqual(color.hexARGB, "66ff6933"));

    return it("parses the string and sets the color components accordingly", function () {
      color.hexARGB = "ff00ff00";

      return checkColor(color, 0, 255, 0, 1);
    });
  });

  describe("::hue", function () {
    it("returns the hue component", () => assert.deepEqual(color.hue, color.hsl[0]));

    return it("sets the hue component", function () {
      color.hue = 20;

      return checkComponents(color.hsl, [20, 100, 60]);
    });
  });

  describe("::saturation", function () {
    it("returns the saturation component", () => assert.deepEqual(color.saturation, color.hsl[1]));

    return it("sets the saturation component", function () {
      color.saturation = 20;

      return checkComponents(color.hsl, [16, 20, 60]);
    });
  });

  describe("::lightness", function () {
    it("returns the lightness component", () => assert.deepEqual(color.lightness, color.hsl[2]));

    return it("sets the lightness component", function () {
      color.lightness = 20;

      return checkComponents(color.hsl, [16, 100, 20]);
    });
  });

  describe("::cmyk", function () {
    it("returns an array with the color in CMYK color space", function () {
      color = new Color("#FF7F00");

      return checkComponents(color.cmyk, [0, 0.5, 1, 0]);
    });

    return it("sets the color components using cmyk values", function () {
      color.alpha = 1;
      color.cmyk = [0, 0.5, 1, 0];

      return checkColor(color, "#FF7F00");
    });
  });

  describe("::clone", () =>
    it("returns a copy of the current color", function () {
      checkColor(color.clone(), color);
      return assert.notEqual(color.clone(), color);
    }));

  describe("::toCSS", function () {
    describe("when the color alpha channel is not 1", () =>
      it("returns the color as a rgba() color", () =>
        assert.deepEqual(color.toCSS(), "rgba(255,105,51,0.4)")));

    describe("when the color alpha channel is 1", () =>
      it("returns the color as a rgb() color", function () {
        color.alpha = 1;
        return assert.deepEqual(color.toCSS(), "rgb(255,105,51)");
      }));

    return describe("when the color have a CSS name", () =>
      it("only returns the color name", function () {
        color = new Color("orange");
        return assert.deepEqual(color.toCSS(), "rgb(255,165,0)");
      }));
  });

  describe("::interpolate", () =>
    it("blends the passed-in color linearly based on the passed-in ratio", function () {
      const colorA = new Color("#ff0000");
      const colorB = new Color("#0000ff");
      const colorC = colorA.interpolate(colorB, 0.5);

      return checkColor(colorC, "#7f007f");
    }));

  describe("::blend", () =>
    it("blends the passed-in color based on the passed-in blend function", function () {
      const colorA = new Color("#ff0000");
      const colorB = new Color("#0000ff");
      const colorC = colorA.blend(colorB, (a, b) => a / 2 + b / 2);

      return checkColor(colorC, "#800080");
    }));

  describe("::transparentize", () =>
    it("returns a new color whose alpha is the passed-in value", function () {
      checkColor(color.transparentize(1), 255, 105, 51, 1);
      checkColor(color.transparentize(0.7), 255, 105, 51, 0.7);
      return checkColor(color.transparentize(0.1), 255, 105, 51, 0.1);
    }));

  describe("::over", function () {
    it("returns the color itself when it is opaque", () =>
      checkColor(new Color(255, 105, 51).over(new Color("#000000")), 255, 105, 51, 1));

    it("composites the color over the passed-in one", function () {
      checkColor(new Color(0, 0, 0, 0.5).over(new Color("#ffffff")), 128, 128, 128, 1);
      return checkColor(new Color(255, 255, 255, 0.25).over(new Color("#000000")), 64, 64, 64, 1);
    });

    it("keeps the transparency the backdrop has of its own", () =>
      checkColor(new Color(0, 0, 0, 0.5).over(new Color(255, 255, 255, 0.5)), 85, 85, 85, 0.75));

    it("returns a copy of the color when there is no backdrop", () =>
      checkColor(new Color(255, 105, 51, 0.1).over(null), 255, 105, 51, 0.1));
  });

  return describe("::luma", () =>
    it("returns the luma value of the color", () => assert.ok(isCloseTo(color.luma, 0.31, 1))));
});
