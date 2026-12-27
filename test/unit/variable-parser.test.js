"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const VariableParser = require("../../lib/variables/variable-parser");
const registry = require("../../lib/variables/variable-expressions");

describe("VariableParser", () => {
  const parser = new VariableParser(registry);
  for (const [source, expected, isDefault = false] of [
    ["color = white", { color: "white" }],
    ["non-color = 10px", { "non-color": "10px" }],

    ["$color: white", { $color: "white" }],
    ["$color: white !default", { $color: "white" }, true],
    ["$color: white // foo", { $color: "white" }],
    ["$color  : white", { $color: "white" }],
    [
      "$some-color: white;",
      {
        "$some-color": "white",
        $some_color: "white",
      },
    ],
    [
      "$some_color  : white",
      {
        "$some-color": "white",
        $some_color: "white",
      },
    ],
    [
      "$non-color: 10px;",
      {
        "$non-color": "10px",
        $non_color: "10px",
      },
    ],
    [
      "$non_color: 10px",
      {
        "$non-color": "10px",
        $non_color: "10px",
      },
    ],

    ["@color: white;", { "@color": "white" }],
    ["@non-color: 10px;", { "@non-color": "10px" }],
    ["@non--color: 10px;", { "@non--color": "10px" }],

    ["--color: white;", { "var(--color)": "white" }],
    ["--non-color: 10px;", { "var(--non-color)": "10px" }],

    // A minified stylesheet has no whitespace between rules, so the name must
    // stop at CSS punctuation. It used to run to the last colon on the line,
    // producing a name full of selector syntax that then threw when it was
    // interpolated into a RegExp -- `[data-color-mode=light]` reads as an
    // out-of-order character class range.
    [
      ".a{--first:#0969da;--second:var(--second)}[data-color-mode=light][data-light-theme*=dark]{--third:#0969da;}",
      { "var(--first)": "#0969da" },
    ],

    [
      "\\definecolor{orange}{gray}{1}",
      {
        "{orange}": "gray(100%)",
      },
    ],

    [
      "\\definecolor{orange}{RGB}{255,127,0}",
      {
        "{orange}": "rgb(255,127,0)",
      },
    ],

    [
      "\\definecolor{orange}{rgb}{1,0.5,0}",
      {
        "{orange}": "rgb(255,127,0)",
      },
    ],

    [
      "\\definecolor{orange}{cmyk}{0,0.5,1,0}",
      {
        "{orange}": "cmyk(0,0.5,1,0)",
      },
    ],

    [
      "\\definecolor{orange}{HTML}{FF7F00}",
      {
        "{orange}": "#FF7F00",
      },
    ],

    [
      "\\definecolor{darkgreen}{blue!20!black!30!green}",
      {
        "{darkgreen}": "{blue!20!black!30!green}",
      },
    ],

    [
      'var colora="#f00";',
      {
        colora: "#f00",
      },
    ],

    [
      "let colorb = '#00ff00';",
      {
        colorb: "#00ff00",
      },
    ],

    [
      "const colorc= `blue`;",
      {
        colorc: "blue",
      },
    ],
  ]) {
    it(`parses ${source}`, () => {
      const results = parser.parse(source);
      assert.equal(results.length, Object.keys(expected).length);
      assert.deepEqual(
        Object.fromEntries(results.map(({ name, value }) => [name, value])),
        expected,
      );
      assert.ok(results.every((item) => Boolean(item.default) === isDefault));
    });
  }

  it("ignores a LESS mixin parameter", () => {
    assert.equal(
      parser.parse("\n.error--large(@color: red) {\n  background-color: @color;\n}"),
      undefined,
    );
  });

  it("finds values and exact declaration spans for nested Stylus variables", () => {
    const source = `colors = {
  red: rgb(255,0,0),
  green: rgb(0,255,0),
  blue: rgb(0,0,255)
  value: 10px
  light: {
    base: lightgrey
  }
  dark: {
    base: slategrey
  }
}`;
    const expected = {
      "colors.red": "rgb(255,0,0)",
      "colors.green": "rgb(0,255,0)",
      "colors.blue": "rgb(0,0,255)",
      "colors.value": "10px",
      "colors.light.base": "lightgrey",
      "colors.dark.base": "slategrey",
    };
    const results = parser.parse(source);
    assert.deepEqual(
      results.map((item) => item.name),
      Object.keys(expected),
    );
    for (const { name, value, range } of results) {
      assert.equal(value, expected[name], name);
      const declaration = name.split(".").at(-1) + ": " + value;
      const start = source.indexOf(declaration);
      assert.notEqual(start, -1);
      assert.deepEqual(range, [start, start + declaration.length], name);
    }
  });
});
