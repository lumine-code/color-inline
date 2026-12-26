const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");
const fs = require("fs/promises");

describe("PathsScanner contributed expressions", () => {
  let scanner, registry;
  const filePath = path.join(__dirname, "../../spec", "worker-fixtures", "service.css");

  beforeEach(() => {
    const { PathsScanner } = require("../../lib/paths-scanner");
    const ExpressionsRegistry = require("../../lib/expressions-registry");
    const VariableExpression = require("../../lib/variable-expression");
    registry = new ExpressionsRegistry(VariableExpression);
    scanner = new PathsScanner();
  });

  afterEach(() => scanner.terminateRunningTask());

  it("scans files in the worker while calling only matched service handlers in their original closure", async (t) => {
    const value = "#456";
    const handlerPids = [];
    registry.createExpression(
      "test:closed-variable",
      "(--[a-z]+):\\s*(#[0-9a-f]+);",
      100,
      ["css"],
      function (match, solver) {
        handlerPids.push(process.pid);
        if (match[1] !== "--skip")
          solver.appendResult(`provided:${match[1]}`, value, 0, match[0].length);
        return solver.endParsing(match[0].length);
      },
    );
    // Project reads must stay out of the renderer even with a live provider.
    const readFile = fs.readFile;
    t.mock.method(fs, "readFile", (target, ...args) => {
      if (target === filePath) throw new Error("renderer must not read project files");
      return readFile(target, ...args);
    });

    const result = await scanner.scanProject([[filePath, "css"]], registry);

    assert.notEqual(result.workerPid, process.pid);
    assert.equal(result.preEvaluated, true);
    assert.deepEqual(
      result.variables.map((variable) => variable.name),
      ["provided:--accent", "provided:--next"],
    );
    assert.deepEqual(
      result.variables.map((variable) => variable.value),
      [value, value],
    );
    assert.deepEqual(
      result.variables.map((variable) => variable.line),
      [0, 2],
    );
    assert.deepEqual(handlerPids, [process.pid, process.pid, process.pid]);
    assert.equal(
      fs.readFile.mock.calls.map((call) => call.arguments).some(([target]) => target === filePath),
      false,
    );
  });

  it("preserves contributed declaration priority over builtin expressions", async () => {
    const builtin = require("../../lib/variable-expressions");
    for (const expression of builtin.getExpressions()) registry.addExpression(expression, true);
    registry.sealBuiltins();
    registry.createExpression(
      "test:priority",
      "(--[a-z]+):\\s*(#[0-9a-f]+);",
      100,
      ["css"],
      function (match, solver) {
        solver.appendResult(`custom:${match[1]}`, "#fff", 0, match[0].length);
        return solver.endParsing(match[0].length);
      },
    );

    const variables = await scanner.scan([[filePath, "css"]], registry);

    assert.deepEqual(
      variables.map((variable) => variable.name),
      ["custom:--accent", "custom:--skip", "custom:--next"],
    );
    assert.deepEqual(variables[0].definitionRange, [0, 15]);
  });

  it("keeps filesystem scans in the worker when color evaluation needs a live provider", async (t) => {
    const colorRegistry = {
      hasExternalExpressions: () => true,
    };
    const builtin = require("../../lib/variable-expressions");
    const readFile = fs.readFile;
    t.mock.method(fs, "readFile", (target, ...args) => {
      if (target === filePath) throw new Error("renderer must not read project files");
      return readFile(target, ...args);
    });

    const result = await scanner.scanProject([[filePath, "css"]], builtin, { colorRegistry });

    assert.notEqual(result.workerPid, process.pid);
    assert.equal(result.preEvaluated, false);
    assert.equal(result.variables.length, 3);
    assert.equal(
      fs.readFile.mock.calls.map((call) => call.arguments).some(([target]) => target === filePath),
      false,
    );
  });

  it("reports an error thrown by a contributed handler without leaving its worker waiting", async () => {
    registry.createExpression("test:broken", "(--[a-z]+):\\s*(#[0-9a-f]+);", ["css"], function () {
      throw new Error("contributed declaration failed");
    });

    await assert.rejects(
      scanner.scan([[filePath, "css"]], registry),
      (error) => error instanceof Error && error.message === "contributed declaration failed",
    );
    assert.equal(scanner.worker, null);
  });
});
