const { checkColor } = require("../../spec/helpers/matchers");
const { describe, beforeEach, it, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const ColorScanner = require("../../lib/buffers/color-scanner");
const ColorContext = require("../../lib/colors/color-context");
const registry = require("../../lib/colors/color-expressions");

describe("ColorScanner line tracking", function () {
  // Processing fixtures use a real grammar; None deliberately disables this package.
  beforeEach(async () => {
    await lumine.packages.activatePackage("language-text");
  });

  let scanner;

  beforeEach(function () {
    scanner = new ColorScanner({ context: new ColorContext({ registry }) });
  });

  it("tracks mixed line endings and searches that restart or change text", function () {
    const text = "color: #fff;\r\ncolor: #000;\rcolor: #abc;\ncolor: #def;";
    let result = scanner.search(text, "css");
    assert.equal(result.line, 0);
    result = scanner.search(text, "css", result.lastIndex);
    assert.equal(result.line, 1);
    result = scanner.search(text, "css", result.lastIndex);
    assert.equal(result.line, 2);
    result = scanner.search(text, "css", result.lastIndex);
    assert.equal(result.line, 3);
    assert.equal(scanner.search(text, "css", 0).line, 0);
    assert.equal(scanner.search("\n\n#fff", "css").line, 2);
  });

  it("counts each text character at most twice across successive matches", function (t) {
    const text = new String("color: #fff;\r\n".repeat(1000));
    const characters = t.mock.method(text, "charCodeAt");
    let start = 0;
    let result;
    let count = 0;
    while ((result = scanner.search(text, "css", start))) {
      assert.equal(result.line, count++);
      start = result.lastIndex;
    }
    assert.equal(count, 1000);
    assert.ok(characters.mock.callCount() < text.length * 2);
  });

  it("reuses the scope regexp and refreshes it when the registry changes", function () {
    const ExpressionsRegistry = require("../../lib/expressions-registry");
    const ColorExpression = require("../../lib/color-expression");
    const expressions = new ExpressionsRegistry(ColorExpression);
    expressions.addExpressions(registry.getExpressions());
    scanner = new ColorScanner({ context: new ColorContext({ registry: expressions }) });
    const first = scanner.getRegExpForScope("css");
    assert.equal(scanner.getRegExpForScope("css"), first);
    expressions.createExpression("test:color", "custom-color", ["css"], function () {
      this.hex = "ff0000";
    });
    assert.notEqual(scanner.getRegExpForScope("css"), first);
    assert.equal(scanner.search("custom-color", "css").color.hex, "ff0000");
    expressions.removeExpression("test:color");
    assert.equal(scanner.search("custom-color", "css"), undefined);
    expressions.createExpression("test:empty-color", "(?=custom-color)", ["css"], function () {
      this.hex = "ff0000";
    });
    assert.equal(scanner.search("custom-color", "css"), undefined);
    expressions.removeExpression("test:empty-color");
    expressions.dispose();
  });

  it("rejects malformed functions with long whitespace runs promptly", function () {
    const spaces = " ".repeat(20000);
    const started = Date.now();
    for (const prefix of ["rgb(", "rgba(", "darken(", "darken(a", "multiply(a"]) {
      assert.equal(scanner.search(`${prefix}${spaces}!`, "css"), undefined);
      assert.equal(scanner.search(`${prefix}${spaces}!)`, "css"), undefined);
    }
    // Previously just darken( followed by 3000 spaces stalled for seconds.
    assert.ok(Date.now() - started < 1000);
  });
});

describe("ColorScanner", function () {
  // Processing fixtures use a real grammar; None deliberately disables this package.
  beforeEach(async () => {
    await lumine.packages.activatePackage("language-text");
  });

  let scanner, editor, text, result, _lastIndex;

  const withScannerForString = (string, block) =>
    describe(`with '${string.replace(/#/g, "+")}'`, function () {
      beforeEach(async function () {
        text = string;
        const context = new ColorContext({ registry });
        return (scanner = new ColorScanner({ context }));
      });

      afterEach(async () => (scanner = null));

      return block();
    });

  const withTextEditor = (fixture, block) =>
    describe(`with ${fixture} buffer`, function () {
      beforeEach(async function () {
        await lumine.workspace.open(fixture);
        editor = lumine.workspace.getActiveTextEditor();
        text = editor.getText();
      });

      afterEach(async () => (editor = null));

      return block();
    });

  const withScannerForTextEditor = (fixture, block) =>
    withTextEditor(fixture, function () {
      beforeEach(async function () {
        const context = new ColorContext({ registry });
        return (scanner = new ColorScanner({ context }));
      });

      afterEach(async () => (scanner = null));

      return block();
    });

  return describe("::search", function () {
    withScannerForTextEditor("html-entities.html", function () {
      beforeEach(async () => (result = scanner.search(text, "html")));

      return it("returns nothing", async () => assert.equal(result, undefined));
    });

    withScannerForTextEditor("css-color-with-prefix.less", function () {
      beforeEach(async () => (result = scanner.search(text, "less")));

      return it("returns nothing", async () => assert.equal(result, undefined));
    });

    withScannerForTextEditor("four-variables.styl", function () {
      beforeEach(async () => (result = scanner.search(text, "styl")));

      it("returns the first buffer color match", async () => assert.notEqual(result, undefined));

      describe("the resulting buffer color", function () {
        it("has a text range", async () => assert.deepEqual(result.range, [13, 17]));

        it("has a color", async () => checkColor(result.color, "#ffffff"));

        it("stores the matched text", async () => assert.deepEqual(result.match, "#fff"));

        it("stores the last index", async () => assert.deepEqual(result.lastIndex, 17));

        return it("stores match line", async () => assert.deepEqual(result.line, 0));
      });

      return describe("successive searches", function () {
        it("returns a buffer color for each match and then undefined", async function () {
          const doSearch = () => (result = scanner.search(text, "styl", result.lastIndex));

          assert.notEqual(doSearch(), undefined);
          assert.notEqual(doSearch(), undefined);
          assert.notEqual(doSearch(), undefined);
          return assert.equal(doSearch(), undefined);
        });

        return it("stores the line of successive matches", async function () {
          const doSearch = () => (result = scanner.search(text, "styl", result.lastIndex));

          assert.deepEqual(doSearch().line, 2);
          assert.deepEqual(doSearch().line, 4);
          return assert.deepEqual(doSearch().line, 6);
        });
      });
    });

    withScannerForTextEditor("class-after-color.sass", function () {
      beforeEach(async () => (result = scanner.search(text, "sass")));

      it("returns the first buffer color match", async () => assert.notEqual(result, undefined));

      return describe("the resulting buffer color", function () {
        it("has a text range", async () => assert.deepEqual(result.range, [15, 20]));

        return it("has a color", async () => checkColor(result.color, "#ffffff"));
      });
    });

    withScannerForTextEditor("project/styles/variables.styl", function () {
      beforeEach(async () => (result = scanner.search(text, "styl")));

      it("returns the first buffer color match", async () => assert.notEqual(result, undefined));

      return describe("the resulting buffer color", function () {
        it("has a text range", async () => assert.deepEqual(result.range, [18, 25]));

        return it("has a color", async () => checkColor(result.color, "#BF616A"));
      });
    });

    withScannerForTextEditor("crlf.styl", function () {
      beforeEach(async () => (result = scanner.search(text, "styl")));

      it("returns the first buffer color match", async () => assert.notEqual(result, undefined));

      describe("the resulting buffer color", function () {
        it("has a text range", async () => assert.deepEqual(result.range, [7, 11]));

        return it("has a color", async () => checkColor(result.color, "#ffffff"));
      });

      return it("finds the second color", async function () {
        const doSearch = () => (result = scanner.search(text, "styl", result.lastIndex));

        doSearch();

        return assert.notEqual(result.color, undefined);
      });
    });

    withScannerForTextEditor("color-in-tag-content.html", () =>
      it("finds both colors", async function () {
        result = { lastIndex: 0 };
        const doSearch = () => (result = scanner.search(text, "css", result.lastIndex));

        assert.notEqual(doSearch(), undefined);
        assert.notEqual(doSearch(), undefined);
        return assert.equal(doSearch(), undefined);
      }),
    );

    withScannerForString("#add-something {}, #acedbe-foo {}, #acedbeef-foo {}", () =>
      it("does not find any matches", async function () {
        result = { lastIndex: 0 };
        const doSearch = () => (result = scanner.search(text, "css", result.lastIndex));

        return assert.equal(doSearch(), undefined);
      }),
    );

    return withScannerForString("#add_something {}, #acedbe_foo {}, #acedbeef_foo {}", () =>
      it("does not find any matches", async function () {
        result = { lastIndex: 0 };
        const doSearch = () => (result = scanner.search(text, "css", result.lastIndex));

        return assert.equal(doSearch(), undefined);
      }),
    );
  });
});
