const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { TextBuffer } = require("lumine");
const { registerViewProvider } = require("../../spec/helpers/view-provider");

describe("live color project sources", () => {
  let project, editors, grammar, file;

  beforeEach(async (t) => {
    await lumine.packages.activatePackage("language-css");
    grammar = lumine.grammars.grammarForScopeName("source.css");
    lumine.project.setPaths([]);
    lumine.config.set("color-inline.sourceNames", ["*.css"]);
    registerViewProvider();
    const ColorProject = require("../../lib/project/color-project");
    project = new ColorProject();
    await project.initialize();
    t.mock.method(lumine.project, "contains", () => true);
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

  it("keeps local color evaluation out of the published project registry", async (t) => {
    const colors = await open(source(":root { --ink: #123; } body { color: var(--ink); }"));
    await project.reloadVariablesForPath(file, colors);
    assert.deepEqual(namesAt(file), ["var(--ink)"]);
    const declarations = await colors.scanBufferForVariables();
    assert.ok(declarations.length);
    const registry = project.getColorExpressionsRegistry();
    const variable = "color-inline:variables";
    const original = registry.getExpression(variable);
    assert.ok(original);
    const updated = [];
    const subscription = registry.onDidUpdateExpressions(({ name }) => updated.push(name));
    t.after(() => subscription.dispose());
    const results = await colors.scanBufferForColors({ variables: declarations });
    assert.ok(results.length > 0);
    assert.equal(registry.getExpression(variable), original);
    assert.ok(!updated.includes(variable));
  });

  it("uses the exact path index and still finds an explicitly created detached color buffer", async (t) => {
    const openColors = await open(source(":root { --open: #123; }"));
    const detachedPath = path.join(lumine.getConfigDirPath(), "detached-color-source.css");
    const detachedBuffer = new TextBuffer({ filePath: detachedPath });
    lumine.grammars.assignGrammar(detachedBuffer, grammar);
    const detachedEditor = lumine.workspace.buildTextEditor({ buffer: detachedBuffer });
    editors.push(detachedEditor);
    const detached = project.colorBufferForEditor(detachedEditor);
    const lookup = t.mock.method(lumine.workspace, "getTextEditorsForPath");

    assert.equal(project.colorBufferForPath(file), openColors);
    const [lookedUp, options] = lookup.mock.calls.at(-1).arguments;
    assert.equal(lookedUp, file);
    assert.equal(options.exact, true);
    const alternateSpelling = `${path.dirname(file)}${path.sep}.${path.sep}${path.basename(file)}`;
    assert.equal(project.colorBufferForPath(alternateSpelling), undefined);
    assert.equal(project.colorBufferForPath(detachedPath), detached);
    detachedEditor.destroy();
    assert.equal(project.colorBufferForPath(detachedPath), undefined);
  });

  it("retries a closed scan in a split of the same buffer even when another document has its path", async (t) => {
    const buffer = source(":root { --shared: #123; }");
    const first = await open(buffer);
    const split = await open(buffer);
    const other = await open(source(":root { --different: #456; }"));
    const lookup = t.mock.method(lumine.workspace, "getTextEditorsForBuffer");
    const differentScan = t.mock.method(other, "scanBufferForVariables");
    let release;
    t.mock.method(
      first,
      "scanBufferForVariables",
      () => new Promise((resolve) => (release = resolve)),
    );

    const pending = project.reloadVariablesForPath(file, first);
    try {
      await conditionPromise(() => release != null);
      first.editor.destroy();
      release(null);
      await pending;
      assert.equal(lookup.mock.calls.at(-1).arguments[0], buffer);
      assert.deepEqual(namesAt(file), ["var(--shared)"]);
      assert.equal(split.editor.isDestroyed(), false);
      assert.equal(differentScan.mock.callCount(), 0);
    } finally {
      release?.(null);
    }
  });

  it("scans a shared buffer once and keeps its variables until the last split closes", async (t) => {
    const buffer = source(":root { --first: #123; }");
    const observe = t.mock.method(project, "observeBufferAnalysis");
    const first = await open(buffer);
    const second = await open(buffer);
    assert.equal(observe.mock.callCount(), 1);
    const [observed, getEditor, getEditors] = observe.mock.calls.at(0).arguments;
    assert.equal(observed, buffer);
    assert.equal(typeof getEditor, "function");
    assert.equal(typeof getEditors, "function");
    assert.equal(second.editor.getBuffer(), first.editor.getBuffer());
    const firstScan = t.mock.method(first, "scanBufferForVariables");
    const secondScan = t.mock.method(second, "scanBufferForVariables");
    buffer.setText(":root { --edited: #456; }");

    const update = project.reloadVariablesForPath(file, first);
    assert.equal(project.reloadVariablesForPath(file, second), update);
    await update;
    assert.equal(project.reloadVariablesForPath(file, second), update);
    assert.equal(firstScan.mock.callCount(), 1);
    assert.equal(secondScan.mock.callCount(), 0);
    assert.deepEqual(namesAt(file), ["var(--edited)"]);

    const unrelated = path.join(lumine.getConfigDirPath(), "unrelated-color-source.css");
    project.appendPath(unrelated);
    const snapshot = project.variables.serialize().content;
    snapshot.preEvaluated = true;
    snapshot.paths = [file, unrelated];
    const disk = t.mock.method(project, "loadVariablesForPaths", (paths) =>
      Promise.resolve(paths.includes(unrelated) ? snapshot : []),
    );
    await project.reloadVariablesForPath(unrelated);
    disk.mock.resetCalls();

    first.editor.destroy();
    assert.deepEqual(namesAt(file), ["var(--edited)"]);
    second.editor.destroy();
    assert.deepEqual(namesAt(file), []);
    await conditionPromise(() => disk.mock.callCount() === 1);
    assert.deepEqual(globalThis.callArgs(disk), [[[file]]]);
  });

  it("keeps independent documents at the same path distinct and restores the remaining source", async (t) => {
    const first = await open(source(":root { --first: #123; }"));
    const second = await open(source(":root { --second: #456; }"));
    assert.notEqual(first.editor.getBuffer(), second.editor.getBuffer());
    const firstScan = t.mock.method(first, "scanBufferForVariables");
    const secondScan = t.mock.method(second, "scanBufferForVariables");

    await project.reloadVariablesForPath(file, first);
    assert.deepEqual(namesAt(file), ["var(--first)"]);
    await project.reloadVariablesForPath(file, second);
    assert.deepEqual(namesAt(file), ["var(--second)"]);
    assert.equal(firstScan.mock.callCount(), 1);
    assert.equal(secondScan.mock.callCount(), 1);

    second.editor.destroy();
    await conditionPromise(() => namesAt(file).includes("var(--first)"));
    assert.deepEqual(namesAt(file), ["var(--first)"]);
    assert.equal(firstScan.mock.callCount(), 2);

    const disabled = await open(source(":root { --disabled: #789; }"));
    disabled.editor.setGrammar(lumine.grammars.nullGrammar);
    assert.equal(project.isPathAnalysisDisabled(file), false);
    assert.deepEqual(namesAt(file), ["var(--first)"]);
  });

  it("can index the same revision when a previously unsaved path is registered", async () => {
    project.paths = [];
    const colors = await open(source(":root { --new: #123; }"));
    const pending = project.reloadVariablesForPath(file, colors);
    await pending;
    assert.deepEqual(namesAt(file), []);

    project.appendPath(file);
    assert.deepEqual(namesAt(file), []);
    const registered = project.reloadVariablesForPath(file, colors);
    assert.notEqual(registered, pending);
    await registered;
    assert.deepEqual(namesAt(file), ["var(--new)"]);
  });

  it("retires an old path before an in-flight variable scan can republish it", async (t) => {
    const buffer = source(":root { --first: #123; }");
    const colors = await open(buffer);
    await project.reloadVariablesForPath(file, colors);
    const stale = await colors.scanBufferForVariables();
    const scan = colors.scanBufferForVariables.bind(colors);
    let release;
    t.mock.method(colors, "scanBufferForVariables", () =>
      buffer.getPath() === file ? new Promise((resolve) => (release = resolve)) : scan(),
    );
    buffer.setText(":root { --renamed: #456; }");
    const pending = project.reloadVariablesForPath(file, colors);
    await conditionPromise(() => release != null);
    const target = path.join(lumine.getConfigDirPath(), "renamed-color-source.css");
    const load = project.loadVariablesForPaths.bind(project);
    t.mock.method(project, "loadVariablesForPaths", (paths) =>
      paths.includes(file) ? Promise.resolve([]) : load(paths),
    );
    try {
      buffer.setPath(target);
      assert.deepEqual(namesAt(file), []);
      release(stale);
      assert.equal(await pending, null);
      await project.reloadVariablesForPath(target, colors);
      assert.deepEqual(
        project.getPaths().filter((filePath) => filePath === target),
        [target],
      );
      assert.deepEqual(namesAt(file), []);
      assert.deepEqual(namesAt(target), ["var(--renamed)"]);
    } finally {
      release?.(null);
    }
  });
});
