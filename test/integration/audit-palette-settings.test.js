const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
describe("Color Inline native palette and project settings", () => {
  // Processing fixtures use a real grammar; None deliberately disables this package.
  beforeEach(async () => {
    await lumine.packages.activatePackage("language-text");
  });

  let main, project, views, restored;
  beforeEach(async () => {
    lumine.project.setPaths([]);
    main = (await lumine.packages.activatePackage("color-inline")).mainModule;
    project = main.getProject();
    await project.initialize();
    views = [];
    restored = [];
  });
  afterEach(async () => {
    for (const view of views) {
      view.destroy?.();
      view.subscriptions?.dispose();
      view.remove();
    }
    for (const item of restored) item.destroy();
    await lumine.packages.deactivatePackage("color-inline");
  });
  function paletteView() {
    const Palette = require("../../lib/palette/palette");
    const Color = require("../../lib/colors/color");
    const View = require("../../lib/palette/palette-element");
    const variable = {
      id: 123,
      name: "owned-color",
      color: new Color(17, 34, 51, 1),
      path: require("node:path").join(lumine.getConfigDirPath(), "owned-palette.css"),
      line: 0,
    };
    const view = new View();
    view.setModel(new Palette([variable]));
    views.push(view);
    globalThis.attachToDOM(view);
    return { view, variable };
  }

  it("uses the owning occurrence when its nested path text is clicked", (t) => {
    const { view, variable } = paletteView();
    t.mock.method(project, "getVariableById", (id) => (id === variable.id ? variable : undefined));
    const show = t.mock.method(project, "showVariableInFile", async () => {});
    view.querySelector("[data-variable-id] .path").click();
    globalThis.assertCalledWith(show, variable);
  });

  it("reflects a saved by-color sort in the native select", () => {
    lumine.config.set("color-inline.sortPaletteColors", "by color");
    const { view } = paletteView();
    assert.equal(view.sort.value, "by color");
  });

  it("retains live palette controls after a normal DOM move", () => {
    const { view } = paletteView();
    view.remove();
    globalThis.attachToDOM(view);
    view.sort.value = "by name";
    view.sort.dispatchEvent(new Event("change", { bubbles: true }));
    assert.equal(lumine.config.get("color-inline.sortPaletteColors"), "by name");
    assert.equal(view.sortPaletteColors, "by name");
  });

  it("uses the palette list for focus, navigation and restored offsets", async () => {
    const { view, variable } = paletteView();
    const Palette = require("../../lib/palette/palette");
    const palette = new Palette(Array.from({ length: 60 }, (_, i) => ({ ...variable, id: i + 1 })));
    lumine.config.set("color-inline.mergeColorDuplicates", false);
    view.remove();
    view.style.cssText = "position:fixed;inset:0 auto auto 0;width:400px;height:340px";
    palette.viewState = { scrollTop: 290, scrollLeft: 0 };
    view.setModel(palette);
    globalThis.attachToDOM(view);
    const port = view.querySelector(".color-inline-palette-list");
    await globalThis.waitForFrames(() => port.scrollHeight > 800 && port.clientHeight > 0);
    assert.equal(port.scrollTop, 290);
    view.focus();
    assert.ok(document.activeElement === port, "list has focus");
    const row = port.querySelector("[data-variable-id]");
    await lumine.commands.dispatch(port, "core:move-to-bottom");
    assert.ok(Math.abs(port.scrollHeight - port.clientHeight - port.scrollTop) <= 1);
    await new Promise(requestAnimationFrame);
    const offset = port.scrollTop;
    view.remove();
    assert.equal(port.hasAttribute("data-lumine-scroll-navigation"), false);
    globalThis.attachToDOM(view);
    assert.ok(port.contains(row), "unchanged rows survive a move");
    assert.equal(port.scrollTop, offset);
    view.group.focus();
    view.focus();
    assert.ok(document.activeElement === view.group, "leave a focused control alone");
    view.destroy();
    assert.equal(port.hasAttribute("data-lumine-scroll-navigation"), false);
  });

  it("keeps a covered palette dormant and applies the latest settings on return", async (t) => {
    const Palette = require("../../lib/palette/palette");
    const Color = require("../../lib/colors/color");
    const palette = new Palette(
      ["red", "green", "blue"].map((name, i) => ({
        name,
        color: new Color(i, 0, 0),
        id: i,
        path: "project.css",
        line: i,
      })),
    );
    restored.push(palette);
    const host = lumine.views.getView(palette);
    views.push(host);
    globalThis.attachToDOM(host);
    const view = host.querySelector("color-inline-palette");
    const render = t.mock.method(view, "renderList");
    host.setAttribute("data-pane-layout-inactive", "");
    lumine.config.set("color-inline.groupPaletteColors", "by file");
    lumine.config.set("color-inline.sortPaletteColors", "by name");
    lumine.config.set("color-inline.mergeColorDuplicates", true);
    host.focus();
    await new Promise(requestAnimationFrame);
    assert.equal(host.contains(document.activeElement), false);
    assert.equal(render.mock.callCount(), 0);
    host.removeAttribute("data-pane-layout-inactive");
    await new Promise(requestAnimationFrame);
    assert.equal(render.mock.callCount(), 1);
    assert.equal(host.querySelector(".name").textContent, "blue");
    host.focus();
    assert.ok(document.activeElement === view.viewport, "focus the current viewport");
  });

  it("keeps labels and programmatic grouping changes synchronized", () => {
    const { view } = paletteView();
    const label = [...view.querySelectorAll("label")].find((l) => l.textContent === "Group Colors");
    assert.ok(label.control === view.group, "group label identifies the group select");
    lumine.config.set("color-inline.groupPaletteColors", "by file");
    lumine.config.set("color-inline.sortPaletteColors", "by name");
    lumine.config.set("color-inline.mergeColorDuplicates", false);
    assert.equal(view.group.value, "by file");
    assert.equal(view.sort.value, "by name");
    assert.equal(view.merge.checked, false);
  });

  it("groups exact RGBA values in first-seen order with bounded channel reads", () => {
    const { view } = paletteView();
    const Color = require("../../lib/colors/color");
    let reads = 0;
    const samples = Array.from({ length: 500 }, (_, i) => {
      const red = i % 200;
      const color = new Color(red, Math.floor(i / 200), 3, 0.6);
      Object.defineProperty(color, "red", {
        get() {
          reads++;
          return red;
        },
      });
      return { id: i, color };
    });
    samples.push(
      { id: 500, color: new Color(0, 0, 3, 0.6) },
      { id: 501, color: new Color(0.1, 0, 3, 0.6) },
      { id: 502, color: new Color(0, 0, 3, 0.7) },
    );
    view.mergeColorDuplicates = true;
    const groups = view.checkForDuplicates(samples);
    assert.equal(groups.length, 502);
    assert.deepEqual(
      groups[0].map((v) => v.id),
      [0, 500],
    );
    assert.deepEqual(
      groups.slice(-2).map(([v]) => v.id),
      [501, 502],
    );
    assert.ok(reads < samples.length * 8, `read the red channel ${reads} times`);
    const other = { isEqual: () => true };
    assert.equal(view.checkForDuplicates([{ color: other }, samples[0]]).length, 1);
    view.mergeColorDuplicates = false;
    assert.equal(view.checkForDuplicates(samples).length, samples.length);
  });

  it("shows all project controls and the first and last lines in a narrow pane", async () => {
    lumine.config.set("color-inline.ignoredScopes", []);
    lumine.config.set("color-inline.ignoredNames", ["<examples>", "archive&copy;"]);
    const view = lumine.views.getView(project);
    views.push(view);
    view.style.cssText = "position:fixed;inset:0 auto auto 0;width:360px;height:304px";
    globalThis.attachToDOM(view);
    const port = view.querySelector(".color-inline-project-settings");
    await globalThis.waitForFrames(() => port.clientHeight > 0 && port.scrollHeight > 380);
    assert.ok(port.textContent.includes("No global values"));
    assert.ok(port.textContent.includes("<examples>, archive&copy;"));
    assert.equal(port.querySelector("examples"), null);
    view.focus();
    assert.ok(document.activeElement === port, "settings have focus");
    assert.ok(port.scrollWidth <= port.clientWidth + 1);
    assert.ok(view.sourceNames.clientWidth > port.clientWidth * 0.75);
    const header = port.querySelector(".header");
    assert.ok(header.getBoundingClientRect().top >= port.getBoundingClientRect().top - 1);
    assert.ok(parseFloat(getComputedStyle(header).paddingBottom) > 0);
    await lumine.commands.dispatch(port, "core:move-to-bottom");
    assert.ok(Math.abs(port.scrollHeight - port.clientHeight - port.scrollTop) <= 1);
    const last = port.querySelector(".fields > .control-group:last-child");
    assert.ok(last.getBoundingClientRect().bottom <= port.getBoundingClientRect().bottom + 1);
    view.includeThemes.focus();
    view.focus();
    assert.ok(document.activeElement === view.includeThemes);
    view.style.width = "725px";
    await new Promise(requestAnimationFrame);
    assert.ok(view.sourceNames.clientWidth > 350);
    view.destroy();
    assert.equal(port.hasAttribute("data-lumine-scroll-navigation"), false);
  });

  it("preserves supported filetypes and Sass override through actual settings and project serialization", () => {
    lumine.config.set("color-inline.sassShadeAndTintImplementation", "compass");
    const view = lumine.views.getView(project);
    views.push(view);
    globalThis.attachToDOM(view);
    view.supportedFiletypes.getModel().setText("css, scss");
    view.supportedFiletypes.getModel().getBuffer().emitter.emit("did-stop-changing");
    view.ignoreGlobalSupportedFiletypes.checked = true;
    view.ignoreGlobalSupportedFiletypes.dispatchEvent(new Event("change", { bubbles: true }));
    view.sassShadeAndTintImplementation.value = "bourbon";
    view.sassShadeAndTintImplementation.dispatchEvent(new Event("change", { bubbles: true }));
    assert.equal(project.scopeFromFileName("owned.scss"), "scss:bourbon");
    const ColorProject = require("../../lib/project/color-project");
    const replacement = ColorProject.deserialize(project.serialize());
    restored.push(replacement);
    assert.deepEqual(replacement.supportedFiletypes, ["css", "scss"]);
    assert.equal(replacement.ignoreGlobalSupportedFiletypes, true);
    assert.equal(replacement.scopeFromFileName("owned.scss"), "scss:bourbon");
  });

  it("destroys owned settings mini editors when Core closes the settings pane item", async () => {
    const view = lumine.views.getView(project);
    views.push(view);
    const editor = view.sourceNames.getModel();
    await lumine.workspace.open(view);
    const pane = lumine.workspace.paneForItem(view);
    await pane.destroyItem(view);
    assert.ok(!pane.getItems().includes(view));
    assert.equal(editor.isDestroyed(), true);
    assert.equal(view.subscriptions.disposed, true);
    assert.ok(!project.isDestroyed());
    const replacement = await lumine.workspace.open("color-inline://settings");
    views.push(replacement);
    assert.notEqual(replacement, view);
    assert.equal(replacement.sourceNames.getModel().isDestroyed(), false);
  });
});
