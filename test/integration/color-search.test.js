const { describe, beforeEach, it } = require("node:test");
const assert = require("node:assert/strict");
const { registerViewProvider } = require("../../spec/helpers/view-provider");

describe("ColorSearch", function () {
  let search, colors, project;

  beforeEach(async function () {
    registerViewProvider();
    lumine.config.set("color-inline.delayBeforeScan", 0);
    lumine.config.set("color-inline.sourceNames", ["**/*.styl", "**/*.less"]);
    lumine.config.set("color-inline.extendedSearchNames", ["**/*.css"]);
    lumine.config.set("color-inline.ignoredNames", ["project/vendor/**"]);

    await lumine.packages.activatePackage("color-inline").then(function (pkg) {
      colors = pkg.mainModule;
      return (project = colors.getProject());
    });

    await project.initialize();
  });

  return describe("when created with basic options", function () {
    beforeEach(async () => (search = project.findAllColors()));

    it("dispatches a did-complete-search when finalizing its search", async function (t) {
      const spy = t.mock.fn();
      search.onDidCompleteSearch(spy);
      search.search();
      await conditionPromise(() => spy.mock.callCount() > 0);
      assert.deepEqual(spy.mock.calls[0].arguments[0].length, 26);
    });

    return it("dispatches a did-find-matches event for every file", async function (t) {
      const completeSpy = t.mock.fn();
      const findSpy = t.mock.fn();
      search.onDidCompleteSearch(completeSpy);
      search.onDidFindMatches(findSpy);
      search.search();
      await conditionPromise(() => completeSpy.mock.callCount() > 0);
      assert.deepEqual(findSpy.mock.callCount(), 7);
      assert.deepEqual(findSpy.mock.calls[0].arguments[0].matches.length, 3);
    });
  });
});
