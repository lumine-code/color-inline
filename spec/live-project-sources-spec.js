const path = require("node:path");
const { TextBuffer } = require("lumine");
const { registerViewProvider } = require("./helpers/view-provider");

describe("live color project sources", () => {
  let project, editors, grammar, file;

  beforeEach(async () => {
    jasmine.useRealClock();
    await lumine.packages.activatePackage("language-css");
    grammar = lumine.grammars.grammarForScopeName("source.css");
    lumine.project.setPaths([]);
    lumine.config.set("color-inline.sourceNames", ["*.css"]);
    registerViewProvider();
    const ColorProject = require("../lib/color-project");
    project = new ColorProject();
    await project.initialize();
    spyOn(lumine.project, "contains").and.returnValue(true);
    file = path.join(lumine.getConfigDirPath(), "live-color-source.css");
    project.paths = [file];
    editors = [];
  });

  afterEach(() => {
    project?.destroy();
    for (const editor of editors ?? []) editor.destroy();
    lumine.config.unset("color-inline.sourceNames");
  });

  function source(text) {
    return new TextBuffer({ text, filePath: file });
  }

  async function open(buffer) {
    lumine.grammars.assignGrammar(buffer, grammar);
    const editor = lumine.workspace.buildTextEditor({ buffer });
    editors.push(editor);
    lumine.workspace.getActivePane().addItem(editor);
    await editor.whenGrammarSettled();
    const colors = project.colorBufferForEditor(editor);
    await colors.variablesAvailable();
    return colors;
  }

  const namesAt = (filePath) => project.getVariablesForPath(filePath).map(({ name }) => name);

  it("uses the exact path index and still finds an explicitly created detached color buffer", async () => {
    const openColors = await open(source(":root { --open: #123; }"));
    const detachedPath = path.join(lumine.getConfigDirPath(), "detached-color-source.css");
    const detachedBuffer = new TextBuffer({ filePath: detachedPath });
    lumine.grammars.assignGrammar(detachedBuffer, grammar);
    const detachedEditor = lumine.workspace.buildTextEditor({ buffer: detachedBuffer });
    editors.push(detachedEditor);
    const detached = project.colorBufferForEditor(detachedEditor);
    const lookup = spyOn(lumine.workspace, "getTextEditorsForPath").and.callThrough();

    expect(project.colorBufferForPath(file)).toBe(openColors);
    const [lookedUp, options] = lookup.calls.mostRecent().args;
    expect(lookedUp).toBe(file);
    expect(options.exact).toBeTrue();
    const alternateSpelling = `${path.dirname(file)}${path.sep}.${path.sep}${path.basename(file)}`;
    expect(project.colorBufferForPath(alternateSpelling)).toBeUndefined();
    expect(project.colorBufferForPath(detachedPath)).toBe(detached);
    detachedEditor.destroy();
    expect(project.colorBufferForPath(detachedPath)).toBeUndefined();
  });

  it("retries a closed scan in a split of the same buffer even when another document has its path", async () => {
    const buffer = source(":root { --shared: #123; }");
    const first = await open(buffer);
    const split = await open(buffer);
    const other = await open(source(":root { --different: #456; }"));
    const lookup = spyOn(lumine.workspace, "getTextEditorsForBuffer").and.callThrough();
    const differentScan = spyOn(other, "scanBufferForVariables").and.callThrough();
    let release;
    spyOn(first, "scanBufferForVariables").and.callFake(
      () => new Promise((resolve) => (release = resolve)),
    );

    const pending = project.reloadVariablesForPath(file, first);
    try {
      await conditionPromise(() => release != null);
      first.editor.destroy();
      release(null);
      await pending;
      expect(lookup.calls.mostRecent().args[0]).toBe(buffer);
      expect(namesAt(file)).toEqual(["var(--shared)"]);
      expect(split.editor.isDestroyed()).toBeFalse();
      expect(differentScan).not.toHaveBeenCalled();
    } finally {
      release?.(null);
    }
  });

  it("scans a shared buffer once and keeps its variables until the last split closes", async () => {
    const buffer = source(":root { --first: #123; }");
    const observe = spyOn(project, "observeBufferAnalysis").and.callThrough();
    const first = await open(buffer);
    const second = await open(buffer);
    expect(observe).toHaveBeenCalledTimes(1);
    const [observed, getEditor, getEditors] = observe.calls.first().args;
    expect(observed).toBe(buffer);
    expect(typeof getEditor).toBe("function");
    expect(typeof getEditors).toBe("function");
    expect(second.editor.getBuffer()).toBe(first.editor.getBuffer());
    const firstScan = spyOn(first, "scanBufferForVariables").and.callThrough();
    const secondScan = spyOn(second, "scanBufferForVariables").and.callThrough();
    buffer.setText(":root { --edited: #456; }");

    const update = project.reloadVariablesForPath(file, first);
    expect(project.reloadVariablesForPath(file, second)).toBe(update);
    await update;
    expect(project.reloadVariablesForPath(file, second)).toBe(update);
    expect(firstScan).toHaveBeenCalledTimes(1);
    expect(secondScan).not.toHaveBeenCalled();
    expect(namesAt(file)).toEqual(["var(--edited)"]);

    const unrelated = path.join(lumine.getConfigDirPath(), "unrelated-color-source.css");
    project.appendPath(unrelated);
    const snapshot = project.variables.serialize().content;
    snapshot.preEvaluated = true;
    snapshot.paths = [file, unrelated];
    const disk = spyOn(project, "loadVariablesForPaths").and.callFake((paths) =>
      Promise.resolve(paths.includes(unrelated) ? snapshot : []),
    );
    await project.reloadVariablesForPath(unrelated);
    disk.calls.reset();

    first.editor.destroy();
    expect(namesAt(file)).toEqual(["var(--edited)"]);
    second.editor.destroy();
    expect(namesAt(file)).toEqual([]);
    await conditionPromise(() => disk.calls.count() === 1);
    expect(disk).toHaveBeenCalledOnceWith([file]);
  });

  it("keeps independent documents at the same path distinct and restores the remaining source", async () => {
    const first = await open(source(":root { --first: #123; }"));
    const second = await open(source(":root { --second: #456; }"));
    expect(first.editor.getBuffer()).not.toBe(second.editor.getBuffer());
    const firstScan = spyOn(first, "scanBufferForVariables").and.callThrough();
    const secondScan = spyOn(second, "scanBufferForVariables").and.callThrough();

    await project.reloadVariablesForPath(file, first);
    expect(namesAt(file)).toEqual(["var(--first)"]);
    await project.reloadVariablesForPath(file, second);
    expect(namesAt(file)).toEqual(["var(--second)"]);
    expect(firstScan).toHaveBeenCalledTimes(1);
    expect(secondScan).toHaveBeenCalledTimes(1);

    second.editor.destroy();
    await conditionPromise(() => namesAt(file).includes("var(--first)"));
    expect(namesAt(file)).toEqual(["var(--first)"]);
    expect(firstScan).toHaveBeenCalledTimes(2);

    const disabled = await open(source(":root { --disabled: #789; }"));
    disabled.editor.setGrammar(lumine.grammars.nullGrammar);
    expect(project.isPathAnalysisDisabled(file)).toBeFalse();
    expect(namesAt(file)).toEqual(["var(--first)"]);
  });

  it("can index the same revision when a previously unsaved path is registered", async () => {
    project.paths = [];
    const colors = await open(source(":root { --new: #123; }"));
    const pending = project.reloadVariablesForPath(file, colors);
    await pending;
    expect(namesAt(file)).toEqual([]);

    project.appendPath(file);
    expect(namesAt(file)).toEqual([]);
    const registered = project.reloadVariablesForPath(file, colors);
    expect(registered).not.toBe(pending);
    await registered;
    expect(namesAt(file)).toEqual(["var(--new)"]);
  });

  it("retires an old path before an in-flight variable scan can republish it", async () => {
    const buffer = source(":root { --first: #123; }");
    const colors = await open(buffer);
    await project.reloadVariablesForPath(file, colors);
    const stale = await colors.scanBufferForVariables();
    const scan = colors.scanBufferForVariables.bind(colors);
    let release;
    spyOn(colors, "scanBufferForVariables").and.callFake(() =>
      buffer.getPath() === file ? new Promise((resolve) => (release = resolve)) : scan(),
    );
    buffer.setText(":root { --renamed: #456; }");
    const pending = project.reloadVariablesForPath(file, colors);
    await conditionPromise(() => release != null);
    const target = path.join(lumine.getConfigDirPath(), "renamed-color-source.css");
    const load = project.loadVariablesForPaths.bind(project);
    spyOn(project, "loadVariablesForPaths").and.callFake((paths) =>
      paths.includes(file) ? Promise.resolve([]) : load(paths),
    );
    try {
      buffer.setPath(target);
      expect(namesAt(file)).toEqual([]);
      release(stale);
      expect(await pending).toBeNull();
      await project.reloadVariablesForPath(target, colors);
      expect(project.getPaths().filter((filePath) => filePath === target)).toEqual([target]);
      expect(namesAt(file)).toEqual([]);
      expect(namesAt(target)).toEqual(["var(--renamed)"]);
    } finally {
      release?.(null);
    }
  });
});
