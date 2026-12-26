const { describe, beforeEach, it, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const { isDeepStrictEqual } = require("node:util");
const ColorContext = require("../../lib/color-context");
const registry = require("../../lib/color-expressions");

describe("Audit of existing color expression output", () => {
  // Processing fixtures use a real grammar; None deliberately disables this package.
  beforeEach(async () => {
    await lumine.packages.activatePackage("language-text");
  });

  const read = (expression, scope = "css") =>
    new ColorContext({ registry, scope }).readColor(expression);

  it("round trips RGBA hex in the public completion values", () => {
    const color = read("#ff008080");
    assert.deepEqual(color.rgba, [255, 0, 128, 128 / 255]);
    assert.equal(color.hexRGBA, "ff008080");
    assert.equal(color.suggestionValues[0], "#ff008080");
    assert.equal(read("#01020304").hexRGBA, "01020304");
  });

  it("round trips ARGB hex at the existing non CSS expression", () => {
    const color = read("0x80112233", "javascript");
    assert.deepEqual(color.rgba, [17, 34, 51, 128 / 255]);
    assert.equal(color.hexARGB, "80112233");
    assert.equal(read("0x01112233", "javascript").hexARGB, "01112233");
  });

  it("evaluates an existing HWB expression at full black", () => {
    const color = read("hwb(210,0%,100%)");
    assert.notEqual(color, undefined);
    assert.deepEqual(color.rgba, [0, 0, 0, 1]);
    assert.equal(color.isValid(), true);
  });

  it("preserves the other components in a supported Stylus component function", () => {
    assert.deepEqual(read("red(rgba(10,20,30,0.5),50)", "stylus").rgba, [50, 20, 30, 0.5]);
    assert.deepEqual(read("green(rgba(10,20,30,0.5),50)", "stylus").rgba, [10, 50, 30, 0.5]);
  });
});

describe("Audit of native color search results", () => {
  // Processing fixtures use a real grammar; None deliberately disables this package.
  beforeEach(async () => {
    await lumine.packages.activatePackage("language-text");
  });

  let view;
  afterEach(() => {
    view?.subscriptions.dispose();
    view?.remove();
  });

  it("renders an empty result without passing markup to appendChild", () => {
    const Results = require("../../lib/color-results-element");
    view = new Results();
    assert.doesNotThrow(() => view.searchComplete());
    assert.ok(view.querySelector(".no-results-overlay")?.textContent.includes("No Results"));
  });

  it("keeps source text literal and opens the original ampersand path from a result", async (t) => {
    const Results = require("../../lib/color-results-element");
    view = new Results();
    const filePath = require("path").join(lumine.getConfigDirPath(), "a&copy;.css");
    const lineText = '<i data-audit-injected="yes">red</i> #ff0000';
    const editor = lumine.workspace.buildTextEditor();
    editor.setText(lineText);
    const open = t.mock.method(
      lumine.workspace,
      "open",
      ((value) => () => {
        return value;
      })(Promise.resolve(editor)),
    );
    const context = new ColorContext({ registry, scope: "css" });
    const start = lineText.indexOf("#");
    try {
      view.addFileResult({
        filePath,
        matches: [
          {
            color: context.readColor("#ff0000"),
            matchText: "#ff0000",
            lineText,
            lineTextOffset: 0,
            range: [
              [0, start],
              [0, start + 7],
            ],
          },
        ],
      });
      assert.equal(view.querySelector("[data-audit-injected]"), null);
      assert.ok(view.querySelector(".preview").textContent.includes(lineText));
      view.querySelector(".search-result").click();
      await Promise.resolve();
      assert.ok(open.mock.calls.some((call) => isDeepStrictEqual(call.arguments, [filePath])));
      assert.equal(editor.getSelectedText(), "#ff0000");
    } finally {
      editor.destroy();
    }
  });
});
