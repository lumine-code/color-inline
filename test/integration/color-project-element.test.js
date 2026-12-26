const { describe, beforeEach, it } = require("node:test");
const assert = require("node:assert/strict");
const { registerViewProvider } = require("../../spec/helpers/view-provider");
const { change } = require("../../spec/helpers/events");

describe("ColorProjectElement", function () {
  let colors, project, projectElement;

  beforeEach(async function () {
    registerViewProvider();
    const testContent = document.body.querySelector("#test-content");

    await lumine.packages.activatePackage("language-regex");
    await lumine.packages.activatePackage("color-inline").then(function (pkg) {
      colors = pkg.mainModule;
      project = colors.getProject();
      projectElement = lumine.views.getView(project);
      return testContent.appendChild(projectElement);
    });
  });

  it("is bound to the ColorProject model", async () =>
    assert.ok(projectElement instanceof HTMLElement));

  it("uses the shared Tree-sitter regex grammar for ignored scopes", () => {
    const grammar = projectElement.ignoredScopes.getModel().getGrammar();
    assert.equal(grammar.scopeName, "source.regexp");
    assert.equal(grammar.constructor.name, "TreeSitterGrammar");
  });

  describe("typing in the sourceNames input", () =>
    it("update the source names in the project", async function (t) {
      t.mock.method(project, "setSourceNames", () => {});

      projectElement.sourceNames.getModel().setText("foo, bar");
      projectElement.sourceNames.getModel().getBuffer().emitter.emit("did-stop-changing");

      return globalThis.assertCalledWith(project.setSourceNames, ["foo", "bar"]);
    }));

  describe("typing in the supportedFiletypes input", () =>
    it("update the source names in the project", async function (t) {
      t.mock.method(project, "setSupportedFiletypes", () => {});

      projectElement.supportedFiletypes.getModel().setText("foo, bar");
      projectElement.supportedFiletypes.getModel().getBuffer().emitter.emit("did-stop-changing");

      return globalThis.assertCalledWith(project.setSupportedFiletypes, ["foo", "bar"]);
    }));

  describe("typing in the searchNames input", () =>
    it("update the search names in the project", async function (t) {
      t.mock.method(project, "setSearchNames", () => {});

      projectElement.searchNames.getModel().setText("foo, bar");
      projectElement.searchNames.getModel().getBuffer().emitter.emit("did-stop-changing");

      return globalThis.assertCalledWith(project.setSearchNames, ["foo", "bar"]);
    }));

  describe("typing in the ignoredNames input", () =>
    it("update the source names in the project", async function (t) {
      t.mock.method(project, "setIgnoredNames", () => {});

      projectElement.ignoredNames.getModel().setText("foo, bar");
      projectElement.ignoredNames.getModel().getBuffer().emitter.emit("did-stop-changing");

      return globalThis.assertCalledWith(project.setIgnoredNames, ["foo", "bar"]);
    }));

  describe("typing in the ignoredScopes input", () =>
    it("update the source names in the project", async function (t) {
      t.mock.method(project, "setIgnoredScopes", () => {});

      projectElement.ignoredScopes.getModel().setText("foo, bar");
      projectElement.ignoredScopes.getModel().getBuffer().emitter.emit("did-stop-changing");

      return globalThis.assertCalledWith(project.setIgnoredScopes, ["foo", "bar"]);
    }));

  describe("changing the sass implementation", () =>
    it("update the setting in the project", async function (t) {
      t.mock.method(project, "setSassShadeAndTintImplementation", () => {});

      projectElement.sassShadeAndTintImplementation.selectedIndex = 1;
      change(projectElement.sassShadeAndTintImplementation);

      return globalThis.assertCalledWith(project.setSassShadeAndTintImplementation, "compass");
    }));

  describe("toggling on the includeThemes checkbox", () =>
    it("update the source names in the project", async function (t) {
      t.mock.method(project, "setIncludeThemes", () => {});

      projectElement.includeThemes.checked = true;
      change(projectElement.includeThemes);

      globalThis.assertCalledWith(project.setIncludeThemes, true);

      projectElement.includeThemes.checked = false;
      change(projectElement.includeThemes);

      return globalThis.assertCalledWith(project.setIncludeThemes, false);
    }));

  describe("toggling on the ignoreGlobalSourceNames checkbox", () =>
    it("update the source names in the project", async function (t) {
      t.mock.method(project, "setIgnoreGlobalSourceNames", () => {});

      projectElement.ignoreGlobalSourceNames.checked = true;
      change(projectElement.ignoreGlobalSourceNames);

      globalThis.assertCalledWith(project.setIgnoreGlobalSourceNames, true);

      projectElement.ignoreGlobalSourceNames.checked = false;
      change(projectElement.ignoreGlobalSourceNames);

      return globalThis.assertCalledWith(project.setIgnoreGlobalSourceNames, false);
    }));

  describe("toggling on the ignoreGlobalSupportedFiletypes checkbox", () =>
    it("update the source names in the project", async function (t) {
      t.mock.method(project, "setIgnoreGlobalSupportedFiletypes", () => {});

      projectElement.ignoreGlobalSupportedFiletypes.checked = true;
      change(projectElement.ignoreGlobalSupportedFiletypes);

      globalThis.assertCalledWith(project.setIgnoreGlobalSupportedFiletypes, true);

      projectElement.ignoreGlobalSupportedFiletypes.checked = false;
      change(projectElement.ignoreGlobalSupportedFiletypes);

      return globalThis.assertCalledWith(project.setIgnoreGlobalSupportedFiletypes, false);
    }));

  describe("toggling on the ignoreGlobalIgnoredNames checkbox", () =>
    it("update the ignored names in the project", async function (t) {
      t.mock.method(project, "setIgnoreGlobalIgnoredNames", () => {});

      projectElement.ignoreGlobalIgnoredNames.checked = true;
      change(projectElement.ignoreGlobalIgnoredNames);

      globalThis.assertCalledWith(project.setIgnoreGlobalIgnoredNames, true);

      projectElement.ignoreGlobalIgnoredNames.checked = false;
      change(projectElement.ignoreGlobalIgnoredNames);

      return globalThis.assertCalledWith(project.setIgnoreGlobalIgnoredNames, false);
    }));

  describe("toggling on the ignoreGlobalIgnoredScopes checkbox", () =>
    it("update the ignored scopes in the project", async function (t) {
      t.mock.method(project, "setIgnoreGlobalIgnoredScopes", () => {});

      projectElement.ignoreGlobalIgnoredScopes.checked = true;
      change(projectElement.ignoreGlobalIgnoredScopes);

      globalThis.assertCalledWith(project.setIgnoreGlobalIgnoredScopes, true);

      projectElement.ignoreGlobalIgnoredScopes.checked = false;
      change(projectElement.ignoreGlobalIgnoredScopes);

      return globalThis.assertCalledWith(project.setIgnoreGlobalIgnoredScopes, false);
    }));

  return describe("toggling on the ignoreGlobalSearchNames checkbox", () =>
    it("update the search names in the project", async function (t) {
      t.mock.method(project, "setIgnoreGlobalSearchNames", () => {});

      projectElement.ignoreGlobalSearchNames.checked = true;
      change(projectElement.ignoreGlobalSearchNames);

      globalThis.assertCalledWith(project.setIgnoreGlobalSearchNames, true);

      projectElement.ignoreGlobalSearchNames.checked = false;
      change(projectElement.ignoreGlobalSearchNames);

      return globalThis.assertCalledWith(project.setIgnoreGlobalSearchNames, false);
    }));
});
