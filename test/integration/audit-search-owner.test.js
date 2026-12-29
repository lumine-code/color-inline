const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs/promises");
const { setImmediate } = require("node:timers/promises");

describe("Color Inline search result publication ownership", () => {
  // Processing fixtures use a real grammar; None deliberately disables this package.
  beforeEach(async () => {
    await lumine.packages.activatePackage("language-text");
  });

  let main, Results, ColorSearch, project, file, views, models, reads;
  beforeEach(async (t) => {
    lumine.project.setPaths([]);
    main = (await lumine.packages.activatePackage("color-inline")).mainModule;
    project = main.getProject();
    await project.initialize();
    Results = require("../../lib/project/color-results-element");
    ColorSearch = require("../../lib/project/color-search");
    file = path.join(lumine.getConfigDirPath(), "owned-search.css");
    const response = { dirtied: [file] };
    t.mock.method(require("../../lib/scanning/paths-loader"), "loadPaths", async () => response);
    views = [];
    models = [];
    reads = [];
    t.mock.method(fs, "open", async (target) => {
      if (target !== file) throw Error("Unexpected read outside the owned boundary");
      const read = Promise.withResolvers();
      reads.push(read);
      let consumed = false;
      return {
        stat: async () => ({ size: 0 }),
        read: async (buffer) => {
          if (consumed) return { bytesRead: 0 };
          consumed = true;
          const text = await read.promise;
          return { bytesRead: buffer.write(text) };
        },
        close: async () => {},
      };
    });
  });
  afterEach(async () => {
    for (const read of reads) read.resolve("");
    await Promise.allSettled(models.flatMap((model) => model.pendingAuditSearches ?? []));
    for (const view of views) {
      view.destroy();
      view.remove();
    }
    for (const model of models) model.destroy?.();
    await lumine.packages.deactivatePackage("color-inline");
  });
  function createModel(t) {
    const model = new ColorSearch({ project, sourceNames: ["*.css"] });
    const search = model.search.bind(model);
    model.pendingAuditSearches = [];
    t.mock.method(model, "search", () => {
      const promise = search();
      model.pendingAuditSearches.push(promise);
      return promise;
    });
    models.push(model);
    return model;
  }
  function createView() {
    const view = new Results();
    globalThis.attachToDOM(view);
    views.push(view);
    return view;
  }
  async function started(count) {
    for (let attempt = 0; reads.length < count && attempt < 30; attempt++) await setImmediate();
    if (reads.length !== count)
      throw Error("Controlled search did not reach the bounded file reader");
  }

  it("discards an older completion when the same model starts a newer search", async (t) => {
    const model = createModel(t);
    const view = createView();
    const first = view.setModel(model);
    await started(1);
    const second = model.search();
    await started(2);
    reads[1].resolve("#0000ff");
    await second;
    reads[0].resolve("#ff0000");
    await first;
    assert.deepEqual(
      Array.from(view.querySelectorAll(".match"), (item) => item.textContent),
      ["#0000ff"],
    );
    assert.deepEqual(
      model.results.map((match) => match.matchText),
      ["#0000ff"],
    );
  });

  it("unsubscribes the old model when the actual Results view changes models", async (t) => {
    const view = createView();
    const first = view.setModel(createModel(t));
    await started(1);
    const second = view.setModel(createModel(t));
    await started(2);
    reads[1].resolve("#0000ff");
    await second;
    reads[0].resolve("#ff0000");
    await first;
    assert.deepEqual(
      Array.from(view.querySelectorAll(".match"), (item) => item.textContent),
      ["#0000ff"],
    );
    assert.equal(view.files, 1);
  });

  it("retires a read when Core actually closes its results pane item", async (t) => {
    const model = createModel(t);
    const publication = t.mock.fn();
    model.onDidFindMatches(publication);
    await lumine.workspace.open(model);
    const view = lumine.views.getView(model).querySelector("color-inline-color-results");
    views.push(view);
    await started(1);
    const pending = model.pendingAuditSearches[0];
    const pane = lumine.workspace.paneForItem(model);
    await pane.destroyItem(model);
    assert.ok(!pane.getItems().includes(model));
    reads[0].resolve("#ff0000");
    await pending;
    assert.equal(publication.mock.callCount(), 0);
    assert.equal(view.files, 0);
    assert.equal(view.subscriptions.disposed, true);
  });

  it("replaces the native empty overlay when a subsequent live search finds colors", async (t) => {
    const view = createView();
    const model = createModel(t);
    const first = view.setModel(model);
    await started(1);
    reads[0].resolve("");
    await first;
    assert.equal(view.querySelectorAll(".no-results-overlay").length, 1);
    const second = model.search();
    await started(2);
    reads[1].resolve("#0000ff");
    await second;
    assert.equal(view.querySelector(".no-results-overlay"), null);
    assert.equal(view.pane.classList.contains("no-results"), false);
    assert.equal(view.colors, 1);
  });

  it("clears every published row and icon when the current analysis budget retires its matches", async (t) => {
    const model = createModel(t);
    const view = createView();
    const dispose = t.mock.fn();
    t.mock.method(lumine.icons, "applyTo", () => new (require("lumine").Disposable)(dispose));
    const first = view.setModel(model);
    await started(1);
    reads[0].resolve("#ff0000\n#0000ff");
    await first;
    assert.equal(view.colors, 2);
    project.emitter.emit("did-change-document-analysis", { budgetsChanged: true });
    assert.equal(model.results.length, 0);
    assert.equal(view.resultsList.querySelector(".search-result"), null);
    assert.equal(view.files, 0);
    assert.equal(view.colors, 0);
    assert.equal(dispose.mock.callCount(), 1);
    project.emitter.emit("did-change-document-analysis", { budgetsChanged: true });
    assert.equal(view.querySelectorAll(".no-results-overlay").length, 1);
  });

  it("holds the previous list without stale actions and reuses an equivalent result", async (t) => {
    const model = createModel(t);
    const view = createView();
    const source = "#ff0000\n".repeat(240);
    const first = view.setModel(model);
    await started(1);
    reads[0].resolve(source);
    await first;
    const port = view.resultsList;
    port.style.cssText = "height:120px;flex:none;overflow:auto";
    const old = port.querySelector(".search-result");
    const text = old.querySelector(".color-match").firstChild;
    const selection = document.getSelection();
    t.after(() => selection.removeAllRanges());
    selection.setBaseAndExtent(text, 2, text, 6);
    port.scrollTop = 420;
    const before = port.scrollTop;
    assert.ok(before > 0);
    const open = t.mock.method(lumine.workspace, "open", async () => null);
    const repeated = model.search();
    await started(2);
    assert.equal(port.getAttribute("aria-busy"), "true");
    assert.ok(old.isConnected);
    old.click();
    assert.equal(open.mock.callCount(), 0);
    reads[1].resolve(source);
    await repeated;
    assert.equal(port.getAttribute("aria-busy"), "false");
    assert.equal(port.querySelector(".search-result"), old);
    assert.equal(selection.anchorNode, text);
    assert.equal(port.scrollTop, before);
    const path = port.querySelector(".path-details");
    path.click();
    const replacement = model.search();
    await started(3);
    reads[2].resolve("#0000ff");
    await replacement;
    assert.ok(!old.isConnected);
    assert.ok(port.querySelector(".list-nested-item.collapsed"));
    assert.equal(port.querySelector(".color-match").textContent, "#0000ff");
    assert.equal(view.files, 1);
    assert.equal(view.colors, 1);
  });

  it("keeps the original highlight during stationary scrolling and releases a replaced row", async (t) => {
    const model = createModel(t);
    const view = createView();
    const first = view.setModel(model);
    await started(1);
    reads[0].resolve("#ff0000\n#0000ff");
    await first;
    const port = view.resultsList;
    assert.equal(port.dataset.scrollHoverScope, "local");
    const [a, b] = port.querySelectorAll(".search-result");
    const point = (target, type, clientY, pointerType = "mouse") =>
      target.dispatchEvent(
        new PointerEvent(type, { bubbles: true, pointerType, clientX: 10, clientY }),
      );
    const hovered = () => port.querySelector("[data-color-result-hover]");
    point(a.querySelector(".match"), "pointerover", 25);
    point(b, "pointerover", 25);
    point(b, "pointermove", 25);
    assert.ok(hovered() === a);
    point(b, "pointermove", 27, "touch");
    assert.ok(hovered() === a);
    point(b, "pointermove", 27);
    assert.ok(hovered() === b);
    point(port, "pointerleave", 27);
    assert.equal(hovered(), null);
    point(a, "pointerover", 27);
    assert.ok(hovered() === a);
    const next = model.search();
    await started(2);
    reads[1].resolve("#00ff00");
    await next;
    assert.equal(a.hasAttribute("data-color-result-hover"), false);
    assert.equal(view.hoveredResult, null);
    assert.equal(hovered(), null);
  });

  it("retains the remaining file, its icon and its fold when another path stops being analyzed", async (t) => {
    const model = createModel(t);
    const view = createView();
    const first = view.setModel(model);
    await started(1);
    reads[0].resolve("#ff0000");
    await first;
    const second = { ...model.fileResults[0], filePath: file + ".other" };
    model.fileResults.push(second);
    model.emitter.emit("did-find-matches", second);
    const retained = view.resultsList.lastElementChild;
    const icon = retained.querySelector(".color-result-file-icon");
    retained.querySelector(".path-details").click();
    t.mock.method(project, "isPathAnalysisDisabled", (path) => path === file);
    project.emitter.emit("did-change-document-analysis", { associationsChanged: true });
    assert.equal(view.files, 1);
    assert.equal(view.colors, 1);
    assert.equal(view.resultsList.firstElementChild, retained);
    assert.equal(retained.querySelector(".color-result-file-icon"), icon);
    assert.ok(retained.classList.contains("collapsed"));
  });

  it("does not apply an obsolete color range when a replacement search finishes before its open", async (t) => {
    const model = createModel(t);
    const view = createView();
    const first = view.setModel(model);
    await started(1);
    reads[0].resolve("#ff0000");
    await first;
    const editor = lumine.workspace.buildTextEditor();
    editor.setText("text\n#fff");
    const select = t.mock.method(editor, "setSelectedBufferRange");
    const gate = Promise.withResolvers();
    t.mock.method(lumine.workspace, "open", () => gate.promise);
    try {
      view.querySelector(".search-result").click();
      const next = model.search();
      await started(2);
      reads[1].resolve("text\n#fff");
      await next;
      gate.resolve(editor);
      await globalThis.flushMicrotasks();
      assert.equal(select.mock.callCount(), 0);
      view.querySelector(".search-result").click();
      await globalThis.flushMicrotasks();
      assert.equal(editor.getSelectedText(), "#fff");
    } finally {
      gate.resolve(editor);
      editor.destroy();
    }
  });

  for (const ending of ["\n", "\r\n"]) {
    it(`opens a complete multiline color with ${ending.length === 2 ? "CRLF" : "LF"} and rejects stale text`, async (t) => {
      const model = createModel(t);
      const view = createView();
      const literal = ["rgb(", "255,", "127,", "0", ")"].join(ending);
      const source = `/* ☀️ */${ending}p { color: ${literal}; }`;
      const first = view.setModel(model);
      await started(1);
      reads[0].resolve(source);
      await first;
      assert.equal(view.colors, 1);
      const row = view.querySelector(".search-result");
      assert.equal(
        row.querySelector(".preview").textContent,
        source.slice(source.indexOf("p {")).replaceAll("\r\n", "\n"),
      );
      const editor = lumine.workspace.buildTextEditor();
      try {
        editor.setText(source);
        t.mock.method(lumine.workspace, "open", async () => editor);
        await view.openMatch(row);
        assert.deepEqual(editor.getSelectedBufferRange().serialize(), [
          [1, 11],
          [5, 1],
        ]);
        assert.equal(editor.getSelectedText(), literal);
        editor.setText(source.replace("127", "128"));
        editor.setCursorBufferPosition([0, 2]);
        await view.openMatch(row);
        assert.equal(editor.getSelectedText(), "");
        assert.deepEqual(editor.getCursorBufferPosition().serialize(), [0, 2]);
      } finally {
        editor.destroy();
      }
    });
  }

  it("disposes an icon allocation returned after its actual Results owner is destroyed", (t) => {
    const view = createView();
    const dispose = t.mock.fn();
    t.mock.method(lumine.icons, "applyTo", () => {
      view.destroy();
      return new (require("lumine").Disposable)(dispose);
    });
    const Color = require("../../lib/colors/color");
    view.addFileResult({
      filePath: file,
      matches: [
        {
          color: new Color(255, 0, 0, 1),
          matchText: "#ff0000",
          lineText: "#ff0000",
          lineTextOffset: 0,
          range: [
            [0, 0],
            [0, 7],
          ],
        },
      ],
    });
    assert.equal(view.subscriptions.disposed, true);
    assert.equal(dispose.mock.callCount(), 1);
  });

  it("does not start an obsolete model when icon cleanup switches the Results model", async (t) => {
    const view = createView();
    const older = createModel(t);
    const newer = createModel(t);
    view.iconSubscriptions.add(new (require("lumine").Disposable)(() => view.setModel(newer)));
    view.setModel(older);
    await setImmediate();
    assert.equal(view.colorSearch, newer);
    assert.equal(older.search.mock.callCount(), 0);
  });
});
