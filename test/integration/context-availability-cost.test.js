const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
describe("Color Inline context availability cost", () => {
  // Processing fixtures use a real grammar; None deliberately disables this package.
  beforeEach(async () => {
    await lumine.packages.activatePackage("language-text");
  });

  let main, fragment;
  beforeEach(async () => {
    globalThis.attachToDOM(lumine.workspace.getElement());
    main = (await lumine.packages.activatePackage("color-inline")).mainModule;
    fragment = lumine.workspace.buildTextEditor();
    lumine.workspace.getElement().appendChild(fragment.element);
  });
  afterEach(async () => {
    fragment.destroy();
    await lumine.packages.deactivatePackage("color-inline");
  });
  it("does not initialize a project to decide whether an unobserved editor has a color menu", (t) => {
    const ensure = t.mock.method(main, "getProject");
    assert.equal(
      main.shouldDisplayContextMenu({ target: fragment.element, clientX: 1, clientY: 1 }),
      false,
    );
    assert.equal(ensure.mock.callCount(), 0);
  });

  it("reads just the variable suffix when its boundary is known and keeps longer names intact", (t) => {
    const provider = main.provideAutocomplete();
    const read = t.mock.method(fragment, "getTextInRange");
    const prefix = (line) => {
      fragment.setText(line);
      read.mock.resetCalls();
      return provider.getPrefix(fragment, fragment.getBuffer().getEndPosition());
    };
    assert.equal(prefix("a".repeat(3000) + ": @brand-color"), "@brand-color");
    assert.equal(read.mock.callCount(), 1);
    assert.ok(read.mock.calls.at(0).arguments[0][0][1] > 2900);
    for (const name of ["$" + "x".repeat(64), "@" + "y".repeat(256), "a".repeat(4096)])
      assert.equal(prefix(name), name);
    lumine.config.set("color-inline.autocompleteSuggestionsFromValue", true);
    assert.equal(prefix("border: rgb(1," + " ".repeat(100)), "rgb(1," + " ".repeat(100));
  });

  it("declines over-budget and cancelled requests before reading the line or starting a project", (t) => {
    const provider = main.provideAutocomplete();
    const ensure = t.mock.method(main, "getProject");
    fragment.setText("x".repeat(4097));
    const read = t.mock.method(fragment, "getTextInRange");
    provider.getSuggestions({
      editor: fragment,
      bufferPosition: fragment.getBuffer().getEndPosition(),
    });
    provider.getSuggestions({
      editor: fragment,
      bufferPosition: { row: 0, column: 8 },
      signal: AbortSignal.abort(),
    });
    assert.equal(read.mock.callCount(), 0);
    assert.equal(ensure.mock.callCount(), 0);
  });
});
