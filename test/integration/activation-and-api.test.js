const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const { Disposable, TextEditor } = require("lumine");

describe("Color Inline", function () {
  // Processing fixtures use a real grammar; None deliberately disables this package.
  beforeEach(async () => {
    await lumine.packages.activatePackage("language-text");
  });

  let workspaceElement, colors, project;
  let ColorInlineAPI, registry;

  // Waits until the variable count stops moving, so an assertion cannot land
  // on a half-applied rescan. Narrowing sourceNames evicts the variables of
  // every file that no longer matches, and these specs used to assert counts
  // measured while that eviction was still in flight.
  const settledVariableCount = async () => {
    let previous = -1;
    await conditionPromise(() => {
      const current = project.getVariables().length;
      const stable = current === previous;
      previous = current;
      return stable;
    });
    return project.getVariables().length;
  };
  beforeEach(async function () {
    ColorInlineAPI = require("../../lib/color-inline-api");
    registry = require("../../lib/variables/variable-expressions");
    workspaceElement = lumine.views.getView(lumine.workspace);
    globalThis.attachToDOM(workspaceElement);

    lumine.config.set("color-inline.delayBeforeScan", 0);

    lumine.config.set("color-inline.sourceNames", ["**/*.sass", "**/*.styl"]);
    lumine.config.set("color-inline.ignoredNames", []);
    lumine.config.set("color-inline.ignoredScopes", []);
    lumine.config.set("color-inline.autocompleteScopes", []);

    registry.createExpression(
      "color-inline:txt_vars",
      "^[ \\t]*([a-zA-Z_$][a-zA-Z0-9\\-_]*)\\s*=(?!=)\\s*([^\\n\\r;]*);?$",
      ["txt"],
    );

    await lumine.packages.activatePackage("language-regex");

    colors = (await lumine.packages.activatePackage("color-inline")).mainModule;
    project = colors.getProject();
  });

  afterEach(async function () {
    registry.removeExpression("color-inline:txt_vars");
    return project != null ? project.destroy() : undefined;
  });

  it("instantiates a ColorProject instance", async () =>
    assert.notEqual(colors.getProject(), undefined));

  it("persists project preferences without serializing derived colour state", async function () {
    project.setSearchNames(["*.custom"]);
    await conditionPromise(
      () => colors.workspaceState.get("projectSettings", {}).searchNames?.[0] === "*.custom",
    );
    assert.deepEqual(colors.workspaceState.get("projectSettings"), { searchNames: ["*.custom"] });
    assert.equal(colors.serialize, undefined);
  });

  it("updates stored project preferences without replacing the live colour project", async function () {
    const existing = colors.getProject();
    await colors.workspaceState.update("projectSettings", { searchNames: ["*.custom"] });
    assert.equal(colors.getProject(), existing);
    assert.ok(existing.getSearchNames().includes("*.custom"));
  });

  describe("when deactivated", function () {
    let editor, editorElement, colorBuffer;
    beforeEach(async function (testContext) {
      await lumine.workspace.open("four-variables.styl").then(function (e) {
        editor = e;
        editorElement = lumine.views.getView(e);
        return (colorBuffer = project.colorBufferForEditor(editor));
      });

      await conditionPromise(
        () => editorElement.querySelector("color-inline-markers"),
        "colors markers appended to the DOM",
      );

      testContext.mock.method(project, "destroy");
      testContext.mock.method(colorBuffer, "destroy");

      await lumine.packages.deactivatePackage("color-inline");
    });

    it("destroys the colors project", async () => assert.ok(project.destroy.mock.callCount() > 0));

    it("destroys all the color buffers that were created", async function () {
      assert.equal(project.colorBufferForEditor(editor), undefined);
      assert.equal(project.colorBuffersByEditorId, null);
      return assert.ok(colorBuffer.destroy.mock.callCount() > 0);
    });

    it("removes the commands registered during activation", function () {
      const workspaceCommands = lumine.commands
        .findCommands({ target: workspaceElement })
        .map((command) => command.name);
      const editorCommands = lumine.commands
        .findCommands({ target: editorElement })
        .map((command) => command.name);

      assert.ok(!workspaceCommands.includes("color-inline:reload"));
      assert.ok(!editorCommands.includes("color-inline:copy-as-hex"));
    });

    return it("destroys the color buffer element that were added to the DOM", async () =>
      assert.ok(!(editorElement.querySelector("color-inline-markers") instanceof HTMLElement)));
  });

  it("opens project settings for the current project in the active pane", async () => {
    const pane = lumine.workspace.getActivePane();
    await lumine.commands.dispatch(workspaceElement, "color-inline:project-settings");
    const item = lumine.workspace.getActivePaneItem();
    assert.equal(lumine.workspace.getActivePane(), pane);
    assert.equal(item?.localName, "color-inline-color-project");
    assert.equal(item.project, project);
  });

  describe("editor commands", function () {
    let editor, miniEditor, miniElement;

    beforeEach(async function () {
      editor = await lumine.workspace.open("command-scope.css");
      editor.setText("#fff");
      editor.setCursorBufferPosition([0, 1]);
      await project.colorBufferForEditor(editor).initialize();

      miniEditor = new TextEditor({ mini: true });
      miniEditor.setText("#000");
      miniElement = lumine.views.getView(miniEditor);
      globalThis.attachToDOM(miniElement);
      miniElement.focus();
    });

    afterEach(() => miniEditor.destroy());

    it("does not expose conversion commands in a mini editor", function () {
      const commands = lumine.commands
        .findCommands({ target: miniElement })
        .map((command) => command.name);

      assert.ok(!commands.includes("color-inline:convert-to-rgb"));
    });

    return it("does not modify the active file when dispatched from a mini editor", function () {
      lumine.commands.dispatch(miniElement, "color-inline:convert-to-rgb");

      assert.equal(editor.getText(), "#fff");
      assert.equal(miniEditor.getText(), "#000");
    });
  });

  //#       ###    ########  ####
  //#      ## ##   ##     ##  ##
  //#     ##   ##  ##     ##  ##
  //#    ##     ## ########   ##
  //#    ######### ##         ##
  //#    ##     ## ##         ##
  //#    ##     ## ##        ####

  describe("API provider", function () {
    let service, editor;
    beforeEach(async function () {
      editor = await lumine.workspace.open("four-variables.styl");
      project.colorBufferForEditor(editor);

      service = colors.provideColorInlineProject();

      await project.initialize();
    });

    it("returns an object conforming to the API", async function () {
      assert.ok(service instanceof ColorInlineAPI);

      assert.equal(service.getProject(), project);

      assert.deepEqual(service.getPalette(), project.getPalette());
      assert.notEqual(service.getPalette(), project.getPalette());

      assert.deepEqual(service.getVariables(), project.getVariables());
      return assert.deepEqual(service.getColorVariables(), project.getColorVariables());
    });

    return describe("::observeColorBuffers", function () {
      let spy;

      beforeEach(async function (testContext) {
        spy = testContext.mock.fn();
        const subscription = service.observeColorBuffers(spy);
        testContext.after(() => subscription.dispose());
      });

      it("calls the callback for every existing color buffer", async function () {
        assert.equal(spy.mock.callCount(), 1);
        assert.equal(spy.mock.calls[0].arguments[0], project.colorBufferForEditor(editor));
      });

      return it("calls the callback on every new buffer creation", async function () {
        const opened = await lumine.workspace.open("buttons.styl");
        assert.equal(spy.mock.callCount(), 2);
        assert.equal(spy.mock.calls[1].arguments[0], project.colorBufferForEditor(opened));
      });
    });
  });

  //#     ######   #######  ##        #######  ########   ######
  //#    ##    ## ##     ## ##       ##     ## ##     ## ##    ##
  //#    ##       ##     ## ##       ##     ## ##     ## ##
  //#    ##       ##     ## ##       ##     ## ########   ######
  //#    ##       ##     ## ##       ##     ## ##   ##         ##
  //#    ##    ## ##     ## ##       ##     ## ##    ##  ##    ##
  //#     ######   #######  ########  #######  ##     ##  ######

  describe("color expression consumer", function () {
    let colorProvider, consumerDisposable, editor, colorBuffer, otherConsumerDisposable;
    beforeEach(async function () {
      return (colorProvider = {
        name: "todo",
        regexpString: "TODO",
        scopes: ["*"],
        priority: 0,
        handle(_match, _expression, _context) {
          return (this.red = 255);
        },
      });
    });

    afterEach(async function () {
      if (consumerDisposable != null) {
        consumerDisposable.dispose();
      }
      return otherConsumerDisposable != null ? otherConsumerDisposable.dispose() : undefined;
    });

    describe("when consumed before opening a text editor", function () {
      beforeEach(async function () {
        consumerDisposable = colors.consumeColorExpressions(colorProvider);

        await lumine.workspace.open("color-consumer-sample.txt").then(function (e) {
          editor = e;
          return (colorBuffer = project.colorBufferForEditor(editor));
        });

        await colorBuffer.initialize();
        await colorBuffer.variablesAvailable();
      });

      it("parses the new expression and renders a color", async () =>
        assert.deepEqual(colorBuffer.getColorMarkers().length, 1));

      it("returns a Disposable instance", async () =>
        assert.ok(consumerDisposable instanceof Disposable));

      return describe("the returned disposable", function () {
        it("removes the provided expression from the registry", async function () {
          consumerDisposable.dispose();

          return assert.equal(
            project.getColorExpressionsRegistry().getExpression("todo"),
            undefined,
          );
        });

        return it("triggers an update in the opened editors", async function (testContext) {
          const updateSpy = testContext.mock.fn();

          colorBuffer.onDidUpdateColorMarkers(updateSpy);
          consumerDisposable.dispose();

          await conditionPromise(
            () => updateSpy.mock.callCount() > 0,
            "did-update-color-markers event dispatched",
          );

          assert.deepEqual(colorBuffer.getColorMarkers().length, 0);
        });
      });
    });

    describe("when consumed after opening a text editor", function () {
      beforeEach(async function () {
        await lumine.workspace.open("color-consumer-sample.txt").then(function (e) {
          editor = e;
          return (colorBuffer = project.colorBufferForEditor(editor));
        });

        await colorBuffer.initialize();
        await colorBuffer.variablesAvailable();
      });

      it("triggers an update in the opened editors", async function (testContext) {
        const updateSpy = testContext.mock.fn();

        colorBuffer.onDidUpdateColorMarkers(updateSpy);
        consumerDisposable = colors.consumeColorExpressions(colorProvider);

        await conditionPromise(
          () => updateSpy.mock.callCount() > 0,
          "did-update-color-markers event dispatched",
        );

        assert.deepEqual(colorBuffer.getColorMarkers().length, 1);

        await consumerDisposable.dispose();

        await conditionPromise(
          () => updateSpy.mock.callCount() > 1,
          "did-update-color-markers event dispatched",
        );

        assert.deepEqual(colorBuffer.getColorMarkers().length, 0);
      });

      return describe("when an array of expressions is passed", () =>
        it("triggers an update in the opened editors", async function (testContext) {
          const updateSpy = testContext.mock.fn();

          colorBuffer.onDidUpdateColorMarkers(updateSpy);
          consumerDisposable = colors.consumeColorExpressions({
            expressions: [colorProvider],
          });

          await conditionPromise(
            () => updateSpy.mock.callCount() > 0,
            "did-update-color-markers event dispatched",
          );

          assert.deepEqual(colorBuffer.getColorMarkers().length, 1);

          await consumerDisposable.dispose();

          await conditionPromise(
            () => updateSpy.mock.callCount() > 1,
            "did-update-color-markers event dispatched",
          );

          assert.deepEqual(colorBuffer.getColorMarkers().length, 0);
        }));
    });

    return describe("when the expression matches a variable value", function () {
      beforeEach(async () => await project.initialize());

      it("detects the new variable as a color variable", async function (testContext) {
        const variableSpy = testContext.mock.fn();

        project.onDidUpdateVariables(variableSpy);

        lumine.config.set("color-inline.delayBeforeScan", 0);

        lumine.config.set("color-inline.sourceNames", ["**/*.txt"]);

        await conditionPromise(() => variableSpy.mock.callCount() > 1, "variables updated");

        // Measured, not written down: the old fixed 6/4 only held while the
        // rescan was half-applied. Consuming the expression makes one existing
        // variable read as a colour, so the totals move by exactly that.
        const baseline = await settledVariableCount();
        const colorBaseline = project.getColorVariables().length;

        consumerDisposable = colors.consumeColorExpressions(colorProvider);

        await conditionPromise(() => variableSpy.mock.callCount() > 2, "variables updated");

        assert.deepEqual(project.getVariables().length, baseline);
        assert.deepEqual(project.getColorVariables().length, colorBaseline + 1);
      });

      return describe("and there was an expression that could not be resolved before", () =>
        it("updates the invalid color as a now valid color", async function (testContext) {
          const variableSpy = testContext.mock.fn();

          project.onDidUpdateVariables(variableSpy);

          lumine.config.set("color-inline.delayBeforeScan", 0);

          lumine.config.set("color-inline.sourceNames", ["**/*.txt"]);

          await conditionPromise(() => variableSpy.mock.callCount() > 1, "variables updated");

          // Measured rather than written down, for the same reason as above.
          const baseline = await settledVariableCount();
          const colorBaseline = project.getColorVariables().length;

          otherConsumerDisposable = colors.consumeColorExpressions({
            name: "bar",
            regexpString: "baz\\s+(\\w+)",
            handle(match, expression, context) {
              const [_, expr] = Array.from(match);

              const color = context.readColor(expr);

              if (context.isInvalid(color)) {
                return (this.invalid = true);
              }

              return (this.rgba = color.rgba);
            },
          });

          consumerDisposable = colors.consumeColorExpressions(colorProvider);

          await conditionPromise(() => variableSpy.mock.callCount() > 2, "variables updated");

          // Both expressions consumed, so `bar` resolves as well as `todo`.
          assert.deepEqual(project.getVariables().length, baseline);
          assert.deepEqual(project.getColorVariables().length, colorBaseline + 2);
          assert.ok(!project.getVariableByName("bar").color.invalid);

          await consumerDisposable.dispose();

          await conditionPromise(() => variableSpy.mock.callCount() > 3, "variables updated");

          // `todo` disposed, so `bar` can no longer resolve through it.
          assert.deepEqual(project.getVariables().length, baseline);
          assert.deepEqual(project.getColorVariables().length, colorBaseline + 1);
          assert.ok(project.getVariableByName("bar").color.invalid);
        }));
    });
  });

  //#    ##     ##    ###    ########   ######
  //#    ##     ##   ## ##   ##     ## ##    ##
  //#    ##     ##  ##   ##  ##     ## ##
  //#    ##     ## ##     ## ########   ######
  //#     ##   ##  ######### ##   ##         ##
  //#      ## ##   ##     ## ##    ##  ##    ##
  //#       ###    ##     ## ##     ##  ######

  return describe("variable expression consumer", function () {
    let variableProvider, consumerDisposable;

    beforeEach(async function () {
      variableProvider = {
        name: "todo",
        regexpString: "(TODO):\\s*([^;\\n]+)",
      };

      await project.initialize();
    });

    afterEach(async () => (consumerDisposable != null ? consumerDisposable.dispose() : undefined));

    it("updates the project variables when consumed", async function (testContext) {
      const variableSpy = testContext.mock.fn();

      project.onDidUpdateVariables(variableSpy);

      lumine.config.set("color-inline.delayBeforeScan", 0);
      lumine.config.set("color-inline.sourceNames", ["**/*.txt"]);

      await conditionPromise(() => variableSpy.mock.callCount() > 1, "variables updated");

      // The baseline is measured rather than written down. It used to be
      // asserted as a fixed 6, which only held while the rescan was still
      // half-applied: narrowing sourceNames evicts the variables of every file
      // that no longer matches, and four of that six were colour variables from
      // the sass and styl files the new pattern excludes. What this spec is
      // really about is the delta either side of consuming the service.
      const baseline = await settledVariableCount();
      const colorBaseline = project.getColorVariables().length;

      consumerDisposable = colors.consumeVariableExpressions(variableProvider);

      await conditionPromise(
        () => variableSpy.mock.callCount() > 2,
        "variables updated after service consumed",
      );

      // `TODO: foo` in variable-consumer-sample.txt, and it is not a colour.
      assert.deepEqual(project.getVariables().length, baseline + 1);
      assert.deepEqual(project.getColorVariables().length, colorBaseline);

      await consumerDisposable.dispose();

      await conditionPromise(
        () => variableSpy.mock.callCount() > 3,
        "variables updated after service disposed",
      );

      assert.deepEqual(project.getVariables().length, baseline);
      assert.deepEqual(project.getColorVariables().length, colorBaseline);
    });

    return describe("when an array of expressions is passed", () =>
      it("updates the project variables when consumed", async function () {
        let previousVariablesCount = null;
        lumine.config.set("color-inline.delayBeforeScan", 0);

        // This used to wait for the count to hit 45 and then 6 -- two totals
        // measured while the rescan was still evicting the sass and styl
        // variables the new pattern excludes. Waiting for the count to stop
        // moving is the same intent without depending on where it stops, but
        // it has to see the rescan start first, or two reads taken before it
        // begins look just as settled as two taken after it finishes.
        const beforeChange = project.getVariables().length;
        lumine.config.set("color-inline.sourceNames", ["**/*.txt"]);
        await conditionPromise(() => project.getVariables().length !== beforeChange);

        const baseline = await settledVariableCount();
        const colorBaseline = project.getColorVariables().length;
        previousVariablesCount = baseline;

        consumerDisposable = colors.consumeVariableExpressions({
          expressions: [variableProvider],
        });

        await conditionPromise(
          () => project.getVariables().length !== previousVariablesCount,
          "variables updated after service consumed",
        );

        assert.deepEqual(project.getVariables().length, baseline + 1);
        assert.deepEqual(project.getColorVariables().length, colorBaseline);

        previousVariablesCount = project.getVariables().length;

        await consumerDisposable.dispose();

        await conditionPromise(
          () => project.getVariables().length !== previousVariablesCount,
          "variables updated after service disposed",
        );

        assert.deepEqual(project.getVariables().length, baseline);
        assert.deepEqual(project.getColorVariables().length, colorBaseline);
      }));
  });
});
