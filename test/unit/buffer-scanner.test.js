const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
describe("cooperative buffer scanning", () => {
  let scanTextForColorsAsync, scanTextForVariablesAsync, registry, clock, onFirstMatch;

  beforeEach((t) => {
    ({ scanTextForColorsAsync, scanTextForVariablesAsync } = require("../../lib/buffer-scanner"));
    const ExpressionsRegistry = require("../../lib/expressions-registry");
    const ColorExpression = require("../../lib/color-expression");
    registry = new ExpressionsRegistry(ColorExpression);
    clock = 0;
    onFirstMatch = null;
    t.mock.method(Date, "now", () => clock);
    registry.createExpression("test:color", "#abcdef", function () {
      clock++;
      if (clock === 1) onFirstMatch?.();
      this.rgba = [171, 205, 239, 1];
    });
  });

  afterEach(() => registry.dispose());

  const options = () => ({
    registry,
    scope: "css",
    variables: [],
    colorVariables: [],
    bufferPath: "large.css",
  });

  it("lets queued input run before a scan and between batches", async () => {
    let inputProcessed = false;
    onFirstMatch = () =>
      setTimeout(() => {
        inputProcessed = true;
        assert.ok(clock > 0);
        assert.ok(clock < 100);
      }, 0);
    const promise = scanTextForColorsAsync("#abcdef\n".repeat(100), options());
    const results = await promise;
    assert.equal(inputProcessed, true);
    assert.equal(results.length, 100);
    assert.equal(results[99].line, 99);
  });

  it("cancels an obsolete scan without returning partial results", async () => {
    let aborted = false;
    onFirstMatch = () => setTimeout(() => (aborted = true), 0);
    const promise = scanTextForColorsAsync("#abcdef\n".repeat(100), {
      ...options(),
      shouldAbort: () => aborted,
    });
    assert.equal(await promise, null);
    assert.ok(clock > 0);
    assert.ok(clock < 100);
  });

  it("keeps contributed handlers and variable declaration ranges", async () => {
    const VariableExpression = require("../../lib/variables/variable-expression");
    const ExpressionsRegistry = require("../../lib/expressions-registry");
    const variables = new ExpressionsRegistry(VariableExpression);
    const value = "#abcdef";
    variables.createExpression("test:variable", "(brand)=#[a-f]+", function (match, solver) {
      solver.appendResult(match[1], value, 0, match[0].length);
      solver.endParsing(match[0].length);
    });
    const batches = [];
    const results = await scanTextForVariablesAsync("brand=#abcdef", {
      registry: variables,
      scope: "css",
      onBatch: (batch) => batches.push(batch.range),
    });
    assert.equal(results[0].value, value);
    assert.deepEqual(batches, [[0, 13]]);
    variables.dispose();
  });
});
