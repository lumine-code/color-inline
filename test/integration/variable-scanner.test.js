const { describe, beforeEach, it, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const VariableScanner = require("../../lib/variables/variable-scanner");
const registry = require("../../lib/variables/variable-expressions");
const scopeFromFileName = require("../../lib/scanning/scope-from-file-name");

describe("VariableScanner line tracking", function () {
  // Processing fixtures use a real grammar; None deliberately disables this package.
  beforeEach(async () => {
    await lumine.packages.activatePackage("language-text");
  });

  let scanner;

  beforeEach(function () {
    scanner = new VariableScanner({ registry, scope: "scss" });
  });

  it("puts Sass aliases on the same line and handles mixed line endings", function () {
    const text =
      "$first-color: #fff;\r\n$second-color: #000;\r$third-color: #abc;\n$fourth-color: #def;";
    let start = 0;
    for (let line = 0; line < 4; line++) {
      const result = scanner.search(text, start);
      assert.equal(result.length, 2);
      for (const variable of result) assert.equal(variable.line, line);
      start = result.lastIndex;
    }
    assert.equal(scanner.search(text, 0)[0].line, 0);
    assert.equal(scanner.search("\n\n$color: #fff;")[0].line, 2);
  });

  it("counts each text character at most twice across successive declarations", function (testContext) {
    const text = new String("$color: #fff;\r\n".repeat(1000));
    const characters = testContext.mock.method(text, "charCodeAt");
    let start = 0;
    let result;
    let count = 0;
    while ((result = scanner.search(text, start))) {
      assert.equal(result[0].line, count++);
      start = result.lastIndex;
    }
    assert.equal(count, 1000);
    assert.ok(characters.mock.callCount() < text.length * 2);
  });

  it("rejects unfinished CSS declarations with long whitespace runs promptly", function () {
    scanner = new VariableScanner({ registry, scope: "css" });
    const started = Date.now();
    assert.equal(scanner.search(`--theme:${" ".repeat(50000)}!`), undefined);
    assert.ok(Date.now() - started < 1000);
  });

  it("preserves CSS values after leading whitespace, including whitespace-only values", function () {
    scanner = new VariableScanner({ registry, scope: "css" });
    assert.equal(scanner.search("--color:   #ffffff;")[0].value, "#ffffff");
    assert.equal(scanner.search("--blank: \t;")[0].value, "\t");
  });

  it("reuses the regexp and refreshes it when the registry changes", function () {
    const ExpressionsRegistry = require("../../lib/expressions-registry");
    const VariableExpression = require("../../lib/variables/variable-expression");
    const expressions = new ExpressionsRegistry(VariableExpression);
    scanner = new VariableScanner({ registry: expressions, scope: "css" });
    const first = scanner.getRegExp();
    assert.equal(scanner.getRegExp(), first);
    expressions.createExpression("test:variable", "(color)=(#[a-f0-9]{6})", ["css"]);
    assert.notEqual(scanner.getRegExp(), first);
    assert.equal(scanner.search("color=#ffffff")[0].name, "color");
    expressions.removeExpression("test:variable");
    assert.equal(scanner.search("color=#ffffff"), undefined);
    expressions.createExpression("test:empty-variable", "(?=color)", ["css"]);
    assert.equal(scanner.search("color=#ffffff"), undefined);
    expressions.removeExpression("test:empty-variable");
    expressions.createExpression("test:empty-handler", "color=#[a-f0-9]{6}", ["css"], () => {});
    assert.equal(scanner.search("color=#ffffff"), undefined);
    expressions.dispose();
  });
});

describe("VariableScanner", function () {
  // Processing fixtures use a real grammar; None deliberately disables this package.
  beforeEach(async () => {
    await lumine.packages.activatePackage("language-text");
  });

  let scanner, editor, text, scope;

  const withTextEditor = (fixture, block) =>
    describe(`with ${fixture} buffer`, function () {
      beforeEach(async function () {
        await lumine.workspace.open(fixture);
        editor = lumine.workspace.getActiveTextEditor();
        text = editor.getText();
        scope = scopeFromFileName(editor.getPath());
      });

      afterEach(async function () {
        editor = null;
        return (scope = null);
      });

      return block();
    });

  const withScannerForTextEditor = (fixture, block) =>
    withTextEditor(fixture, function () {
      beforeEach(async () => (scanner = new VariableScanner({ registry, scope })));

      afterEach(async () => (scanner = null));

      return block();
    });

  return describe("::search", function () {
    let result;

    withScannerForTextEditor("four-variables.styl", function () {
      beforeEach(async () => (result = scanner.search(text)));

      it("returns the first match", async () => assert.notEqual(result, undefined));

      describe("the result object", function () {
        it("has a match string", async () => assert.deepEqual(result.match, "base-color = #fff"));

        it("has a lastIndex property", async () => assert.deepEqual(result.lastIndex, 17));

        it("has a range property", async () => assert.deepEqual(result.range, [0, 17]));

        return it("has a variable result", async function () {
          assert.deepEqual(result[0].name, "base-color");
          assert.deepEqual(result[0].value, "#fff");
          assert.deepEqual(result[0].range, [0, 17]);
          return assert.deepEqual(result[0].line, 0);
        });
      });

      describe("the second result object", function () {
        beforeEach(async () => (result = scanner.search(text, result.lastIndex)));

        it("has a match string", async () =>
          assert.deepEqual(result.match, "other-color = transparentize(base-color, 50%)"));

        it("has a lastIndex property", async () => assert.deepEqual(result.lastIndex, 64));

        it("has a range property", async () => assert.deepEqual(result.range, [19, 64]));

        return it("has a variable result", async function () {
          assert.deepEqual(result[0].name, "other-color");
          assert.deepEqual(result[0].value, "transparentize(base-color, 50%)");
          assert.deepEqual(result[0].range, [19, 64]);
          return assert.deepEqual(result[0].line, 2);
        });
      });

      return describe("successive searches", () =>
        it("returns a result for each match and then undefined", async function () {
          const doSearch = () => (result = scanner.search(text, result.lastIndex));

          assert.notEqual(doSearch(), undefined);
          assert.notEqual(doSearch(), undefined);
          assert.notEqual(doSearch(), undefined);
          return assert.equal(doSearch(), undefined);
        }));
    });

    withScannerForTextEditor("incomplete-stylus-hash.styl", function () {
      beforeEach(async () => (result = scanner.search(text)));

      return it("does not find any variables", async () => assert.equal(result, undefined));
    });

    withScannerForTextEditor("variables-in-arguments.scss", function () {
      beforeEach(async () => (result = scanner.search(text)));

      return it("does not find any variables", async () => assert.equal(result, undefined));
    });

    withScannerForTextEditor("attribute-selectors.scss", function () {
      beforeEach(async () => (result = scanner.search(text)));

      return it("does not find any variables", async () => assert.equal(result, undefined));
    });

    withScannerForTextEditor("variables-in-conditions.scss", function () {
      beforeEach(async function () {
        result = null;
        const doSearch = () =>
          (result = scanner.search(text, result != null ? result.lastIndex : undefined));

        doSearch();
        return doSearch();
      });

      return it("does not find the variable in the if clause", async () =>
        assert.equal(result, undefined));
    });

    withScannerForTextEditor("variables-after-mixins.scss", function () {
      beforeEach(async function () {
        result = null;
        const doSearch = () =>
          (result = scanner.search(text, result != null ? result.lastIndex : undefined));

        return doSearch();
      });

      return it("finds the variable after the mixin", async () =>
        assert.notEqual(result, undefined));
    });

    withScannerForTextEditor("variables-from-other-process.less", function () {
      beforeEach(async function () {
        result = null;
        const doSearch = () =>
          (result = scanner.search(text, result != null ? result.lastIndex : undefined));

        return doSearch();
      });

      return it("finds the variable with an interpolation tag", async () =>
        assert.notEqual(result, undefined));
    });

    return withScannerForTextEditor("crlf.styl", function () {
      beforeEach(async function () {
        result = null;
        const doSearch = () =>
          (result = scanner.search(text, result != null ? result.lastIndex : undefined));

        doSearch();
        return doSearch();
      });

      return it("finds all the variables even with crlf mode", async () =>
        assert.notEqual(result, undefined));
    });
  });
});
