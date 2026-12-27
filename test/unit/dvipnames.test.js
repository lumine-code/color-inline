const { describe, beforeEach, it } = require("node:test");
const assert = require("node:assert/strict");
let ColorContext, DVIPnames, registry, scanTextForColors;

// The `color-inline:latex_predefined_dvipnames` expression looks its names up on the
// context. Its table was lost in the CoffeeScript conversion while the
// expression survived, so every one of these threw on lookup -- and because the
// scanner runs as the package activates, that took the whole package down.
describe("DVIP names", function () {
  beforeEach(() => {
    ColorContext = require("../../lib/colors/color-context");
    DVIPnames = require("../../lib/colors/dvipnames");
    registry = require("../../lib/colors/color-expressions");
    ({ scanTextForColors } = require("../../lib/buffer-scanner"));
  });

  it("puts the table on the color context", function () {
    const context = new ColorContext({ registry });

    assert.notEqual(context.DVIPnames, undefined);
    assert.deepEqual(context.DVIPnames.Gray, "#949698");
  });

  it("parses every name the expression matches", function () {
    const context = new ColorContext({ registry });
    const names = Object.keys(DVIPnames);

    // The expression is scoped to tex, so the names only resolve in that scope.
    assert.ok(names.length > 0);

    for (const name of names) {
      const color = context.readColor(`{${name}}`, "tex");

      assert.notEqual(color, undefined);
      assert.ok(color.isValid());
      assert.deepEqual(`#${color.hex}`.toLowerCase(), DVIPnames[name].toLowerCase());
    }
  });

  // The crash was here, not in readColor: the buffer scanner is what runs as the
  // package activates, so a name in an open file took activation down with it.
  it("scans a buffer holding one of the names without throwing", function () {
    let results;

    assert.doesNotThrow(function () {
      // bufferPath is not incidental: the scanner returns nothing without one.
      results = scanTextForColors("\\color{Gray}", {
        registry,
        scope: "tex",
        bufferPath: require("path").join(__dirname, "../../spec", "fixtures", "sample.tex"),
      });
    });

    assert.ok(results.length > 0);
    assert.deepEqual(`#${results[0].color.hex}`.toLowerCase(), DVIPnames.Gray.toLowerCase());
  });
});
