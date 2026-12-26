const { describe, beforeEach, it } = require("node:test");
const assert = require("node:assert/strict");
const { isDeepStrictEqual } = require("node:util");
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

      return assert.ok(
        ((calls, expected) => calls.some((call) => isDeepStrictEqual(call.arguments, expected)))(
          project.setSourceNames.mock.calls,
          [["foo", "bar"]],
        ),
      );
    }));

  describe("typing in the supportedFiletypes input", () =>
    it("update the source names in the project", async function (t) {
      t.mock.method(project, "setSupportedFiletypes", () => {});

      projectElement.supportedFiletypes.getModel().setText("foo, bar");
      projectElement.supportedFiletypes.getModel().getBuffer().emitter.emit("did-stop-changing");

      return assert.ok(
        ((calls, expected) => calls.some((call) => isDeepStrictEqual(call.arguments, expected)))(
          project.setSupportedFiletypes.mock.calls,
          [["foo", "bar"]],
        ),
      );
    }));

  describe("typing in the searchNames input", () =>
    it("update the search names in the project", async function (t) {
      t.mock.method(project, "setSearchNames", () => {});

      projectElement.searchNames.getModel().setText("foo, bar");
      projectElement.searchNames.getModel().getBuffer().emitter.emit("did-stop-changing");

      return assert.ok(
        ((calls, expected) => calls.some((call) => isDeepStrictEqual(call.arguments, expected)))(
          project.setSearchNames.mock.calls,
          [["foo", "bar"]],
        ),
      );
    }));

  describe("typing in the ignoredNames input", () =>
    it("update the source names in the project", async function (t) {
      t.mock.method(project, "setIgnoredNames", () => {});

      projectElement.ignoredNames.getModel().setText("foo, bar");
      projectElement.ignoredNames.getModel().getBuffer().emitter.emit("did-stop-changing");

      return assert.ok(
        ((calls, expected) => calls.some((call) => isDeepStrictEqual(call.arguments, expected)))(
          project.setIgnoredNames.mock.calls,
          [["foo", "bar"]],
        ),
      );
    }));

  describe("typing in the ignoredScopes input", () =>
    it("update the source names in the project", async function (t) {
      t.mock.method(project, "setIgnoredScopes", () => {});

      projectElement.ignoredScopes.getModel().setText("foo, bar");
      projectElement.ignoredScopes.getModel().getBuffer().emitter.emit("did-stop-changing");

      return assert.ok(
        ((calls, expected) => calls.some((call) => isDeepStrictEqual(call.arguments, expected)))(
          project.setIgnoredScopes.mock.calls,
          [["foo", "bar"]],
        ),
      );
    }));

  describe("changing the sass implementation", () =>
    it("update the setting in the project", async function (t) {
      t.mock.method(project, "setSassShadeAndTintImplementation", () => {});

      projectElement.sassShadeAndTintImplementation.selectedIndex = 1;
      change(projectElement.sassShadeAndTintImplementation);

      return assert.ok(
        project.setSassShadeAndTintImplementation.mock.calls.some((call) =>
          isDeepStrictEqual(call.arguments, ["compass"]),
        ),
      );
    }));

  describe("toggling on the includeThemes checkbox", () =>
    it("update the source names in the project", async function (t) {
      t.mock.method(project, "setIncludeThemes", () => {});

      projectElement.includeThemes.checked = true;
      change(projectElement.includeThemes);

      assert.ok(
        project.setIncludeThemes.mock.calls.some((call) =>
          isDeepStrictEqual(call.arguments, [true]),
        ),
      );

      projectElement.includeThemes.checked = false;
      change(projectElement.includeThemes);

      return assert.ok(
        project.setIncludeThemes.mock.calls.some((call) =>
          isDeepStrictEqual(call.arguments, [false]),
        ),
      );
    }));

  describe("toggling on the ignoreGlobalSourceNames checkbox", () =>
    it("update the source names in the project", async function (t) {
      t.mock.method(project, "setIgnoreGlobalSourceNames", () => {});

      projectElement.ignoreGlobalSourceNames.checked = true;
      change(projectElement.ignoreGlobalSourceNames);

      assert.ok(
        project.setIgnoreGlobalSourceNames.mock.calls.some((call) =>
          isDeepStrictEqual(call.arguments, [true]),
        ),
      );

      projectElement.ignoreGlobalSourceNames.checked = false;
      change(projectElement.ignoreGlobalSourceNames);

      return assert.ok(
        project.setIgnoreGlobalSourceNames.mock.calls.some((call) =>
          isDeepStrictEqual(call.arguments, [false]),
        ),
      );
    }));

  describe("toggling on the ignoreGlobalSupportedFiletypes checkbox", () =>
    it("update the source names in the project", async function (t) {
      t.mock.method(project, "setIgnoreGlobalSupportedFiletypes", () => {});

      projectElement.ignoreGlobalSupportedFiletypes.checked = true;
      change(projectElement.ignoreGlobalSupportedFiletypes);

      assert.ok(
        project.setIgnoreGlobalSupportedFiletypes.mock.calls.some((call) =>
          isDeepStrictEqual(call.arguments, [true]),
        ),
      );

      projectElement.ignoreGlobalSupportedFiletypes.checked = false;
      change(projectElement.ignoreGlobalSupportedFiletypes);

      return assert.ok(
        project.setIgnoreGlobalSupportedFiletypes.mock.calls.some((call) =>
          isDeepStrictEqual(call.arguments, [false]),
        ),
      );
    }));

  describe("toggling on the ignoreGlobalIgnoredNames checkbox", () =>
    it("update the ignored names in the project", async function (t) {
      t.mock.method(project, "setIgnoreGlobalIgnoredNames", () => {});

      projectElement.ignoreGlobalIgnoredNames.checked = true;
      change(projectElement.ignoreGlobalIgnoredNames);

      assert.ok(
        project.setIgnoreGlobalIgnoredNames.mock.calls.some((call) =>
          isDeepStrictEqual(call.arguments, [true]),
        ),
      );

      projectElement.ignoreGlobalIgnoredNames.checked = false;
      change(projectElement.ignoreGlobalIgnoredNames);

      return assert.ok(
        project.setIgnoreGlobalIgnoredNames.mock.calls.some((call) =>
          isDeepStrictEqual(call.arguments, [false]),
        ),
      );
    }));

  describe("toggling on the ignoreGlobalIgnoredScopes checkbox", () =>
    it("update the ignored scopes in the project", async function (t) {
      t.mock.method(project, "setIgnoreGlobalIgnoredScopes", () => {});

      projectElement.ignoreGlobalIgnoredScopes.checked = true;
      change(projectElement.ignoreGlobalIgnoredScopes);

      assert.ok(
        project.setIgnoreGlobalIgnoredScopes.mock.calls.some((call) =>
          isDeepStrictEqual(call.arguments, [true]),
        ),
      );

      projectElement.ignoreGlobalIgnoredScopes.checked = false;
      change(projectElement.ignoreGlobalIgnoredScopes);

      return assert.ok(
        project.setIgnoreGlobalIgnoredScopes.mock.calls.some((call) =>
          isDeepStrictEqual(call.arguments, [false]),
        ),
      );
    }));

  return describe("toggling on the ignoreGlobalSearchNames checkbox", () =>
    it("update the search names in the project", async function (t) {
      t.mock.method(project, "setIgnoreGlobalSearchNames", () => {});

      projectElement.ignoreGlobalSearchNames.checked = true;
      change(projectElement.ignoreGlobalSearchNames);

      assert.ok(
        project.setIgnoreGlobalSearchNames.mock.calls.some((call) =>
          isDeepStrictEqual(call.arguments, [true]),
        ),
      );

      projectElement.ignoreGlobalSearchNames.checked = false;
      change(projectElement.ignoreGlobalSearchNames);

      return assert.ok(
        project.setIgnoreGlobalSearchNames.mock.calls.some((call) =>
          isDeepStrictEqual(call.arguments, [false]),
        ),
      );
    }));
});
