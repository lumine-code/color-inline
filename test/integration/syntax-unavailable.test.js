const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const timers = require("node:timers/promises");

describe("Color Inline unavailable syntax", () => {
  // Processing fixtures use a real grammar; None deliberately disables this package.
  beforeEach(async () => {
    await lumine.packages.activatePackage("language-text");
  });

  let execution, editor, mode, project, colorBuffer, ColorBuffer, quarantined;
  beforeEach(async () => {
    quarantined = false;
    execution = lumine.grammars.syntaxExecution;
    lumine.grammars.syntaxExecution = "worker";
    lumine.project.setPaths([]);
    await lumine.packages.activatePackage("language-css");
    const main = (await lumine.packages.activatePackage("color-inline")).mainModule;
    project = main.getProject();
    await project.initialize();
    editor = lumine.workspace.buildTextEditor();
    editor.getBuffer().setPath(path.join(lumine.getConfigDirPath(), "owned-unavailable.css"));
    editor.setText("a { color: #123; }\n");
    lumine.grammars.assignGrammar(
      editor.getBuffer(),
      lumine.grammars.grammarForScopeName("source.css"),
    );
    mode = editor.getBuffer().getLanguageMode();
    await editor.whenGrammarSettled();
    await mode.refresh();
    ColorBuffer = require("../../lib/color-buffer");
  });
  afterEach(async () => {
    colorBuffer?.destroy();
    editor?.destroy();
    await lumine.packages.deactivatePackage("color-inline");
    lumine.grammars.syntaxExecution = execution;
    colorBuffer = null;
  });

  async function failParse(t) {
    // Keep presentation from converting this transaction failure into a view
    // error. The semantic API independently returns null for an unavailable tree.
    t.mock.method(mode, "schedule", () => {});
    await editor.analyzeSyntax(
      require.resolve("../../spec/fixtures/failing-syntax"),
      "failMarkedText",
    );
    editor.getBuffer().insert([0, 0], "/*__color_fail__*/");
    let settled;
    try {
      settled = await mode.settle();
    } catch (error) {
      // Published cores retire the failed owner before its settlement replies.
      if (error.name !== "AbortError" || editor.getSyntaxAvailability?.()?.reason !== "failure")
        throw error;
    }
    quarantined = editor.getSyntaxAvailability?.()?.reason === "failure";
    if (quarantined) {
      assert.notEqual(editor.getBuffer().getLanguageMode(), mode);
      assert.equal(await editor.whenGrammarSettled(), false);
    } else {
      assert.ok(settled.parseError);
      assert.ok(!mode.error);
    }
    assert.equal(await editor.getScopeDescriptorsForBufferPositions([[0, 12]]), null);
  }

  async function repairParse() {
    editor.getBuffer().delete([
      [0, 0],
      [0, "/*__color_fail__*/".length],
    ]);
    if (quarantined) {
      assert.equal(editor.retrySyntaxAnalysis(), true);
      mode = editor.getBuffer().getLanguageMode();
      await mode.ready;
    }
    assert.ok(!(await mode.settle()).parseError);
    if (quarantined) assert.equal(editor.getSyntaxAvailability().available, true);
  }

  it("does not resubmit initialization indefinitely for one failed syntax snapshot", async (t) => {
    await failParse(t);
    const scan = ColorBuffer.prototype.scanBufferForColors;
    let attempts = 0;
    t.mock.method(ColorBuffer.prototype, "scanBufferForColors", async function (...args) {
      const result = await scan.apply(this, args);
      attempts++;
      // Bound the pre-fix failure without allowing a runaway test process.
      if (result === null && attempts === 4) this.destroy();
      return result;
    });
    colorBuffer = new ColorBuffer({ editor, project });
    await colorBuffer.initialize();
    await timers.setImmediate();
    assert.equal(attempts, quarantined ? 0 : 1);
    assert.ok(!colorBuffer.destroyed);
    await repairParse();
    await colorBuffer.update();
    await colorBuffer.variablesAvailable();
    assert.equal(colorBuffer.initialized, true);
    assert.equal(colorBuffer.variableInitialized, true);
    assert.equal(colorBuffer.getColorMarkers().length, 1);
  });

  it("does not requeue scope classification indefinitely for one failed syntax snapshot", async (t) => {
    project.setIgnoredScopes(["\\.comment"]);
    colorBuffer = new ColorBuffer({ editor, project });
    await colorBuffer.variablesAvailable();
    await colorBuffer.scopeCheckPromise;
    const marker = colorBuffer.getColorMarkers()[0];
    await failParse(t);
    const classify = editor.getScopeDescriptorsForBufferPositions.bind(editor);
    let attempts = 0;
    t.mock.method(editor, "getScopeDescriptorsForBufferPositions", async (...args) => {
      const result = await classify(...args);
      attempts++;
      if (result === null && attempts === 4) colorBuffer.destroy();
      return result;
    });
    await colorBuffer.queueScopeCheck(marker, true);
    await timers.setImmediate();
    assert.equal(attempts, quarantined ? 0 : 1);
    assert.ok(!colorBuffer.destroyed);
    await repairParse();
    await colorBuffer.variablesAvailable();
    const resumed = colorBuffer.getColorMarkers()[0];
    const apply = t.mock.method(resumed, "applyScopeDescriptor");
    await colorBuffer.queueScopeCheck(resumed, true);
    assert.ok(apply.mock.callCount() > 0);
    assert.ok(resumed.lastScopeChain.includes("source.css"));
  });

  it("stops variable-resolution retries on unchanged unavailable syntax and allows a later retry", async (t) => {
    colorBuffer = new ColorBuffer({ editor, project });
    await colorBuffer.variablesAvailable();
    await failParse(t);
    colorBuffer.variablesPromise = null;
    colorBuffer.variableInitialized = false;
    const scan = colorBuffer.scanBufferForColors.bind(colorBuffer);
    let attempts = 0;
    t.mock.method(colorBuffer, "scanBufferForColors", async (...args) => {
      const result = await scan(...args);
      attempts++;
      if (result === null && attempts === 4) colorBuffer.destroy();
      return result;
    });
    assert.equal(await colorBuffer.variablesAvailable(), null);
    assert.equal(attempts, quarantined ? 0 : 1);
    await repairParse();
    await colorBuffer.update();
    await colorBuffer.variablesAvailable();
    assert.equal(colorBuffer.variableInitialized, true);
  });

  for (const change of ["revision", "syntax epoch"])
    it(`retries a stale initialization result after the ${change} changes`, async (t) => {
      let release, entered;
      const gate = new Promise((resolve) => {
        release = resolve;
      });
      const started = new Promise((resolve) => {
        entered = resolve;
      });
      const scanner = project.getCandidateScanner();
      const realScan = scanner.scan.bind(scanner);
      let held = false;
      t.mock.method(scanner, "scan", async (...args) => {
        if (!held) {
          held = true;
          entered();
          await gate;
        }
        return realScan(...args);
      });
      const scan = t.mock.method(ColorBuffer.prototype, "scanBufferForColors");
      colorBuffer = new ColorBuffer({ editor, project });
      try {
        await started;
        if (change === "revision") editor.getBuffer().append(" ");
        else mode.service.invalidateConfiguration([]);
        release();
        await colorBuffer.initialize();
        await colorBuffer.variablesAvailable();
        assert.ok(scan.mock.callCount() > 1);
        assert.equal(colorBuffer.getColorMarkers().length, 1);
        assert.equal(colorBuffer.variableInitialized, true);
      } finally {
        release();
      }
    });
});
