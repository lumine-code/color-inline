"use strict";

const { describe, beforeEach, it } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const ColorContext = require("../../lib/colors/color-context");
const registry = require("../../lib/colors/color-expressions");
const { checkColor } = require("../../spec/helpers/matchers");
const root = path.resolve(__dirname, "project");

function variable(name, value, filename = "/path/to/file.coffee") {
  return { name, value, path: filename };
}

function context(variables = [], options = {}) {
  return new ColorContext({
    registry,
    variables,
    colorVariables: variables.filter((v) => v.isColor),
    ...options,
  });
}

describe("ColorContext", () => {
  beforeEach((t) => {
    const named = registry.getExpression("color-inline:named_colors");
    const original = named.scopes;
    named.scopes = ["*"];
    registry.removeExpression("color-inline:variables");
    t.after(() => {
      named.scopes = original;
      registry.removeExpression("color-inline:variables");
    });
  });

  for (const [reader, input, expected] of [
    ["readInt", "10", 10],
    ["readFloat", "10", 10],
    ["readFloat", "0.5", 0.5],
    ["readFloat", ".5", 0.5],
    ["readIntOrPercent", "10", 10],
    ["readIntOrPercent", "10%", 26],
    ["readFloatOrPercent", "0.1", 0.1],
    ["readFloatOrPercent", "10%", 0.1],
    ["readColorExpression", "red", "red"],
  ]) {
    it(`${reader} reads ${input} as ${expected}`, () => {
      assert.equal(context()[reader](input), expected);
    });
  }
  for (const [input, rgb] of [
    ["red", [255, 0, 0]],
    ["#ff0000", [255, 0, 0]],
    ["rgb(255,127,0)", [255, 127, 0]],
  ]) {
    it(`reads the literal ${input}`, () => checkColor(context().readColor(input), ...rgb));
  }

  it("reuses preindexed variables without sorting or copying them", (t) => {
    const variables = [{ name: "red", value: "#f00", path: "/color.styl" }];
    const colorVariables = variables.slice();
    const vars = { red: variables[0] };
    variables.slice = t.mock.fn(Array.prototype.slice);
    colorVariables.slice = t.mock.fn(Array.prototype.slice);
    const context = new ColorContext({
      variables,
      colorVariables,
      vars,
      colorVars: vars,
      defaultVars: {},
      defaultColorVars: {},
      sorted: true,
      registry,
    });

    checkColor(context.readColor("red"), "#f00");
    assert.equal(variables.slice.mock.callCount(), 0);
    assert.equal(colorVariables.slice.mock.callCount(), 0);
    checkColor(context.clone().readColor("red"), "#f00");
  });

  it("keeps the requested Sass dialect while reading nested functions", () => {
    const context = new ColorContext({ registry });
    const expression = "tint(tint(#ff0000, 25%), 25%)";

    checkColor(context.readColor(expression, false, "scss:compass"), 255, 239, 239);
    checkColor(context.readColor(expression, false, "scss:bourbon"), 255, 111, 111);
  });

  function aliases() {
    return context([
      variable("x", "10"),
      variable("y", "0.1"),
      variable("z", "10%"),
      { ...variable("c", "rgb(255,127,0)"), isColor: true },
    ]);
  }

  for (const [reader, input, expected] of [
    ["readInt", "x", 10],
    ["readFloat", "y", 0.1],
    ["readIntOrPercent", "z", 26],
    ["readFloatOrPercent", "z", 0.1],
    ["readColorExpression", "c", "rgb(255,127,0)"],
  ]) {
    it(`${reader} resolves ${input} to ${expected}`, () =>
      assert.equal(aliases()[reader](input), expected));
  }
  it("reads a color alias", () => checkColor(aliases().readColor("c"), 255, 127, 0));

  for (const [name, channel] of [
    ["$text-color", 255],
    ["$background-color", 0],
  ]) {
    it(`follows a named color in Sass for ${name}`, () => {
      const variables = [
        ["$text-color", "white"],
        ["$background-color", "black"],
      ].map(([key, value]) => ({
        ...variable(key, value, "/path/to/file.css.sass"),
        isColor: true,
      }));
      checkColor(context(variables).readColor(name), channel, channel, channel);
    });
  }
  it("does not interpret a dimension as a color", () => {
    const vars = [
      variable("@text-height", "@scale-b-xxl * 1rem"),
      variable("@component-line-height", "@text-height"),
      variable("@list-item-height", "@component-line-height"),
    ];
    assert.equal(context(vars).readColor("@list-item-height"), undefined);
  });

  function cycle(isColor) {
    return context(
      [
        ["@foo", "@bar"],
        ["@bar", "@baz"],
        ["@baz", "@foo"],
        ["@taz", "@taz"],
      ].map(([name, value]) => ({ ...variable(name, value), isColor })),
    );
  }
  for (const isColor of [false, true])
    for (const name of ["@foo", "@taz"]) {
      it(`stops at ${name} in a cycle of ${isColor ? "color" : "ordinary"} variables`, () =>
        assert.equal(cycle(isColor).getValue(name), undefined));
    }
  it("marks a cyclic color as invalid", () =>
    assert.equal(cycle(true).readColor("@foo").isValid(), false));
  it("stops a cycle inside nested color functions", () => {
    const variables = [
      variable("@foo", "complement(@bar)"),
      variable("@bar", "transparentize(@baz, 0.5)"),
      variable("@baz", "darken(@foo, 10%)"),
    ];
    assert.equal(
      context(variables.map((v) => ({ ...v, isColor: true })))
        .readColor("@foo")
        .isValid(),
      false,
    );
  });

  for (const [fallback, override, expected] of [
    ["10", "20", 20],
    ["10", "c", 10],
    ["#ff0000", "#0000ff", [0, 0, 255]],
    ["#ff0000", "c", [255, 0, 0]],
  ]) {
    it(`resolves ${override} over the default ${fallback}`, () => {
      const isColor = Array.isArray(expected);
      const referenceVariable = { ...variable("a", "b", path.join(root, "a.styl")), isColor };
      const file = path.join(root, "b.styl");
      const ctx = context(
        [
          referenceVariable,
          { ...variable("b", fallback, file), default: true, isColor },
          { ...variable("b", override, file), isColor },
        ],
        { referenceVariable, rootPaths: [root] },
      );
      if (isColor) checkColor(ctx.readColor("a"), ...expected);
      else assert.equal(ctx.readInt("a"), expected);
    });
  }

  for (const reference of ["referenceVariable", "referencePath"]) {
    for (const multi of [false, true]) {
      it(`prefers the local definition with ${reference} in ${multi ? "two roots" : "one root"}`, () => {
        const next = root + "2";
        const current = variable("a", multi ? "b" : "10", path.join(root, "a.styl"));
        const variables = multi
          ? [
              current,
              variable("b", "10", path.join(root, "b.styl")),
              variable("b", "20", path.join(next, "b.styl")),
            ]
          : [current, variable("a", "20", path.join(root, "b.styl"))];
        const ctx = context(variables, {
          [reference]: reference === "referenceVariable" ? current : current.path,
          rootPaths: multi ? [root, next] : [root],
        });
        assert.equal(ctx.readInt("a"), 10);
      });
    }
  }

  for (const indexed of [false, true]) {
    it(`resolves a default named like an object method in ${indexed ? "a shared" : "a local"} index`, () => {
      const entry = { ...variable("constructor", "#336699"), isColor: true, default: true };
      const supplied = indexed
        ? {
            vars: {},
            colorVars: {},
            defaultVars: { constructor: entry },
            defaultColorVars: { constructor: entry },
            sorted: true,
          }
        : {};
      checkColor(context([entry], supplied).readColor("constructor"), 51, 102, 153);
    });
  }

  it("reports all names in a long chain once, in traversal order", () => {
    const names = Array.from({ length: 3000 }, (_, i) => "tone" + i);
    const vars = names.map((name, i) => variable(name, names[i + 1] ?? "17"));
    const ctx = context(vars);
    assert.equal(ctx.getValue(names[0]), "17");
    assert.equal(ctx.getValue(names[10]), "17");
    assert.deepEqual(ctx.readUsedVariables(), names);
    assert.deepEqual(ctx.readUsedVariables(), []);
  });
});
