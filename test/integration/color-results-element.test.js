const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const { registerViewProvider } = require("../../spec/helpers/view-provider");
const { click } = require("../../spec/helpers/events");

describe("ColorResultsElement", function () {
  let search, resultsElement, colors, project, completeSpy, _findSpy;

  beforeEach(async function (t) {
    registerViewProvider();
    lumine.config.set("color-inline.delayBeforeScan", 0);
    lumine.config.set("color-inline.sourceNames", ["**/*.styl", "**/*.less"]);
    lumine.config.set("core.ignoredNames", []);

    await lumine.packages.activatePackage("color-inline").then(function (pkg) {
      colors = pkg.mainModule;
      return (project = colors.getProject());
    });

    await project.initialize();

    search = project.findAllColors();
    t.mock.method(search, "search");
    completeSpy = t.mock.fn();
    search.onDidCompleteSearch(completeSpy);

    resultsElement = lumine.views.getView(search);

    globalThis.attachToDOM(resultsElement);
  });

  afterEach(async () => await conditionPromise(() => completeSpy.mock.callCount() > 0));

  it("is associated with ColorSearch model", async () =>
    assert.notEqual(resultsElement, undefined));

  it("starts the search", async () => assert.ok(search.search.mock.callCount() > 0));

  return describe("when matches are found", function () {
    beforeEach(async () => await conditionPromise(() => completeSpy.mock.callCount() > 0));

    it("groups results by files", async function () {
      const fileResults = resultsElement.querySelectorAll(".list-nested-item");

      // The shared ignored-name semantics exclude descendants of an ignored
      // directory as well as the directory row itself.
      assert.deepEqual(fileResults.length, 7);

      return assert.deepEqual(fileResults[0].querySelectorAll("li.list-item").length, 3);
    });

    describe("when a file item is clicked", function () {
      let fileItem;
      beforeEach(async function () {
        registerViewProvider();
        fileItem = resultsElement.querySelector(".list-nested-item > .list-item");
        return click(fileItem);
      });

      return it("collapses the file matches", async () =>
        assert.ok(
          resultsElement.querySelector(".list-nested-item.collapsed") instanceof HTMLElement,
        ));
    });

    return describe("when a matches item is clicked", function () {
      let matchItem, spy;
      beforeEach(async function (t) {
        registerViewProvider();
        spy = t.mock.fn();

        lumine.workspace.onDidAddTextEditor(spy);
        matchItem = resultsElement.querySelector(".search-result.list-item");
        click(matchItem);

        await conditionPromise(() => spy.mock.callCount() > 0);
      });

      return it("opens the file", async function () {
        assert.ok(spy.mock.callCount() > 0);
        const { textEditor } = spy.mock.calls[0].arguments[0];
        return assert.deepEqual(textEditor.getSelectedBufferRange().serialize(), [
          [1, 13],
          [1, 23],
        ]);
      });
    });
  });
});
