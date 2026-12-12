describe("Color Inline context availability cost", () => {
  // Processing fixtures use a real grammar; None deliberately disables this package.
  beforeEach(async () => {
    await lumine.packages.activatePackage("language-text");
  });

  let main, fragment;
  beforeEach(async () => {
    jasmine.attachToDOM(lumine.workspace.getElement());
    main = (await lumine.packages.activatePackage("color-inline")).mainModule;
    fragment = lumine.workspace.buildTextEditor();
    lumine.workspace.getElement().appendChild(fragment.element);
  });
  afterEach(async () => {
    fragment.destroy();
    await lumine.packages.deactivatePackage("color-inline");
  });
  it("does not initialize a project to decide whether an unobserved editor has a color menu", () => {
    const ensure = spyOn(main, "getProject").and.callThrough();
    expect(
      main.shouldDisplayContextMenu({ target: fragment.element, clientX: 1, clientY: 1 }),
    ).toBe(false);
    expect(ensure).not.toHaveBeenCalled();
  });

  it("reads just the variable suffix when its boundary is known and keeps longer names intact", () => {
    const provider = main.provideAutocomplete();
    const read = spyOn(fragment, "getTextInRange").and.callThrough();
    const prefix = (line) => {
      fragment.setText(line);
      read.calls.reset();
      return provider.getPrefix(fragment, fragment.getBuffer().getEndPosition());
    };
    expect(prefix("a".repeat(3000) + ": @brand-color")).toBe("@brand-color");
    expect(read).toHaveBeenCalledTimes(1);
    expect(read.calls.first().args[0][0][1]).toBeGreaterThan(2900);
    for (const name of ["$" + "x".repeat(64), "@" + "y".repeat(256), "a".repeat(4096)])
      expect(prefix(name)).toBe(name);
    lumine.config.set("color-inline.autocompleteSuggestionsFromValue", true);
    expect(prefix("border: rgb(1," + " ".repeat(100))).toBe("rgb(1," + " ".repeat(100));
  });

  it("declines over-budget and cancelled requests before reading the line or starting a project", () => {
    const provider = main.provideAutocomplete();
    const ensure = spyOn(main, "getProject").and.callThrough();
    fragment.setText("x".repeat(4097));
    const read = spyOn(fragment, "getTextInRange").and.callThrough();
    provider.getSuggestions({
      editor: fragment,
      bufferPosition: fragment.getBuffer().getEndPosition(),
    });
    provider.getSuggestions({
      editor: fragment,
      bufferPosition: { row: 0, column: 8 },
      signal: AbortSignal.abort(),
    });
    expect(read).not.toHaveBeenCalled();
    expect(ensure).not.toHaveBeenCalled();
  });
});
