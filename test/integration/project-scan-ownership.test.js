const { observeErrors } = require("../../spec/helpers/observe-errors");
const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const { isDeepStrictEqual } = require("node:util");
const path = require("node:path");
const timers = require("node:timers/promises");

describe("Color Inline project-variable scan ownership", () => {
  // Processing fixtures use a real grammar; None deliberately disables this package.
  beforeEach(async () => {
    await lumine.packages.activatePackage("language-text");
  });

  let execution, editor, mode, project, colorBuffer;
  beforeEach(async () => {
    execution = lumine.grammars.syntaxExecution;
    lumine.grammars.syntaxExecution = "worker";
    lumine.project.setPaths([]);
    await lumine.packages.activatePackage("language-css");
    const main = (await lumine.packages.activatePackage("color-inline")).mainModule;
    project = main.getProject();
    await project.initialize();
    editor = lumine.workspace.buildTextEditor();
    editor.getBuffer().setPath(path.join(lumine.getConfigDirPath(), "owned-project-scan.css"));
    editor.setText("a { color: #123; }\n");
    lumine.grammars.assignGrammar(
      editor.getBuffer(),
      lumine.grammars.grammarForScopeName("source.css"),
    );
    mode = editor.getBuffer().getLanguageMode();
    await editor.whenGrammarSettled();
    await mode.refresh();
    const ColorBuffer = require("../../lib/color-buffer");
    colorBuffer = new ColorBuffer({ editor, project });
    await colorBuffer.variablesAvailable();
    await colorBuffer.scopeCheckPromise;
  });
  afterEach(async () => {
    colorBuffer?.destroy();
    editor?.destroy();
    await lumine.packages.deactivatePackage("color-inline");
    lumine.grammars.syntaxExecution = execution;
  });

  async function drain() {
    await timers.setImmediate();
    await colorBuffer.markerUpdatePromise;
    await timers.setImmediate();
  }

  function failCandidateWork(t, failure) {
    const scanner = project.getCandidateScanner();
    const scan = scanner.scan.bind(scanner);
    let reject = true;
    t.mock.method(scanner, "scan", (...args) => (reject ? Promise.reject(failure) : scan(...args)));
    return () => (reject = false);
  }

  it("owns an initialized buffer's project-event rejection and can refresh after service recovery", async (t) => {
    const failure = new Error("Owned project color transport failure");
    const report = t.mock.method(console, "error", () => {});
    const scan = t.mock.method(colorBuffer, "scanBufferForColors");
    const recover = failCandidateWork(t, failure);
    const unhandled = [];
    const observeRejection = (event) => {
      unhandled.push(event.reason);
      event.preventDefault();
    };
    window.addEventListener("unhandledrejection", observeRejection);
    try {
      await observeErrors(async (errors) => {
        project.emitVariablesChangeEvent({});
        await conditionPromise(() => scan.mock.callCount() > 0);
        await assert.rejects(
          scan.mock.calls.at(-1).result,
          (
            (expected) => (error) =>
              isDeepStrictEqual(error, expected)
          )(failure),
        );
        await drain();
        await timers.setTimeout(25);
        assert.ok(scan.mock.callCount() > 0);
        assert.deepEqual(errors, []);
        assert.deepEqual(unhandled, []);
        assert.equal(report.mock.callCount(), 1);
        recover();
        const previous = scan.mock.callCount();
        project.emitVariablesChangeEvent({});
        await conditionPromise(() => scan.mock.callCount() > previous);
        await scan.mock.calls.at(-1).result;
        await drain();
        assert.equal(colorBuffer.getColorMarkers().length, 1);
        assert.deepEqual(errors, []);
      });
    } finally {
      window.removeEventListener("unhandledrejection", observeRejection);
    }
  });

  it("keeps the newer project-variable scan when older work finishes last on the same text", async (t) => {
    const snapshot = await colorBuffer.scanBufferForColors();
    const Color = require("../../lib/colors/color");
    const older = snapshot.map((item) => ({ ...item, color: new Color(255, 0, 0) }));
    const newer = snapshot.map((item) => ({ ...item, color: new Color(0, 0, 255) }));
    const requests = [];
    t.mock.method(
      colorBuffer,
      "scanBufferForColors",
      () => new Promise((resolve) => requests.push(resolve)),
    );
    const revision = editor.getBuffer().getTextRevision();
    try {
      project.emitVariablesChangeEvent({});
      await conditionPromise(() => requests.length === 1);
      project.emitVariablesChangeEvent({});
      await conditionPromise(() => requests.length === 2);
      assert.equal(requests.length, 2);
      requests[1](newer);
      await drain();
      assert.deepEqual(colorBuffer.getColorMarkers()[0].color.rgba, [0, 0, 255, 1]);
      requests[0](older);
      await drain();
      assert.deepEqual(colorBuffer.getColorMarkers()[0].color.rgba, [0, 0, 255, 1]);
      assert.equal(editor.getBuffer().getTextRevision(), revision);
    } finally {
      for (const resolve of requests) resolve([]);
      await drain();
    }
  });

  it("keeps an explicit project refresh rejection observable without an unhandled background promise", async (t) => {
    const failure = new Error("Owned explicit project refresh failure");
    const report = t.mock.method(console, "error", () => {});
    const recover = failCandidateWork(t, failure);
    await observeErrors(async (errors) => {
      await assert.rejects(
        colorBuffer.refreshProjectVariables(),
        (
          (expected) => (error) =>
            isDeepStrictEqual(error, expected)
        )(failure),
      );
      await timers.setTimeout(25);
      assert.equal(report.mock.callCount(), 1);
      assert.deepEqual(errors, []);
      recover();
      await colorBuffer.refreshProjectVariables();
      assert.equal(colorBuffer.getColorMarkers().length, 1);
    });
  });

  for (const retirement of ["destroy", "newer project event"])
    it(`does not report or publish a late project refresh failure after ${retirement}`, async (t) => {
      const snapshot = await colorBuffer.scanBufferForColors();
      const requests = [];
      t.mock.method(
        colorBuffer,
        "scanBufferForColors",
        () => new Promise((resolve, reject) => requests.push({ resolve, reject })),
      );
      const report = t.mock.method(console, "error", () => {});
      const failure = new Error("Owned retired project refresh failure");
      let pending;
      await observeErrors(async (errors) => {
        pending = colorBuffer.refreshProjectVariables();
        const rejected = assert.rejects(pending, (error) => error === failure);
        await conditionPromise(() => requests.length === 1);
        if (retirement === "destroy") colorBuffer.destroy();
        else {
          project.emitVariablesChangeEvent({});
          await conditionPromise(() => requests.length === 2);
          requests[1].resolve(snapshot);
          await drain();
        }
        requests[0].reject(failure);
        await rejected;
        await timers.setTimeout(25);
        assert.equal(report.mock.callCount(), 0);
        assert.deepEqual(errors, []);
        if (retirement !== "destroy")
          assert.deepEqual(colorBuffer.getColorMarkers()[0].color.rgba, [17, 34, 51, 1]);
      });
    });
});
