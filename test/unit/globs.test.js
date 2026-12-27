const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { compile, compileForPathOrAncestor, matchesAny } = require("../../lib/project/globs");

describe("globs", () => {
  describe("compile()", () => {
    it("matches a basename pattern anywhere in the tree", () => {
      const matches = compile(["*.less"]);
      assert.equal(matches("styles/variables.less"), true);
      assert.equal(matches("variables.less"), true);
      assert.equal(matches("variables.css"), false);
    });

    it("matches Windows-separated paths", () => {
      const matches = compile(["**/vendor/**"]);
      assert.equal(matches(["src", "vendor", "a.less"].join(require("path").sep)), true);
    });

    it("skips invalid patterns without abandoning the rest", (t) => {
      t.mock.method(console, "warn", () => {});
      const matches = compile(["[", "*.less"]);
      assert.equal(matches("a.less"), true);
    });
  });

  describe("compileForPathOrAncestor()", () => {
    it("ignores a file because an ancestor directory matches", () => {
      const isIgnored = compileForPathOrAncestor(["**/vendor"]);
      assert.equal(isIgnored("src/vendor/css/variables.less"), true);
      assert.equal(isIgnored("src/lib/variables.less"), false);
    });

    it("returns false for an undefined path, as an untitled editor has none", () => {
      const isIgnored = compileForPathOrAncestor(["**/vendor"]);
      assert.equal(isIgnored(undefined), false);
      assert.equal(isIgnored(null), false);
      assert.equal(isIgnored(""), false);
    });
  });

  describe("matchesAny()", () => {
    it("returns false for an empty value or pattern list", () => {
      assert.equal(matchesAny(undefined, ["*.less"]), false);
      assert.equal(matchesAny("a.less", []), false);
    });

    it("matches against any pattern in the list", () => {
      assert.equal(matchesAny("a.styl", ["*.less", "*.styl"]), true);
    });
  });
});
