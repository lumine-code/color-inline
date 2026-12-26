const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

const { findClosingIndex, split } = require("../../lib/utils");

describe(".split()", function () {
  const tests = [
    ["a,b,c", ["a", "b", "c"]],
    ["a,b(),c", ["a", "b()", "c"]],
    ["a,b(c)", ["a", "b(c)"]],
    ["a,(b, c)", ["a", "(b,c)"]],
    ["a,(b, c())", ["a", "(b,c())"]],
    ["a(b, c())", ["a(b,c())"]],
    ["a,)(", ["a"]],
    ["a(,", []],
    ["(,", []],
    ["(,(,(,)", []],
    ["a,(,", ["a"]],
    ["a,((),", ["a"]],
    ["a,()),", ["a", "()"]],
  ];

  for (const [source, expected] of tests) {
    it(`splits ${JSON.stringify(source)} as ${JSON.stringify(expected)}`, () =>
      assert.deepEqual(split(source), expected));
  }
});

describe(".findClosingIndex()", function () {
  const tests = [
    ["a(", -1],
    ["a()", 2],
    ["a(((()", -1],
  ];

  for (const [source, expected] of tests) {
    it(`returns the closing character index for ${JSON.stringify(source)}`, () =>
      assert.equal(findClosingIndex(source, 2, "(", ")"), expected));
  }
});
