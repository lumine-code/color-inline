const { checkColor } = require("../../spec/helpers/matchers");
const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const { registerViewProvider } = require("../../spec/helpers/view-provider");
const { waitsForQuiet } = require("../../spec/helpers/waiters");
const os = require("os");
const fs = require("fs");
const path = require("path");

const { SERIALIZE_VERSION, SERIALIZE_MARKERS_VERSION } = require("../../lib/versions");
const jsonFixture = require("../../spec/helpers/fixtures").jsonFixture(
  require("node:path").resolve(__dirname, "../../spec"),
  "fixtures",
);
const { _click } = require("../../spec/helpers/events");

let ColorProject, ColorBuffer;

const TOTAL_VARIABLES_IN_PROJECT = 12;
const TOTAL_COLORS_VARIABLES_IN_PROJECT = 10;

describe("ColorProject", function () {
  // Processing fixtures use a real grammar; None deliberately disables this package.
  beforeEach(async () => {
    await lumine.packages.activatePackage("language-text");
  });

  let project, baseProject, _promise, rootPath, paths, eventSpy;

  // The project stores native paths, because they have to compare equal to
  // editor.getPath() when a buffer is looked up by path, so expectations are
  // built that way too rather than joined with a forward slash.
  const p = (relative) => path.join(rootPath, ...relative.split("/"));

  // A deserialized project holds exactly the strings it was serialized with,
  // and the JSON fixtures compose theirs as `#{root}` plus a literal `/`. So an
  // expectation about restored state has to be built the fixture's way, not the
  // loader's.
  // The themes the editor ships are not on the spec runner's package path, but
  // core's own theme fixtures are, and what these specs need is a real ui/syntax
  // pair to sample -- not any particular one. The mode is pinned because the
  // default follows the OS, and `theme.dark` would be the live key on a dark
  // machine.
  const FIXTURE_THEMES = ["theme-modern-ui", "theme-modern-syntax"];

  function activateFixtureThemes() {
    lumine.config.set("theme.mode", "light");
    lumine.config.set("theme.light", FIXTURE_THEMES);
  }

  // Resolved, not concatenated: the project holds the paths the scanner found,
  // which are this platform's spelling, and a `/` joined onto a Windows root
  // matches none of them.
  const fromFixture = (relative) => path.resolve(rootPath, relative);

  beforeEach(async function () {
    ColorProject = require("../../lib/color-project");
    ColorBuffer = require("../../lib/color-buffer");
    registerViewProvider();
    lumine.config.set("color-inline.sourceNames", ["*.styl"]);
    lumine.config.set("color-inline.ignoredNames", []);
    lumine.config.set("color-inline.filetypesForColorWords", ["*"]);

    const [fixturesPath] = Array.from(lumine.project.getPaths());
    rootPath = path.join(fixturesPath, "project");
    lumine.project.setPaths([rootPath]);

    return (baseProject = project =
      new ColorProject({
        ignoredNames: ["vendor/*"],
        sourceNames: ["*.less"],
        ignoredScopes: ["\\.comment"],
      }));
  });

  // Describes that restore a project reassign `project`, which used to orphan
  // the one made above: still observing the workspace, still building a color
  // buffer for every editor a later spec opens, and still calling through to
  // prototype spies those specs installed.
  afterEach(async function () {
    await project.destroy();
    if (baseProject !== project) await baseProject.destroy();
  });

  it("applies a worker snapshot before scanning the next source", async (t) => {
    await project.initialize();
    const paths = project.getPaths();
    let finishFirst;
    const snapshots = [];
    const snapshot = (name, path) => {
      const variables = project.variables.serialize().content;
      variables.push({
        name,
        path,
        value: "#abc",
        range: [0, 4],
        line: 0,
        isColor: true,
        color: [170, 187, 204, 1],
      });
      variables.preEvaluated = true;
      variables.paths = paths;
      return variables;
    };
    t.mock.method(project, "loadVariablesForPaths", (requested) => {
      snapshots.push(project.getVariables().map((variable) => variable.name));
      if (snapshots.length === 1) {
        return new Promise((resolve) => (finishFirst = resolve));
      }
      return Promise.resolve(snapshot("second-result", requested[0]));
    });
    const first = project.reloadVariablesForPath(paths[0]);
    const second = project.reloadVariablesForPath(paths[1]);
    await flushMicrotasks();
    assert.equal(snapshots.length, 1);
    finishFirst(snapshot("first-result", paths[0]));
    await Promise.all([first, second]);
    assert.ok(snapshots[1].includes("first-result"));
    assert.notEqual(project.getVariableByName("first-result"), undefined);
    assert.notEqual(project.getVariableByName("second-result"), undefined);
    assert.equal(snapshots.length, 2);
  });

  it("retries a worker snapshot after a source was removed while it was scanning", async (t) => {
    await project.initialize();
    const [removedPath, scannedPath] = project.getPaths();
    const snapshot = () => {
      const variables = project.variables.serialize().content;
      variables.preEvaluated = true;
      variables.paths = project.getPaths().slice();
      return variables;
    };
    const stale = snapshot();
    let finishScan;
    const workerStates = [];
    t.mock.method(project, "loadVariablesForPaths", () => {
      workerStates.push(project.variables.serialize().content);
      if (workerStates.length === 1) {
        return new Promise((resolve) => (finishScan = resolve));
      }
      const fresh = snapshot();
      fresh.push({
        name: "fresh-result",
        path: scannedPath,
        value: "#abc",
        range: [1000, 1004],
        line: 100,
        isColor: true,
        color: [170, 187, 204, 1],
      });
      return Promise.resolve(fresh);
    });

    const pending = project.scanAndUpdateVariables([scannedPath]);
    await flushMicrotasks();
    assert.equal(workerStates.length, 1);
    project.deleteVariablesForPath(removedPath);
    assert.deepEqual(project.getVariablesForPath(removedPath), []);
    finishScan(stale);
    await pending;

    assert.equal(workerStates.length, 2);
    assert.equal(
      workerStates[1].some((variable) => variable.path === removedPath),
      false,
    );
    assert.deepEqual(project.getVariablesForPath(removedPath), []);
    assert.notEqual(project.getVariableByName("fresh-result"), undefined);
  });

  it("rechecks a worker snapshot after waiting for the collection update queue", async (t) => {
    await project.initialize();
    const [removedPath, scannedPath] = project.getPaths();
    let releaseIngestion;
    project.variablesUpdatePromise = new Promise((resolve) => (releaseIngestion = resolve));
    let scans = 0;
    t.mock.method(project, "loadVariablesForPaths", () => {
      scans++;
      const variables = project.variables.serialize().content;
      variables.preEvaluated = true;
      variables.paths = project.getPaths().slice();
      return Promise.resolve(variables);
    });

    const pending = project.scanAndUpdateVariables([scannedPath]);
    await flushMicrotasks();
    assert.equal(scans, 1);
    project.deleteVariablesForPath(removedPath);
    releaseIngestion();
    await pending;

    assert.equal(scans, 2);
    assert.deepEqual(project.getVariablesForPath(removedPath), []);
  });

  describe(".deserialize", function () {
    it("restores nested variables without re-entering the package deserializer", function (t) {
      const state = {
        version: SERIALIZE_VERSION,
        markersVersion: SERIALIZE_MARKERS_VERSION,
        globalSourceNames: ["*.styl"],
        globalIgnoredNames: [],
        variables: {
          deserializer: "VariablesCollection",
          content: [
            {
              name: "accent",
              value: "#abc",
              range: [0, 10],
              path: "/path/to/colors.styl",
              line: 1,
              isColor: true,
              color: [170, 187, 204, 1],
              variables: [],
            },
          ],
        },
      };
      t.mock.method(lumine.deserializers, "deserialize", () => {});

      project = ColorProject.deserialize(state);

      assert.equal(lumine.deserializers.deserialize.mock.callCount(), 0);
      checkColor(project.getColorVariables()[0].color, 170, 187, 204, 1);
    });

    it("restores the project in its previous state", async function () {
      const data = {
        root: rootPath,
        timestamp: new Date().toJSON(),
        version: SERIALIZE_VERSION,
        markersVersion: SERIALIZE_MARKERS_VERSION,
      };

      const json = jsonFixture("base-project.json", data);
      project = ColorProject.deserialize(json);

      assert.notEqual(project, undefined);
      assert.deepEqual(project.getPaths(), [
        fromFixture("styles/buttons.styl"),
        fromFixture("styles/variables.styl"),
      ]);
      assert.deepEqual(project.getVariables().length, TOTAL_VARIABLES_IN_PROJECT);
      return assert.deepEqual(
        project.getColorVariables().length,
        TOTAL_COLORS_VARIABLES_IN_PROJECT,
      );
    });
  });

  describe("::initialize", function () {
    beforeEach(async function (t) {
      registerViewProvider();
      eventSpy = t.mock.fn();
      project.onDidInitialize(eventSpy);
      await project.initialize();
    });

    it("loads the paths to scan in the project", async () =>
      assert.deepEqual(project.getPaths(), [p("styles/buttons.styl"), p("styles/variables.styl")]));

    it("scans the loaded paths to retrieve the variables", async function () {
      assert.notEqual(project.getVariables(), undefined);
      return assert.deepEqual(project.getVariables().length, TOTAL_VARIABLES_IN_PROJECT);
    });

    return it("dispatches a did-initialize event", async () =>
      assert.ok(eventSpy.mock.callCount() > 0));
  });

  describe("::findAllColors", () =>
    it("returns all the colors in the legibles files of the project", async function () {
      const search = project.findAllColors();
      return assert.notEqual(search, undefined);
    }));

  //#    ##     ##    ###    ########   ######     ##    ##  #######  ########
  //#    ##     ##   ## ##   ##     ## ##    ##    ###   ## ##     ##    ##
  //#    ##     ##  ##   ##  ##     ## ##          ####  ## ##     ##    ##
  //#    ##     ## ##     ## ########   ######     ## ## ## ##     ##    ##
  //#     ##   ##  ######### ##   ##         ##    ##  #### ##     ##    ##
  //#      ## ##   ##     ## ##    ##  ##    ##    ##   ### ##     ##    ##
  //#       ###    ##     ## ##     ##  ######     ##    ##  #######     ##
  //#
  //#    ##        #######     ###    ########  ######## ########
  //#    ##       ##     ##   ## ##   ##     ## ##       ##     ##
  //#    ##       ##     ##  ##   ##  ##     ## ##       ##     ##
  //#    ##       ##     ## ##     ## ##     ## ######   ##     ##
  //#    ##       ##     ## ######### ##     ## ##       ##     ##
  //#    ##       ##     ## ##     ## ##     ## ##       ##     ##
  //#    ########  #######  ##     ## ########  ######## ########

  describe("when the variables have not been loaded yet", function () {
    describe("::serialize", () =>
      it("returns an object without paths nor variables", async function (t) {
        const date = new Date();
        t.mock.method(project, "getTimestamp", () => date);
        const expected = {
          deserializer: "ColorProject",
          timestamp: date,
          version: SERIALIZE_VERSION,
          markersVersion: SERIALIZE_MARKERS_VERSION,
          globalSourceNames: ["*.styl"],
          globalIgnoredNames: [],
          ignoredNames: ["vendor/*"],
          sourceNames: ["*.less"],
          ignoredScopes: ["\\.comment"],
        };
        return assert.deepEqual(project.serialize(), expected);
      }));

    describe("::getVariablesForPath", () =>
      it("returns undefined", async () =>
        assert.deepEqual(project.getVariablesForPath(p("styles/variables.styl")), [])));

    describe("::getVariableByName", () =>
      it("returns undefined", async () =>
        assert.equal(project.getVariableByName("foo"), undefined)));

    describe("::getVariableById", () =>
      it("returns undefined", async () => assert.equal(project.getVariableById(0), undefined)));

    describe("::getContext", () =>
      it("returns an empty context", async function () {
        assert.notEqual(project.getContext(), undefined);
        return assert.deepEqual(project.getContext().getVariablesCount(), 0);
      }));

    describe("::getPalette", () =>
      it("returns an empty palette", async function () {
        assert.notEqual(project.getPalette(), undefined);
        return assert.deepEqual(project.getPalette().getColorsCount(), 0);
      }));

    describe("::reloadVariablesForPath", function () {
      beforeEach(async function (t) {
        registerViewProvider();
        t.mock.method(project, "initialize");

        await project.reloadVariablesForPath(p("styles/variables.styl"));
      });

      return it("returns a promise hooked on the initialize promise", async () =>
        assert.ok(project.initialize.mock.callCount() > 0));
    });

    describe("::setIgnoredNames", function () {
      beforeEach(async function () {
        registerViewProvider();
        project.setIgnoredNames([]);

        await project.initialize();
      });

      return it("initializes the project with the new paths", async () =>
        assert.deepEqual(project.getVariables().length, 32));
    });

    return describe("::setSourceNames", function () {
      beforeEach(async function () {
        registerViewProvider();
        project.setSourceNames([]);

        await project.initialize();
      });

      return it("initializes the project with the new paths", async () =>
        assert.deepEqual(project.getVariables().length, 12));
    });
  });

  //#    ##     ##    ###    ########   ######
  //#    ##     ##   ## ##   ##     ## ##    ##
  //#    ##     ##  ##   ##  ##     ## ##
  //#    ##     ## ##     ## ########   ######
  //#     ##   ##  ######### ##   ##         ##
  //#      ## ##   ##     ## ##    ##  ##    ##
  //#       ###    ##     ## ##     ##  ######
  //#
  //#    ##        #######     ###    ########  ######## ########
  //#    ##       ##     ##   ## ##   ##     ## ##       ##     ##
  //#    ##       ##     ##  ##   ##  ##     ## ##       ##     ##
  //#    ##       ##     ## ##     ## ##     ## ######   ##     ##
  //#    ##       ##     ## ######### ##     ## ##       ##     ##
  //#    ##       ##     ## ##     ## ##     ## ##       ##     ##
  //#    ########  #######  ##     ## ########  ######## ########

  describe("when the project has no variables source files", function () {
    beforeEach(async function () {
      registerViewProvider();
      lumine.config.set("color-inline.sourceNames", ["*.sass"]);

      const [fixturesPath] = Array.from(lumine.project.getPaths());
      rootPath = `${fixturesPath}-no-sources`;
      lumine.project.setPaths([rootPath]);

      project = new ColorProject({});

      await project.initialize();
    });

    it("initializes the paths with an empty array", async () =>
      assert.deepEqual(project.getPaths(), []));

    return it("initializes the variables with an empty array", async () =>
      assert.deepEqual(project.getVariables(), []));
  });

  describe("when the project has custom source names defined", function () {
    beforeEach(async function () {
      registerViewProvider();
      lumine.config.set("color-inline.sourceNames", ["*.sass"]);

      const [_fixturesPath] = Array.from(lumine.project.getPaths());

      project = new ColorProject({ sourceNames: ["*.styl"] });

      await project.initialize();
    });

    it("initializes the paths with an empty array", async () =>
      assert.deepEqual(project.getPaths().length, 2));

    return it("initializes the variables with an empty array", async function () {
      assert.deepEqual(project.getVariables().length, TOTAL_VARIABLES_IN_PROJECT);
      return assert.deepEqual(
        project.getColorVariables().length,
        TOTAL_COLORS_VARIABLES_IN_PROJECT,
      );
    });
  });

  describe("when the project has looping variable definition", function () {
    beforeEach(async function () {
      registerViewProvider();
      lumine.config.set("color-inline.sourceNames", ["*.sass"]);

      const [fixturesPath] = Array.from(lumine.project.getPaths());
      rootPath = `${fixturesPath}-with-recursion`;
      lumine.project.setPaths([rootPath]);

      project = new ColorProject({});

      await project.initialize();
    });

    return it("ignores the looping definition", async function () {
      assert.deepEqual(project.getVariables().length, 5);
      return assert.deepEqual(project.getColorVariables().length, 5);
    });
  });

  describe("when the variables have been loaded", function () {
    beforeEach(async () => await project.initialize());

    describe("::serialize", () =>
      it("saves project settings without the derived paths and variables", async function (t) {
        const date = new Date();
        t.mock.method(project, "getTimestamp", () => date);
        return assert.deepEqual(project.serialize(), {
          deserializer: "ColorProject",
          ignoredNames: ["vendor/*"],
          sourceNames: ["*.less"],
          ignoredScopes: ["\\.comment"],
          timestamp: date,
          version: SERIALIZE_VERSION,
          markersVersion: SERIALIZE_MARKERS_VERSION,
          globalSourceNames: ["*.styl"],
          globalIgnoredNames: [],
        });
      }));

    describe("::getVariablesForPath", function () {
      it("returns the variables defined in the file", async () =>
        assert.deepEqual(
          project.getVariablesForPath(p("styles/variables.styl")).length,
          TOTAL_VARIABLES_IN_PROJECT,
        ));

      return describe("for a file that was ignored in the scanning process", () =>
        it("returns undefined", async () =>
          assert.deepEqual(project.getVariablesForPath(p("vendor/css/variables.less")), [])));
    });

    describe("::deleteVariablesForPath", () =>
      it("removes all the variables coming from the specified file", async function () {
        project.deleteVariablesForPath(p("styles/variables.styl"));

        return assert.deepEqual(project.getVariablesForPath(p("styles/variables.styl")), []);
      }));

    describe("::getContext", () =>
      it("returns a context with the project variables", async function () {
        assert.notEqual(project.getContext(), undefined);
        return assert.deepEqual(
          project.getContext().getVariablesCount(),
          TOTAL_VARIABLES_IN_PROJECT,
        );
      }));

    describe("::getPalette", () =>
      it("returns a palette with the colors from the project", async function () {
        assert.notEqual(project.getPalette(), undefined);
        return assert.deepEqual(project.getPalette().getColorsCount(), 10);
      }));

    describe("::showVariableInFile", () =>
      it("opens the file where is located the variable", async function (t) {
        const spy = t.mock.fn();
        lumine.workspace.onDidAddTextEditor(spy);

        project.showVariableInFile(project.getVariables()[0]);

        await conditionPromise(() => spy.mock.callCount() > 0);

        {
          const editor = lumine.workspace.getActiveTextEditor();

          assert.deepEqual(editor.getSelectedBufferRange().serialize(), [
            [1, 2],
            [1, 14],
          ]);
        }
      }));

    describe("::reloadVariablesForPath", () =>
      describe("for a file that is part of the loaded paths", function () {
        describe("where the reload finds new variables", function () {
          beforeEach(async function (t) {
            registerViewProvider();
            project.deleteVariablesForPath(p("styles/variables.styl"));

            eventSpy = t.mock.fn();
            project.onDidUpdateVariables(eventSpy);
            await project.reloadVariablesForPath(p("styles/variables.styl"));
          });

          it("scans again the file to find variables", async () =>
            assert.deepEqual(project.getVariables().length, TOTAL_VARIABLES_IN_PROJECT));

          return it("dispatches a did-update-variables event", async () =>
            assert.ok(eventSpy.mock.callCount() > 0));
        });

        return describe("where the reload finds nothing new", function () {
          beforeEach(async function (t) {
            registerViewProvider();
            eventSpy = t.mock.fn();
            project.onDidUpdateVariables(eventSpy);
            await project.reloadVariablesForPath(p("styles/variables.styl"));
          });

          it("leaves the file variables intact", async () =>
            assert.deepEqual(project.getVariables().length, TOTAL_VARIABLES_IN_PROJECT));

          return it("does not dispatch a did-update-variables event", async () =>
            assert.equal(eventSpy.mock.callCount(), 0));
        });
      }));

    describe("::reloadVariablesForPaths", function () {
      describe("for a file that is part of the loaded paths", function () {
        describe("where the reload finds new variables", function () {
          beforeEach(async function (t) {
            registerViewProvider();
            project.deleteVariablesForPaths([p("styles/variables.styl"), p("styles/buttons.styl")]);
            eventSpy = t.mock.fn();
            project.onDidUpdateVariables(eventSpy);
            await project.reloadVariablesForPaths([
              p("styles/variables.styl"),
              p("styles/buttons.styl"),
            ]);
          });

          it("scans again the file to find variables", async () =>
            assert.deepEqual(project.getVariables().length, TOTAL_VARIABLES_IN_PROJECT));

          return it("dispatches a did-update-variables event", async () =>
            assert.ok(eventSpy.mock.callCount() > 0));
        });

        return describe("where the reload finds nothing new", function () {
          beforeEach(async function (t) {
            registerViewProvider();
            eventSpy = t.mock.fn();
            project.onDidUpdateVariables(eventSpy);
            await project.reloadVariablesForPaths([
              p("styles/variables.styl"),
              p("styles/buttons.styl"),
            ]);
          });

          it("leaves the file variables intact", async () =>
            assert.deepEqual(project.getVariables().length, TOTAL_VARIABLES_IN_PROJECT));

          return it("does not dispatch a did-update-variables event", async () =>
            assert.equal(eventSpy.mock.callCount(), 0));
        });
      });

      return describe("for a file that is not part of the loaded paths", function () {
        beforeEach(async function (t) {
          registerViewProvider();
          t.mock.method(project, "loadVariablesForPath");

          await project.reloadVariablesForPath(p("vendor/css/variables.less"));
        });

        return it("does nothing", async () =>
          assert.equal(project.loadVariablesForPath.mock.callCount(), 0));
      });
    });

    describe("when a buffer with variables is open", function () {
      let editor, colorBuffer;

      // The first update to arrive after an edit is not necessarily the one the
      // edit caused: the project reloads several files and emits one of these
      // per collection change, so an update for another path can land first.
      // Waiting on the update that names this buffer's file makes the specs
      // read the collection only once their own edit has been applied to it.
      const updateFor = (key) =>
        eventSpy.mock.calls
          .map((call) => call.arguments[0])
          .find((update) => update[key]?.some((variable) => variable.path === editor.getPath()));
      beforeEach(async function (t) {
        registerViewProvider();

        await lumine.workspace.open("styles/variables.styl").then((o) => (editor = o));

        colorBuffer = project.colorBufferForEditor(editor);
        t.mock.method(colorBuffer, "scanBufferForVariables");

        await project.initialize();
        await colorBuffer.variablesAvailable();

        // Only now: opening the buffer and initializing the project each update
        // the variables themselves. A spy installed before them starts the spec
        // already satisfied, so `waiting for a nonzero count` returns before the edit
        // below has been processed and `argsFor(0)` describes the wrong update.
        eventSpy = t.mock.fn();
        project.onDidUpdateVariables(eventSpy);
      });

      it("updates the project variable with the buffer ranges", async () =>
        project.getVariables().map((variable) => assert.notEqual(variable.bufferRange, undefined)));

      describe("when a color is modified that does not affect other variables ranges", function () {
        let variablesTextRanges;
        beforeEach(async function () {
          registerViewProvider();
          variablesTextRanges = {};
          project
            .getVariablesForPath(editor.getPath())
            .forEach((variable) => (variablesTextRanges[variable.name] = variable.range));

          editor.setSelectedBufferRange([
            [1, 7],
            [1, 14],
          ]);
          editor.insertText("#336");
          editor.getBuffer().emitter.emit("did-stop-changing");

          // The edit rewrites a variable's value, so wait for the update that
          // says one was updated rather than for any update at all: a buffer's
          // colors settle over more than one round, and taking the first one to
          // arrive read the ranges from before the edit was applied.
          await conditionPromise(() => modificationUpdate() != null);
          await waitsForQuiet(() => eventSpy.mock.callCount());
        });

        const modificationUpdate = () => updateFor("updated");

        it("reloads the variables with the buffer instead of the file", async function () {
          assert.ok(colorBuffer.scanBufferForVariables.mock.callCount() > 0);
          return assert.deepEqual(project.getVariables().length, TOTAL_VARIABLES_IN_PROJECT);
        });

        it("uses the buffer ranges to detect which variables were really changed", async function () {
          assert.equal(modificationUpdate().destroyed, undefined);
          assert.equal(modificationUpdate().created, undefined);
          return assert.deepEqual(modificationUpdate().updated.length, 1);
        });

        it("updates the text range of the other variables", async () =>
          project.getVariablesForPath(p("styles/variables.styl")).forEach(function (variable) {
            if (variable.name !== "colors.red") {
              assert.deepEqual(variable.range[0], variablesTextRanges[variable.name][0] - 3);
              return assert.deepEqual(variable.range[1], variablesTextRanges[variable.name][1] - 3);
            }
          }));

        return it("dispatches a did-update-variables event", async () =>
          assert.ok(eventSpy.mock.callCount() > 0));
      });

      describe("when a text is inserted that affects other variables ranges", function () {
        let variablesTextRanges, variablesBufferRanges;
        beforeEach(async function (t) {
          registerViewProvider();
          variablesTextRanges = {};
          variablesBufferRanges = {};
          project.getVariablesForPath(editor.getPath()).forEach(function (variable) {
            variablesTextRanges[variable.name] = variable.range;
            return (variablesBufferRanges[variable.name] = variable.bufferRange);
          });

          t.mock.method(project.variables, "updateCollectionAsync");

          editor.setSelectedBufferRange([
            [0, 0],
            [0, 0],
          ]);
          editor.insertText("\n\n");
          editor.getBuffer().emitter.emit("did-stop-changing");

          await conditionPromise(
            () => project.variables.updateCollectionAsync.mock.callCount() > 0,
          );
          await project.variables.updateCollectionAsync.mock.calls.at(-1).result;
        });

        it("does not trigger a change event", async () =>
          assert.deepEqual(eventSpy.mock.callCount(), 0));

        return it("updates the range of the updated variables", async () =>
          project.getVariablesForPath(p("styles/variables.styl")).forEach(function (variable) {
            if (variable.name !== "colors.red") {
              assert.deepEqual(variable.range[0], variablesTextRanges[variable.name][0] + 2);
              assert.deepEqual(variable.range[1], variablesTextRanges[variable.name][1] + 2);
              return assert.ok(!variable.bufferRange.isEqual(variablesBufferRanges[variable.name]));
            }
          }));
      });

      describe("when a color is removed", function () {
        let variablesTextRanges;
        beforeEach(async function () {
          registerViewProvider();
          variablesTextRanges = {};
          project
            .getVariablesForPath(editor.getPath())
            .forEach((variable) => (variablesTextRanges[variable.name] = variable.range));

          editor.setSelectedBufferRange([
            [1, 0],
            [2, 0],
          ]);
          editor.insertText("");
          editor.getBuffer().emitter.emit("did-stop-changing");

          // The edit removes a variable, so wait for the update that says so
          // rather than for any update at all: a buffer's colors settle over
          // more than one round, and taking the first one to arrive read the
          // collection before the removal had been applied to it.
          await conditionPromise(() => removalUpdate() != null);
          await waitsForQuiet(() => eventSpy.mock.callCount());
        });

        const removalUpdate = () => updateFor("destroyed");

        it("reloads the variables with the buffer instead of the file", async function () {
          assert.ok(colorBuffer.scanBufferForVariables.mock.callCount() > 0);
          return assert.deepEqual(project.getVariables().length, TOTAL_VARIABLES_IN_PROJECT - 1);
        });

        it("uses the buffer ranges to detect which variables were really changed", async function () {
          assert.deepEqual(removalUpdate().destroyed.length, 1);
          assert.equal(removalUpdate().created, undefined);
          return assert.equal(removalUpdate().updated, undefined);
        });

        it("can no longer be found in the project variables", async function () {
          assert.ok(!project.getVariables().some((v) => v.name === "colors.red"));
          return assert.ok(!project.getColorVariables().some((v) => v.name === "colors.red"));
        });

        return it("dispatches a did-update-variables event", async () =>
          assert.ok(eventSpy.mock.callCount() > 0));
      });

      return describe("when all the colors are removed", function () {
        let variablesTextRanges;
        beforeEach(async function () {
          registerViewProvider();
          variablesTextRanges = {};
          project
            .getVariablesForPath(editor.getPath())
            .forEach((variable) => (variablesTextRanges[variable.name] = variable.range));

          editor.setSelectedBufferRange([
            [0, 0],
            [Infinity, Infinity],
          ]);
          editor.insertText("");
          editor.getBuffer().emitter.emit("did-stop-changing");

          // As above: wait for the update that reports the removals, not for
          // whichever update arrives first.
          await conditionPromise(() => removalUpdate() != null);
          await waitsForQuiet(() => eventSpy.mock.callCount());
        });

        const removalUpdate = () => updateFor("destroyed");

        it("removes every variable from the file", async function () {
          assert.ok(colorBuffer.scanBufferForVariables.mock.callCount() > 0);
          assert.deepEqual(project.getVariables().length, 0);

          assert.deepEqual(removalUpdate().destroyed.length, TOTAL_VARIABLES_IN_PROJECT);
          assert.equal(removalUpdate().created, undefined);
          return assert.equal(removalUpdate().updated, undefined);
        });

        it("can no longer be found in the project variables", async function () {
          assert.ok(!project.getVariables().some((v) => v.name === "colors.red"));
          return assert.ok(!project.getColorVariables().some((v) => v.name === "colors.red"));
        });

        return it("dispatches a did-update-variables event", async () =>
          assert.ok(eventSpy.mock.callCount() > 0));
      });
    });

    describe("::setIgnoredNames", function () {
      describe("with an empty array", function () {
        beforeEach(async function (t) {
          registerViewProvider();
          assert.deepEqual(project.getVariables().length, 12);

          const spy = t.mock.fn();
          project.onDidUpdateVariables(spy);
          project.setIgnoredNames([]);

          await conditionPromise(() => spy.mock.callCount() > 0);
        });

        return it("reloads the variables from the new paths", async () =>
          assert.deepEqual(project.getVariables().length, 32));
      });

      return describe("with a more restrictive array", function () {
        beforeEach(async function (t) {
          registerViewProvider();
          assert.deepEqual(project.getVariables().length, 12);

          const spy = t.mock.fn();
          project.onDidUpdateVariables(spy);
          await project.setIgnoredNames(["vendor/*", "**/*.styl"]);
        });

        return it("clears all the paths as there is no legible paths", async () =>
          assert.deepEqual(project.getPaths().length, 0));
      });
    });

    describe("when the project has multiple root directory", function () {
      beforeEach(async function () {
        registerViewProvider();
        lumine.config.set("color-inline.sourceNames", ["**/*.sass", "**/*.styl"]);

        const [fixturesPath] = Array.from(lumine.project.getPaths());
        lumine.project.setPaths([`${fixturesPath}`, `${fixturesPath}-with-recursion`]);

        project = new ColorProject({});

        await project.initialize();
      });

      return it("finds the variables from the two directories", async () =>
        assert.deepEqual(project.getVariables().length, 17));
    });

    describe("when the project has VCS ignored files", function () {
      let projectPath;
      beforeEach(async function () {
        registerViewProvider();
        lumine.config.set("color-inline.sourceNames", ["*.sass"]);

        const fixture = path.join(__dirname, "../../spec", "fixtures", "project-with-gitignore");

        projectPath = fs.mkdtempSync(path.join(os.tmpdir(), "color-inline-project"));
        const dotGitFixture = path.join(fixture, "git.git");
        const dotGit = path.join(projectPath, ".git");
        fs.cpSync(dotGitFixture, dotGit, { recursive: true });
        fs.writeFileSync(
          path.join(projectPath, ".gitignore"),
          fs.readFileSync(path.join(fixture, "git.gitignore")),
        );
        fs.writeFileSync(
          path.join(projectPath, "base.sass"),
          fs.readFileSync(path.join(fixture, "base.sass")),
        );
        fs.writeFileSync(
          path.join(projectPath, "ignored.sass"),
          fs.readFileSync(path.join(fixture, "ignored.sass")),
        );
        fs.mkdirSync(path.join(projectPath, "bower_components"));
        fs.writeFileSync(
          path.join(projectPath, "bower_components", "some-ignored-file.sass"),
          fs.readFileSync(path.join(fixture, "bower_components", "some-ignored-file.sass")),
        );

        // FIXME repo.getWorkingDirectory returns the project path prefixed with
        // /private
        return lumine.project.setPaths([projectPath]);
      });

      describe("when the ignoreVcsIgnoredPaths setting is enabled", function () {
        beforeEach(async function () {
          registerViewProvider();
          lumine.config.set("color-inline.ignoreVcsIgnoredPaths", true);
          project = new ColorProject({});

          await project.initialize();
        });

        it("finds the variables from the three files", async function () {
          assert.deepEqual(project.getVariables().length, 3);
          return assert.deepEqual(project.getPaths().length, 1);
        });

        return describe("and then disabled", function () {
          beforeEach(async function (t) {
            registerViewProvider();
            const spy = t.mock.fn();
            project.onDidUpdateVariables(spy);
            lumine.config.set("color-inline.ignoreVcsIgnoredPaths", false);

            await conditionPromise(() => spy.mock.callCount() > 0);
          });

          it("reloads the paths", async () => assert.deepEqual(project.getPaths().length, 3));

          return it("reloads the variables", async () =>
            assert.deepEqual(project.getVariables().length, 10));
        });
      });

      return describe("when the ignoreVcsIgnoredPaths setting is disabled", function () {
        beforeEach(async function () {
          registerViewProvider();
          lumine.config.set("color-inline.ignoreVcsIgnoredPaths", false);
          project = new ColorProject({});

          await project.initialize();
        });

        it("finds the variables from the three files", async function () {
          assert.deepEqual(project.getVariables().length, 10);
          return assert.deepEqual(project.getPaths().length, 3);
        });

        return describe("and then enabled", function () {
          beforeEach(async function (t) {
            registerViewProvider();
            const spy = t.mock.fn();
            project.onDidUpdateVariables(spy);
            lumine.config.set("color-inline.ignoreVcsIgnoredPaths", true);

            await conditionPromise(() => spy.mock.callCount() > 0);
          });

          it("reloads the paths", async () => assert.deepEqual(project.getPaths().length, 1));

          return it("reloads the variables", async () =>
            assert.deepEqual(project.getVariables().length, 3));
        });
      });
    });

    //#     ######  ######## ######## ######## #### ##    ##  ######    ######
    //#    ##    ## ##          ##       ##     ##  ###   ## ##    ##  ##    ##
    //#    ##       ##          ##       ##     ##  ####  ## ##        ##
    //#     ######  ######      ##       ##     ##  ## ## ## ##   ####  ######
    //#          ## ##          ##       ##     ##  ##  #### ##    ##        ##
    //#    ##    ## ##          ##       ##     ##  ##   ### ##    ##  ##    ##
    //#     ######  ########    ##       ##    #### ##    ##  ######    ######

    describe("when the sourceNames setting is changed", function () {
      let updateSpy;

      beforeEach(async function () {
        registerViewProvider();
        const originalPaths = project.getPaths();
        lumine.config.set("color-inline.sourceNames", []);

        await conditionPromise(() => project.getPaths().join(",") !== originalPaths.join(","));
      });

      it("updates the variables using the new pattern", async () =>
        assert.deepEqual(project.getVariables().length, 0));

      return describe("so that new paths are found", function () {
        beforeEach(async function (t) {
          registerViewProvider();
          updateSpy = t.mock.fn();

          const originalPaths = project.getPaths();
          project.onDidUpdateVariables(updateSpy);

          lumine.config.set("color-inline.sourceNames", ["**/*.styl"]);

          await conditionPromise(() => project.getPaths().join(",") !== originalPaths.join(","));
          await conditionPromise(() => updateSpy.mock.callCount() > 0);
        });

        return it("loads the variables from these new paths", async () =>
          assert.deepEqual(project.getVariables().length, TOTAL_VARIABLES_IN_PROJECT));
      });
    });

    describe("when the ignoredNames setting is changed", function () {
      let updateSpy;

      beforeEach(async function () {
        registerViewProvider();
        const originalPaths = project.getPaths();
        lumine.config.set("color-inline.ignoredNames", ["**/*.styl"]);

        await conditionPromise(() => project.getPaths().join(",") !== originalPaths.join(","));
      });

      it("updates the found using the new pattern", async () =>
        assert.deepEqual(project.getVariables().length, 0));

      return describe("so that new paths are found", function () {
        beforeEach(async function (t) {
          registerViewProvider();
          updateSpy = t.mock.fn();

          const originalPaths = project.getPaths();
          project.onDidUpdateVariables(updateSpy);

          lumine.config.set("color-inline.ignoredNames", []);

          await conditionPromise(() => project.getPaths().join(",") !== originalPaths.join(","));
          await conditionPromise(() => updateSpy.mock.callCount() > 0);
        });

        return it("loads the variables from these new paths", async () =>
          assert.deepEqual(project.getVariables().length, TOTAL_VARIABLES_IN_PROJECT));
      });
    });

    describe("when the extendedSearchNames setting is changed", function () {
      const [_updateSpy] = Array.from([]);

      beforeEach(async () => project.setSearchNames(["*.foo"]));

      it("updates the search names", async () =>
        assert.deepEqual(project.getSearchNames().length, 3));

      return it("serializes the setting", async () =>
        assert.deepEqual(project.serialize().searchNames, ["*.foo"]));
    });

    describe("when the ignore global config settings are enabled", function () {
      describe("for the sourceNames field", function () {
        beforeEach(async function () {
          registerViewProvider();
          project.sourceNames = ["*.foo"];
          await project.setIgnoreGlobalSourceNames(true);
        });

        it("ignores the content of the global config", async () =>
          assert.deepEqual(project.getSourceNames(), [".color-inline", "*.foo"]));

        return it("serializes the project setting", async () =>
          assert.ok(project.serialize().ignoreGlobalSourceNames));
      });

      describe("for the ignoredNames field", function () {
        beforeEach(async function () {
          registerViewProvider();
          lumine.config.set("color-inline.ignoredNames", ["*.foo"]);
          project.ignoredNames = ["*.bar"];

          return project.setIgnoreGlobalIgnoredNames(true);
        });

        it("ignores the content of the global config", async () =>
          assert.deepEqual(project.getIgnoredNames(), ["*.bar"]));

        return it("serializes the project setting", async () =>
          assert.ok(project.serialize().ignoreGlobalIgnoredNames));
      });

      describe("for the ignoredScopes field", function () {
        beforeEach(async function () {
          registerViewProvider();
          lumine.config.set("color-inline.ignoredScopes", ["\\.comment"]);
          project.ignoredScopes = ["\\.source"];

          return project.setIgnoreGlobalIgnoredScopes(true);
        });

        it("ignores the content of the global config", async () =>
          assert.deepEqual(project.getIgnoredScopes(), ["\\.source"]));

        return it("serializes the project setting", async () =>
          assert.ok(project.serialize().ignoreGlobalIgnoredScopes));
      });

      return describe("for the searchNames field", function () {
        beforeEach(async function () {
          registerViewProvider();
          lumine.config.set("color-inline.extendedSearchNames", ["*.css"]);
          project.searchNames = ["*.foo"];

          return project.setIgnoreGlobalSearchNames(true);
        });

        it("ignores the content of the global config", async () =>
          assert.deepEqual(project.getSearchNames(), ["*.less", "*.foo"]));

        return it("serializes the project setting", async () =>
          assert.ok(project.serialize().ignoreGlobalSearchNames));
      });
    });

    describe("::loadThemesVariables", function () {
      beforeEach(async function () {
        registerViewProvider();
        // A theme switch waits on real timers, and the spec clock is frozen.

        activateFixtureThemes();

        await lumine.themes.activateThemes();

        await lumine.packages.activatePackage("color-inline");
      });

      afterEach(async function () {
        lumine.themes.deactivateThemes();
        return lumine.themes.unwatchUserStylesheet();
      });

      it("samples every public color and excludes dimensions and runtime typography", function () {
        const themeVariables = project.loadThemesVariables();
        const names = lumine.themes
          .getVariables()
          .filter(({ type }) => type === "color")
          .map(({ name }) => `@${name}`);
        assert.deepEqual(
          themeVariables.map(({ name }) => name),
          names,
        );
        assert.equal(new Set(themeVariables.map(({ name }) => name)).size, names.length);
        assert.equal(document.querySelector(".color-inline-sampler"), null);
      });

      it("resolves derived colors and direct component overrides from the active cascade", function () {
        const stylesheet = lumine.styles.addStyleSheet(
          `:root {
            --text-color-success: rgb(10, 20, 30);
            --text-color-added: var(--text-color-success);
            --tooltip-background-color: rgb(40, 50, 60);
            --text-color-on-success: lch(100 0 0);
          }`,
          { priority: 3 },
        );
        try {
          const values = new Map(
            project.loadThemesVariables().map(({ name, value }) => [name, value]),
          );
          assert.equal(values.get("@text-color-added"), "rgb(10, 20, 30)");
          assert.equal(values.get("@tooltip-background-color"), "rgb(40, 50, 60)");
          assert.equal(values.get("@text-color-on-success"), "rgba(255, 255, 255, 1)");
        } finally {
          stylesheet.dispose();
        }
      });

      return it("removes the sampler when resolving a color fails", function (t) {
        const getStyle = window.getComputedStyle.bind(window);
        t.mock.method(window, "getComputedStyle", (element, ...args) => {
          if (element.parentElement?.classList.contains("color-inline-sampler")) {
            throw new Error("sampling failed");
          }
          return getStyle(element, ...args);
        });
        assert.throws(
          () => project.loadThemesVariables(),
          (error) => error instanceof Error && error.message === "sampling failed",
        );
        assert.equal(document.querySelector(".color-inline-sampler"), null);
      });
    });

    return describe("when the includeThemes setting is enabled", function () {
      let spy;
      [paths, spy] = Array.from([]);
      beforeEach(async function (t) {
        registerViewProvider();
        paths = project.getPaths();
        assert.deepEqual(project.getColorVariables().length, 10);

        activateFixtureThemes();

        await lumine.themes.activateThemes();

        await lumine.packages.activatePackage("color-inline");

        await project.initialize();

        spy = t.mock.fn();
        lumine.themes.onDidChangeActiveThemes(spy);
        await project.setIncludeThemes(true);
      });

      afterEach(async function () {
        lumine.themes.deactivateThemes();
        return lumine.themes.unwatchUserStylesheet();
      });

      it("includes the variables set for ui and syntax themes in the palette", async () =>
        assert.deepEqual(
          project.getColorVariables().length,
          TOTAL_COLORS_VARIABLES_IN_PROJECT +
            lumine.themes.getVariables().filter(({ type }) => type === "color").length,
        ));

      it("refreshes included accent colors on a system accent change and removal without a theme swap", async function (t) {
        const value = (name) =>
          project.getColorVariables().find((variable) => variable.name === name).value;
        const originalValue = value("@accent-indicator-color");
        const originalSource = lumine.config.get("theme.accentSource");
        const originalAccent = lumine.themes.systemAccentColor;
        const themeSwitches = spy.mock.callCount();
        t.mock.method(
          lumine.themes.applicationDelegate,
          "invokeApp",
          ((value) => () => {
            return value;
          })(Promise.resolve("#123456")),
        );
        try {
          lumine.config.set("theme.accentSource", "system");
          await lumine.themes.refreshSystemAccentColor();
          await flushMicrotasks();
          assert.equal(value("@accent-indicator-color"), "rgb(18, 52, 86)");
          assert.equal(value("@accent-background-color"), "rgb(18, 52, 86)");
          lumine.themes.systemAccentColor = "#654321";
          lumine.themes.applyAccentColor();
          await flushMicrotasks();
          assert.equal(value("@accent-indicator-color"), "rgb(101, 67, 33)");
          assert.equal(value("@accent-background-color"), "rgb(101, 67, 33)");
          lumine.config.set("theme.accentSource", "theme");
          lumine.themes.applyAccentColor();
          await flushMicrotasks();
          assert.equal(value("@accent-indicator-color"), originalValue);
          assert.equal(spy.mock.callCount(), themeSwitches);
        } finally {
          lumine.config.set("theme.accentSource", originalSource);
          lumine.themes.systemAccentColor = originalAccent;
          lumine.themes.applyAccentColor();
        }
      });

      it("still includes the paths from the project", async () =>
        paths.map((p) => assert.notDeepEqual(project.getPaths().indexOf(p), -1)));

      it("serializes the setting with the project", async function () {
        const serialized = project.serialize();

        return assert.deepEqual(serialized.includeThemes, true);
      });

      describe("and then disabled", function () {
        beforeEach(async () => project.setIncludeThemes(false));

        it("removes all the paths to the themes stylesheets", async () =>
          assert.deepEqual(project.getColorVariables().length, 10));

        return describe("when the active themes setting is modified", function () {
          beforeEach(async function (t) {
            registerViewProvider();
            t.mock.method(project, "loadThemesVariables");
            lumine.config.set("theme.light", [FIXTURE_THEMES[0]]);

            await conditionPromise(() => spy.mock.callCount() > 0);
          });

          return it("does not trigger a paths update", async () =>
            assert.equal(project.loadThemesVariables.mock.callCount(), 0));
        });
      });

      return describe("when the active themes setting is modified", function () {
        beforeEach(async function (t) {
          registerViewProvider();
          t.mock.method(project, "loadThemesVariables");
          lumine.config.set("theme.light", [FIXTURE_THEMES[0]]);

          await conditionPromise(() => spy.mock.callCount() > 0);
        });

        return it("triggers a paths update", async () =>
          assert.ok(project.loadThemesVariables.mock.callCount() > 0));
      });
    });
  });

  //#    ########  ########  ######  ########  #######  ########  ########
  //#    ##     ## ##       ##    ##    ##    ##     ## ##     ## ##
  //#    ##     ## ##       ##          ##    ##     ## ##     ## ##
  //#    ########  ######    ######     ##    ##     ## ########  ######
  //#    ##   ##   ##             ##    ##    ##     ## ##   ##   ##
  //#    ##    ##  ##       ##    ##    ##    ##     ## ##    ##  ##
  //#    ##     ## ########  ######     ##     #######  ##     ## ########

  return describe("when restored", function () {
    const createProject = function (params = {}) {
      const { stateFixture } = params;
      delete params.stateFixture;

      if (params.root == null) {
        params.root = rootPath;
      }
      if (params.timestamp == null) {
        params.timestamp = new Date().toJSON();
      }
      if (params.variableMarkers == null) {
        params.variableMarkers = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
      }
      if (params.colorMarkers == null) {
        params.colorMarkers = [13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24];
      }
      if (params.version == null) {
        params.version = SERIALIZE_VERSION;
      }
      if (params.markersVersion == null) {
        params.markersVersion = SERIALIZE_MARKERS_VERSION;
      }

      return ColorProject.deserialize(jsonFixture(stateFixture, params));
    };

    describe("with a timestamp more recent than the files last modification date", function () {
      beforeEach(async function () {
        registerViewProvider();
        project = createProject({
          stateFixture: "empty-project.json",
        });

        await project.initialize();
      });

      return it("does not rescans the files", async () =>
        assert.deepEqual(project.getVariables().length, 1));
    });

    describe("with a version different that the current one", function () {
      beforeEach(async function () {
        registerViewProvider();
        project = createProject({
          stateFixture: "empty-project.json",
          version: "0.0.0",
        });

        await project.initialize();
      });

      return it("drops the whole serialized state and rescans all the project", async () =>
        assert.deepEqual(project.getVariables().length, 12));
    });

    describe("with a serialized path that no longer exist", function () {
      beforeEach(async function () {
        registerViewProvider();
        project = createProject({
          stateFixture: "rename-file-project.json",
        });

        await project.initialize();
      });

      it("drops drops the non-existing and reload the paths", async () =>
        assert.deepEqual(project.getPaths(), [
          p("styles/buttons.styl"),
          p("styles/variables.styl"),
        ]));

      it("drops the variables from the removed paths", async () =>
        assert.deepEqual(project.getVariablesForPath(p("styles/foo.styl")).length, 0));

      return it("loads the variables from the new file", async () =>
        assert.deepEqual(project.getVariablesForPath(p("styles/variables.styl")).length, 12));
    });

    describe("with a sourceNames setting value different than when serialized", function () {
      beforeEach(async function () {
        registerViewProvider();
        lumine.config.set("color-inline.sourceNames", []);

        project = createProject({
          stateFixture: "empty-project.json",
        });

        await project.initialize();
      });

      return it("drops the whole serialized state and rescans all the project", async () =>
        assert.deepEqual(project.getVariables().length, 0));
    });

    describe("with a markers version different that the current one", function () {
      beforeEach(async function () {
        registerViewProvider();
        project = createProject({
          stateFixture: "empty-project.json",
          markersVersion: "0.0.0",
        });

        await project.initialize();
      });

      it("keeps the project related data", async function () {
        assert.deepEqual(project.ignoredNames, ["vendor/*"]);
        return assert.deepEqual(project.getPaths(), [
          p("styles/buttons.styl"),
          p("styles/variables.styl"),
        ]);
      });

      return it("drops the variables and buffers data", async () =>
        assert.deepEqual(project.getVariables().length, TOTAL_VARIABLES_IN_PROJECT));
    });

    describe("with a timestamp older than the files last modification date", function () {
      beforeEach(async function () {
        registerViewProvider();
        project = createProject({
          timestamp: new Date(0).toJSON(),
          stateFixture: "empty-project.json",
        });

        await project.initialize();
      });

      return it("scans again all the files that have a more recent modification date", async () =>
        assert.deepEqual(project.getVariables().length, TOTAL_VARIABLES_IN_PROJECT));
    });

    describe("with some files not saved in the project state", function () {
      beforeEach(async function () {
        registerViewProvider();
        project = createProject({
          stateFixture: "partial-project.json",
        });

        await project.initialize();
      });

      return it("detects the new files and scans them", async () =>
        assert.deepEqual(project.getVariables().length, 12));
    });

    describe("with an open editor and the corresponding buffer state", function () {
      let editor, colorBuffer;
      beforeEach(async function (t) {
        registerViewProvider();
        // The suite's own project observes the workspace as well, and would
        // build a second color buffer for the editor opened below -- one with
        // no restored state, which does have to ask for the project variables.
        // The spy is on the prototype and cannot tell the two apart.
        await baseProject.destroy();

        await lumine.workspace.open("variables.styl").then((o) => (editor = o));

        project = createProject({
          stateFixture: "open-buffer-project.json",
          id: editor.id,
        });

        t.mock.method(ColorBuffer.prototype, "variablesAvailable");

        colorBuffer = project.colorBuffersByEditorId[editor.id];
      });

      it("restores the color buffer in its previous state", async function () {
        assert.notEqual(colorBuffer, undefined);
        return assert.deepEqual(
          colorBuffer.getColorMarkers().length,
          TOTAL_COLORS_VARIABLES_IN_PROJECT,
        );
      });

      return it("does not wait for the project variables", async () =>
        assert.equal(colorBuffer.variablesAvailable.mock.callCount(), 0));
    });

    return describe("with an open editor, the corresponding buffer state and a old timestamp", function () {
      let editor, colorBuffer;
      beforeEach(async function (t) {
        registerViewProvider();
        await lumine.workspace.open("variables.styl").then((o) => (editor = o));

        t.mock.method(ColorBuffer.prototype, "updateVariableRanges");
        project = createProject({
          timestamp: new Date(0).toJSON(),
          stateFixture: "open-buffer-project.json",
          id: editor.id,
        });

        colorBuffer = project.colorBuffersByEditorId[editor.id];

        await conditionPromise(() => colorBuffer.updateVariableRanges.mock.callCount() > 0);
      });

      return it("invalidates the color buffer markers as soon as the dirty paths have been determined", async () =>
        assert.ok(colorBuffer.updateVariableRanges.mock.callCount() > 0));
    });
  });
});

//#    ########  ######## ########    ###    ##     ## ##       ########
//#    ##     ## ##       ##         ## ##   ##     ## ##          ##
//#    ##     ## ##       ##        ##   ##  ##     ## ##          ##
//#    ##     ## ######   ######   ##     ## ##     ## ##          ##
//#    ##     ## ##       ##       ######### ##     ## ##          ##
//#    ##     ## ##       ##       ##     ## ##     ## ##          ##
//#    ########  ######## ##       ##     ##  #######  ########    ##

describe("ColorProject defaults file", function () {
  let project, rootPath;
  return describe("when the project has a color-inline defaults file", function () {
    beforeEach(async function () {
      ColorProject = require("../../lib/color-project");
      registerViewProvider();
      lumine.config.set("color-inline.sourceNames", ["*.sass"]);

      const [fixturesPath] = Array.from(lumine.project.getPaths());
      rootPath = `${fixturesPath}/project-with-defaults`;
      lumine.project.setPaths([rootPath]);

      project = new ColorProject({});

      await project.initialize();
    });

    return it("loads the defaults file content", async () =>
      assert.deepEqual(project.getColorVariables().length, 12));
  });
});
