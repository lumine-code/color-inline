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
  const deferred = () => {
    let resolve;
    const promise = new Promise((done) => {
      resolve = done;
    });
    return { promise, resolve };
  };
  beforeEach(async (t) => {
    lumine.project.setPaths([]);
    main = (await lumine.packages.activatePackage("color-inline")).mainModule;
    project = main.getProject();
    await project.initialize();
    Results = require("../../lib/color-results-element");
    ColorSearch = require("../../lib/color-search");
    file = path.join(lumine.getConfigDirPath(), "owned-search.css");
    const response = { dirtied: [file] };
    t.mock.method(require("../../lib/paths-loader"), "loadPaths", async () => response);
    views = [];
    models = [];
    reads = [];
    t.mock.method(fs, "open", async (target) => {
      if (target !== file) throw Error("Unexpected read outside the owned boundary");
      const read = deferred();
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
    const view = lumine.views.getView(model);
    views.push(view);
    await started(1);
    const pending = model.pendingAuditSearches[0];
    const pane = lumine.workspace.paneForItem(model);
    await pane.destroyItem(model);
    assert.ok(!pane.getItems().includes(model));
    reads[0].resolve("#ff0000");
    await pending;
    assert.equal(publication.mock.callCount(), 0);
    assert.ok(view.files === 0);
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

  it("disposes an icon allocation returned after its actual Results owner is destroyed", (t) => {
    const view = createView();
    const dispose = t.mock.fn();
    t.mock.method(lumine.icons, "applyTo", () => {
      view.destroy();
      return new (require("lumine").Disposable)(dispose);
    });
    const Color = require("../../lib/color");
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
