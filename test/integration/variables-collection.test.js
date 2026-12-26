const { checkColor } = require("../../spec/helpers/matchers");
const { describe, beforeEach, it } = require("node:test");
const assert = require("node:assert/strict");
const { isDeepStrictEqual } = require("node:util");
const path = require("path");

const VariablesCollection = require("../../lib/variables-collection");

// Variables bucket under their path, and a restored one is normalised to this
// platform's spelling so a rescan -- which reports what the scanner found --
// replaces the right bucket. The expectation is built the same way rather than
// as a POSIX literal that could only ever match on a POSIX machine.
const FOO_PATH = path.normalize("/path/to/foo.styl");

describe("VariablesCollection", function () {
  let collection, changeSpy;

  const createVar = (name, value, range, path, line) => ({
    name,
    value,
    range,
    path,
    line,
  });

  return describe("with an empty collection", function () {
    beforeEach(function (t) {
      collection = new VariablesCollection();
      changeSpy = t.mock.fn();
      return collection.onDidChange(changeSpy);
    });

    //#       ###    ########  ########
    //#      ## ##   ##     ## ##     ##
    //#     ##   ##  ##     ## ##     ##
    //#    ##     ## ##     ## ##     ##
    //#    ######### ##     ## ##     ##
    //#    ##     ## ##     ## ##     ##
    //#    ##     ## ########  ########

    describe("::addMany", function () {
      beforeEach(() =>
        collection.addMany([
          createVar("foo", "#fff", [0, 10], "/path/to/foo.styl", 1),
          createVar("bar", "0.5", [12, 20], "/path/to/foo.styl", 2),
          createVar("baz", "foo", [22, 30], "/path/to/foo.styl", 3),
          createVar("bat", "bar", [32, 40], "/path/to/foo.styl", 4),
          createVar("bab", "bat", [42, 50], "/path/to/foo.styl", 5),
        ]),
      );

      it("stores them in the collection", () => assert.deepEqual(collection.length, 5));

      it("detects that two of the variables are color variables", () =>
        assert.deepEqual(collection.getColorVariables().length, 2));

      it("dispatches a change event", function () {
        assert.ok(changeSpy.mock.callCount() > 0);

        const arg = changeSpy.mock.calls.at(-1).arguments[0];
        assert.deepEqual(arg.created.length, 5);
        assert.equal(arg.destroyed, undefined);
        return assert.equal(arg.updated, undefined);
      });

      it("stores the names of the variables", () =>
        assert.deepEqual(
          collection.variableNames.sort(),
          ["foo", "bar", "baz", "bat", "bab"].sort(),
        ));

      it("builds a dependencies map", () =>
        assert.deepEqual(collection.dependencyGraph, {
          foo: ["baz"],
          bar: ["bat"],
          bat: ["bab"],
        }));

      describe("appending an already existing variable", function () {
        beforeEach(() =>
          collection.addMany([createVar("foo", "#fff", [0, 10], "/path/to/foo.styl", 1)]),
        );

        it("leaves the collection untouched", function () {
          assert.deepEqual(collection.length, 5);
          return assert.deepEqual(collection.getColorVariables().length, 2);
        });

        return it("does not trigger an update event", () =>
          assert.deepEqual(changeSpy.mock.callCount(), 1));
      });

      return describe("appending an already existing variable with a different value", function () {
        describe("that has a different range", function () {
          beforeEach(() =>
            collection.addMany([createVar("foo", "#aabbcc", [0, 14], "/path/to/foo.styl", 1)]),
          );

          it("leaves the collection untouched", function () {
            assert.deepEqual(collection.length, 5);
            return assert.deepEqual(collection.getColorVariables().length, 2);
          });

          it("updates the existing variable value", function () {
            const variable = collection.find({
              name: "foo",
              path: "/path/to/foo.styl",
            });
            assert.deepEqual(variable.value, "#aabbcc");
            assert.ok(variable.isColor);
            return checkColor(variable.color, "#aabbcc");
          });

          return it("emits a change event", function () {
            assert.deepEqual(changeSpy.mock.callCount(), 2);

            const arg = changeSpy.mock.calls.at(-1).arguments[0];
            assert.equal(arg.created, undefined);
            assert.equal(arg.destroyed, undefined);
            return assert.deepEqual(arg.updated.length, 2);
          });
        });

        describe("that has a different range and a different line", function () {
          beforeEach(() =>
            collection.addMany([createVar("foo", "#abc", [52, 64], "/path/to/foo.styl", 6)]),
          );

          it("appends the new variables", function () {
            assert.deepEqual(collection.length, 6);
            return assert.deepEqual(collection.getColorVariables().length, 3);
          });

          it("stores the two variables", function () {
            const variables = collection.findAll({
              name: "foo",
              path: "/path/to/foo.styl",
            });
            return assert.deepEqual(variables.length, 2);
          });

          return it("emits a change event", function () {
            assert.deepEqual(changeSpy.mock.callCount(), 2);

            const arg = changeSpy.mock.calls.at(-1).arguments[0];
            assert.deepEqual(arg.created.length, 1);
            assert.equal(arg.destroyed, undefined);
            return assert.deepEqual(arg.updated.length, 1);
          });
        });

        describe("that is still a color", function () {
          beforeEach(() =>
            collection.addMany([createVar("foo", "#abc", [0, 10], "/path/to/foo.styl", 1)]),
          );

          it("leaves the collection untouched", function () {
            assert.deepEqual(collection.length, 5);
            return assert.deepEqual(collection.getColorVariables().length, 2);
          });

          it("updates the existing variable value", function () {
            const variable = collection.find({
              name: "foo",
              path: "/path/to/foo.styl",
            });
            assert.deepEqual(variable.value, "#abc");
            assert.ok(variable.isColor);
            return checkColor(variable.color, "#abc");
          });

          return it("emits a change event", function () {
            assert.deepEqual(changeSpy.mock.callCount(), 2);

            const arg = changeSpy.mock.calls.at(-1).arguments[0];
            assert.equal(arg.created, undefined);
            assert.equal(arg.destroyed, undefined);
            return assert.deepEqual(arg.updated.length, 2);
          });
        });

        describe("that is no longer a color", function () {
          beforeEach(() =>
            collection.addMany([createVar("foo", "20px", [0, 10], "/path/to/foo.styl", 1)]),
          );

          it("leaves the collection variables untouched", () =>
            assert.deepEqual(collection.length, 5));

          it("affects the colors variables within the collection", () =>
            assert.deepEqual(collection.getColorVariables().length, 0));

          it("updates the existing variable value", function () {
            const variable = collection.find({
              name: "foo",
              path: "/path/to/foo.styl",
            });
            assert.deepEqual(variable.value, "20px");
            return assert.ok(!variable.isColor);
          });

          it("updates the variables depending on the changed variable", function () {
            const variable = collection.find({
              name: "baz",
              path: "/path/to/foo.styl",
            });
            return assert.ok(!variable.isColor);
          });

          return it("emits a change event", function () {
            const arg = changeSpy.mock.calls.at(-1).arguments[0];
            assert.deepEqual(changeSpy.mock.callCount(), 2);

            assert.equal(arg.created, undefined);
            assert.equal(arg.destroyed, undefined);
            return assert.deepEqual(arg.updated.length, 2);
          });
        });

        describe("that breaks a dependency", function () {
          beforeEach(() =>
            collection.addMany([createVar("baz", "#abc", [22, 30], "/path/to/foo.styl", 3)]),
          );

          it("leaves the collection untouched", function () {
            assert.deepEqual(collection.length, 5);
            return assert.deepEqual(collection.getColorVariables().length, 2);
          });

          it("updates the existing variable value", function () {
            const variable = collection.find({
              name: "baz",
              path: "/path/to/foo.styl",
            });
            assert.deepEqual(variable.value, "#abc");
            assert.ok(variable.isColor);
            return checkColor(variable.color, "#abc");
          });

          return it("updates the dependencies graph", () =>
            assert.deepEqual(collection.dependencyGraph, {
              bar: ["bat"],
              bat: ["bab"],
            }));
        });

        return describe("that adds a dependency", function () {
          beforeEach(() =>
            collection.addMany([
              createVar("baz", "transparentize(foo, bar)", [22, 30], "/path/to/foo.styl", 3),
            ]),
          );

          it("leaves the collection untouched", function () {
            assert.deepEqual(collection.length, 5);
            return assert.deepEqual(collection.getColorVariables().length, 2);
          });

          it("updates the existing variable value", function () {
            const variable = collection.find({
              name: "baz",
              path: "/path/to/foo.styl",
            });
            assert.deepEqual(variable.value, "transparentize(foo, bar)");
            assert.ok(variable.isColor);
            return checkColor(variable.color, 255, 255, 255, 0.5);
          });

          return it("updates the dependencies graph", () =>
            assert.deepEqual(collection.dependencyGraph, {
              foo: ["baz"],
              bar: ["bat", "baz"],
              bat: ["bab"],
            }));
        });
      });
    });

    //#    ########  ######## ##     ##  #######  ##     ## ########
    //#    ##     ## ##       ###   ### ##     ## ##     ## ##
    //#    ##     ## ##       #### #### ##     ## ##     ## ##
    //#    ########  ######   ## ### ## ##     ## ##     ## ######
    //#    ##   ##   ##       ##     ## ##     ##  ##   ##  ##
    //#    ##    ##  ##       ##     ## ##     ##   ## ##   ##
    //#    ##     ## ######## ##     ##  #######     ###    ########

    describe("::removeMany", function () {
      beforeEach(() =>
        collection.addMany([
          createVar("foo", "#fff", [0, 10], "/path/to/foo.styl", 1),
          createVar("bar", "0.5", [12, 20], "/path/to/foo.styl", 2),
          createVar("baz", "foo", [22, 30], "/path/to/foo.styl", 3),
          createVar("bat", "bar", [32, 40], "/path/to/foo.styl", 4),
          createVar("bab", "bat", [42, 50], "/path/to/foo.styl", 5),
        ]),
      );

      describe("with variables that were not colors", function () {
        beforeEach(() =>
          collection.removeMany([
            createVar("bat", "bar", [32, 40], "/path/to/foo.styl", 4),
            createVar("bab", "bat", [42, 50], "/path/to/foo.styl", 5),
          ]),
        );

        it("removes the variables from the collection", () =>
          assert.deepEqual(collection.length, 3));

        it("dispatches a change event", function () {
          assert.ok(changeSpy.mock.callCount() > 0);

          const arg = changeSpy.mock.calls.at(-1).arguments[0];
          assert.equal(arg.created, undefined);
          assert.deepEqual(arg.destroyed.length, 2);
          return assert.equal(arg.updated, undefined);
        });

        it("stores the names of the variables", () =>
          assert.deepEqual(collection.variableNames.sort(), ["foo", "bar", "baz"].sort()));

        it("updates the variables per path map", () =>
          assert.deepEqual(collection.variablesByPath["/path/to/foo.styl"].length, 3));

        return it("updates the dependencies map", () =>
          assert.deepEqual(collection.dependencyGraph, {
            foo: ["baz"],
          }));
      });

      return describe("with variables that were referenced by a color variable", function () {
        beforeEach(() =>
          collection.removeMany([createVar("foo", "#fff", [0, 10], "/path/to/foo.styl", 1)]),
        );

        it("removes the variables from the collection", function () {
          assert.deepEqual(collection.length, 4);
          return assert.deepEqual(collection.getColorVariables().length, 0);
        });

        it("dispatches a change event", function () {
          assert.ok(changeSpy.mock.callCount() > 0);

          const arg = changeSpy.mock.calls.at(-1).arguments[0];
          assert.equal(arg.created, undefined);
          assert.deepEqual(arg.destroyed.length, 1);
          return assert.deepEqual(arg.updated.length, 1);
        });

        it("stores the names of the variables", () =>
          assert.deepEqual(collection.variableNames.sort(), ["bar", "baz", "bat", "bab"].sort()));

        it("updates the variables per path map", () =>
          assert.deepEqual(collection.variablesByPath["/path/to/foo.styl"].length, 4));

        return it("updates the dependencies map", () =>
          assert.deepEqual(collection.dependencyGraph, {
            bar: ["bat"],
            bat: ["bab"],
          }));
      });
    });

    //#    ##     ## ########  ########     ###    ######## ########
    //#    ##     ## ##     ## ##     ##   ## ##      ##    ##
    //#    ##     ## ##     ## ##     ##  ##   ##     ##    ##
    //#    ##     ## ########  ##     ## ##     ##    ##    ######
    //#    ##     ## ##        ##     ## #########    ##    ##
    //#    ##     ## ##        ##     ## ##     ##    ##    ##
    //#     #######  ##        ########  ##     ##    ##    ########

    describe("::updatePathCollection", function () {
      beforeEach(() =>
        collection.addMany([
          createVar("foo", "#fff", [0, 10], "/path/to/foo.styl", 1),
          createVar("bar", "0.5", [12, 20], "/path/to/foo.styl", 2),
          createVar("baz", "foo", [22, 30], "/path/to/foo.styl", 3),
          createVar("bat", "bar", [32, 40], "/path/to/foo.styl", 4),
          createVar("bab", "bat", [42, 50], "/path/to/foo.styl", 5),
        ]),
      );

      describe("when a new variable is added", function () {
        beforeEach(() =>
          collection.updatePathCollection("/path/to/foo.styl", [
            createVar("foo", "#fff", [0, 10], "/path/to/foo.styl", 1),
            createVar("bar", "0.5", [12, 20], "/path/to/foo.styl", 2),
            createVar("baz", "foo", [22, 30], "/path/to/foo.styl", 3),
            createVar("bat", "bar", [32, 40], "/path/to/foo.styl", 4),
            createVar("bab", "bat", [42, 50], "/path/to/foo.styl", 5),
            createVar("baa", "#f00", [52, 60], "/path/to/foo.styl", 6),
          ]),
        );

        return it("detects the addition and leave the rest of the collection unchanged", function () {
          assert.deepEqual(collection.length, 6);
          assert.deepEqual(collection.getColorVariables().length, 3);
          assert.deepEqual(changeSpy.mock.calls.at(-1).arguments[0].created.length, 1);
          assert.equal(changeSpy.mock.calls.at(-1).arguments[0].destroyed, undefined);
          return assert.equal(changeSpy.mock.calls.at(-1).arguments[0].updated, undefined);
        });
      });

      describe("when a variable is removed", function () {
        beforeEach(() =>
          collection.updatePathCollection("/path/to/foo.styl", [
            createVar("foo", "#fff", [0, 10], "/path/to/foo.styl", 1),
            createVar("bar", "0.5", [12, 20], "/path/to/foo.styl", 2),
            createVar("baz", "foo", [22, 30], "/path/to/foo.styl", 3),
            createVar("bat", "bar", [32, 40], "/path/to/foo.styl", 4),
          ]),
        );

        return it("removes the variable that is not present in the new array", function () {
          assert.deepEqual(collection.length, 4);
          assert.deepEqual(collection.getColorVariables().length, 2);
          assert.deepEqual(changeSpy.mock.calls.at(-1).arguments[0].destroyed.length, 1);
          assert.equal(changeSpy.mock.calls.at(-1).arguments[0].created, undefined);
          return assert.equal(changeSpy.mock.calls.at(-1).arguments[0].updated, undefined);
        });
      });

      return describe("when a new variable is changed", function () {
        beforeEach(() =>
          collection.updatePathCollection("/path/to/foo.styl", [
            createVar("foo", "#fff", [0, 10], "/path/to/foo.styl", 1),
            createVar("bar", "0.5", [12, 20], "/path/to/foo.styl", 2),
            createVar("baz", "foo", [22, 30], "/path/to/foo.styl", 3),
            createVar("bat", "#abc", [32, 40], "/path/to/foo.styl", 4),
            createVar("bab", "bat", [42, 50], "/path/to/foo.styl", 5),
          ]),
        );

        return it("detects the update", function () {
          assert.deepEqual(collection.length, 5);
          assert.deepEqual(collection.getColorVariables().length, 4);
          assert.deepEqual(changeSpy.mock.calls.at(-1).arguments[0].updated.length, 2);
          assert.equal(changeSpy.mock.calls.at(-1).arguments[0].destroyed, undefined);
          return assert.equal(changeSpy.mock.calls.at(-1).arguments[0].created, undefined);
        });
      });
    });

    describe("project collection updates", function () {
      it("keeps defaults-file color words available when named colors are scoped to sources", function () {
        const registry = require("../../lib/color-expressions");
        const namedColors = registry.getExpression("color-inline:named_colors");
        const scopes = namedColors.scopes;
        namedColors.scopes = ["css", "less"];
        try {
          collection.add({
            ...createVar("@accent", "red", [0, 10], path.normalize("/path/to/.color-inline"), 1),
            scope: "color-inline",
          });
          checkColor(collection.getVariableByName("@accent").color, 255, 0, 0);
          assert.deepEqual(
            collection.getContext().scopeFromFileName("/path/to/.color-inline"),
            "*",
          );
        } finally {
          namedColors.scopes = scopes;
        }
      });

      it("evaluates source functions in their language and configured Sass dialect", function () {
        const sassPath = path.normalize("/path/to/colors.scss");
        collection.sassScopeSuffix = "compass";
        collection.addMany([
          createVar("$base", "#ff0000", [0, 10], sassPath, 1),
          createVar("$tint", "tint(tint($base, 25%), 25%)", [12, 22], sassPath, 2),
        ]);

        checkColor(collection.getVariableByName("$tint").color, 255, 239, 239);
        collection.sassScopeSuffix = "bourbon";
        collection.evaluateVariableColor(collection.getVariableByName("$tint"), true);
        checkColor(collection.getVariableByName("$tint").color, 255, 111, 111);
      });

      it("uses a scanner's explicit source scope while resolving nested aliases", function () {
        const fixturePath = path.normalize("/path/to/source.txt");
        collection.addMany([
          { ...createVar("$base", "#ff0000", [0, 10], fixturePath, 1), scope: "scss:compass" },
          {
            ...createVar("$tint", "tint($base, 25%)", [12, 22], fixturePath, 2),
            scope: "scss:compass",
          },
        ]);

        checkColor(collection.getVariableByName("$tint").color, 255, 191, 191);
        collection.addMany([
          { ...createVar("$base", "#ff0000", [0, 10], fixturePath, 1), scope: "scss:bourbon" },
          {
            ...createVar("$tint", "tint($base, 25%)", [12, 22], fixturePath, 2),
            scope: "scss:bourbon",
          },
        ]);
        collection.evaluateVariableColor(collection.getVariableByName("$tint"), true);
        checkColor(collection.getVariableByName("$tint").color, 255, 63, 63);
      });

      it("removes variables from a rescanned path that now contains none", function () {
        const otherPath = path.normalize("/path/to/other.styl");
        collection.addMany([
          createVar("removed", "#fff", [0, 10], FOO_PATH, 1),
          createVar("retained", "#000", [0, 10], otherPath, 1),
        ]);

        collection.updateCollection(
          [createVar("retained", "#000", [0, 10], otherPath, 1)],
          [FOO_PATH, otherPath],
        );

        assert.deepEqual(collection.getVariablesForPath(FOO_PATH), []);
        assert.deepEqual(
          collection.getVariablesForPath(otherPath).map((v) => v.name),
          ["retained"],
        );
        assert.deepEqual(
          collection.getVariables().map((v) => v.name),
          ["retained"],
        );
      });

      it("keeps last-definition and default precedence when a definition is removed", function () {
        const first = createVar("shared", "#f00", [0, 10], FOO_PATH, 1);
        const second = createVar("shared", "#0f0", [12, 22], FOO_PATH, 2);
        const fallback = createVar("shared", "#00f", [0, 10], "/path/to/.color-inline", 1);
        fallback.default = true;
        collection.addMany([first, second, fallback]);
        collection.add(createVar("alias", "shared", [24, 34], FOO_PATH, 3));
        checkColor(collection.getVariableByName("alias").color, "#0f0");

        collection.remove(second);
        checkColor(collection.getVariableByName("alias").color, "#f00");
        collection.remove(first);
        checkColor(collection.getVariableByName("alias").color, "#00f");
        collection.remove(fallback);
        assert.ok(!collection.getVariableByName("alias").isColor);
      });

      it("does not scan every declaration for each unique name in a large source", function (t) {
        const variables = Array.from({ length: 512 }, (_, index) =>
          createVar(`color${index}`, "#abcdef", [index * 20, index * 20 + 18], FOO_PATH, index),
        );
        collection.updateCollection(variables);
        t.mock.method(collection, "compareVariables");
        collection.updateCollection(variables.map((variable) => ({ ...variable })));

        assert.deepEqual(collection.getColorVariables().length, 512);
        assert.ok(collection.compareVariables.mock.callCount() < 2048);
        assert.deepEqual(changeSpy.mock.callCount(), 1);
      });

      it("replaces an alias dependency even when both declarations have the same color", function () {
        collection.addMany([
          createVar("first", "#f00", [0, 10], FOO_PATH, 1),
          createVar("second", "#f00", [12, 22], FOO_PATH, 2),
          createVar("alias", "first", [24, 34], FOO_PATH, 3),
        ]);
        collection.add(createVar("alias", "second", [24, 34], FOO_PATH, 3));

        assert.equal(collection.dependencyGraph.first, undefined);
        assert.deepEqual(collection.dependencyGraph.second, ["alias"]);
        assert.deepEqual(collection.getVariableByName("alias").color.variables, ["second"]);
        collection.add(createVar("first", "#00f", [0, 10], FOO_PATH, 1));
        checkColor(collection.getVariableByName("alias").color, "#f00");
        collection.add(createVar("second", "#0f0", [12, 22], FOO_PATH, 2));
        checkColor(collection.getVariableByName("alias").color, "#0f0");
      });

      it("retains a shared dependency while another declaration still references it", function () {
        const first = createVar("alias", "base", [12, 22], FOO_PATH, 2);
        const second = createVar("alias", "base", [24, 34], "/path/to/other.styl", 3);
        collection.addMany([createVar("base", "#f00", [0, 10], FOO_PATH, 1), first, second]);

        collection.remove(first);
        assert.deepEqual(collection.dependencyGraph.base, ["alias"]);
        collection.add(createVar("base", "#00f", [0, 10], FOO_PATH, 1));
        checkColor(second.color, "#00f");
        collection.remove(second);
        assert.equal(collection.dependencyGraph.base, undefined);
      });

      it("yields during a project update and publishes the completed batch once", async function (t) {
        const timers = [];
        t.mock.method(window, "setTimeout", (callback) => timers.push(callback));
        t.mock.method(
          Date,
          "now",
          (
            (values) => () =>
              values.shift()
          )([0, 0, 9]),
        );
        const pending = collection.updateCollectionAsync([
          createVar("base", "#abcdef", [0, 10], FOO_PATH, 1),
          createVar("alias", "base", [12, 22], FOO_PATH, 2),
          createVar("literal", "2px", [24, 34], FOO_PATH, 3),
        ]);

        assert.deepEqual(timers.length, 1);
        assert.equal(changeSpy.mock.callCount(), 0);
        Date.now.mock.mockImplementation(() => 9);
        timers.shift()();
        await pending;

        assert.deepEqual(collection.length, 3);
        checkColor(collection.getVariableByName("alias").color, "#abcdef");
        assert.deepEqual(changeSpy.mock.callCount(), 1);
        assert.deepEqual(changeSpy.mock.calls.at(-1).arguments[0].created.length, 3);
      });

      it("cancels a yielded project update without publishing a partial batch", async function (t) {
        const timers = [];
        let abort = false;
        t.mock.method(window, "setTimeout", (callback) => timers.push(callback));
        t.mock.method(
          Date,
          "now",
          (
            (values) => () =>
              values.shift()
          )([0, 0, 9]),
        );
        const pending = collection.updateCollectionAsync(
          [
            createVar("base", "#abcdef", [0, 10], FOO_PATH, 1),
            createVar("alias", "base", [12, 22], FOO_PATH, 2),
          ],
          undefined,
          { shouldAbort: () => abort },
        );

        assert.deepEqual(timers.length, 1);
        abort = true;
        timers.shift()();

        assert.equal(await pending, null);
        assert.equal(changeSpy.mock.callCount(), 0);
      });

      it("finishes reference cleanup when a competing deletion interrupts a yielded removal", function () {
        collection.addMany([
          createVar("first", "#f00", [0, 10], FOO_PATH, 1),
          createVar("second", "#00f", [12, 22], FOO_PATH, 2),
        ]);
        const steps = collection.updateCollectionSteps([], [FOO_PATH], true);
        steps.next(); // Group the requested path.
        steps.next(); // Find the first retired declaration.
        steps.next(); // Find the second retired declaration.
        steps.next(); // Remove the first declaration's indexes, then yield.

        collection.deleteVariablesForPaths([FOO_PATH]);
        steps.return();

        assert.deepEqual(collection.getVariables(), []);
        assert.deepEqual(collection.getVariablesForPath(FOO_PATH), []);
        assert.deepEqual(collection.variableNames, []);
        assert.deepEqual(collection.variableNameCounts.size, 0);
        assert.deepEqual(collection.variablesByName.size, 0);
        collection.add(createVar("first", "#0f0", [0, 10], FOO_PATH, 1));
        assert.deepEqual(collection.getVariablesForPath(FOO_PATH).length, 1);
        checkColor(collection.getVariableByName("first").color, "#0f0");
      });

      it("keeps a reset collection intact when an obsolete removal is cancelled", function () {
        collection.add(createVar("first", "#f00", [0, 10], FOO_PATH, 1));
        const steps = collection.updateCollectionSteps([], [FOO_PATH], true);
        steps.next();
        steps.next();
        steps.next();
        collection.reset();
        collection.add(createVar("first", "#0f0", [0, 10], FOO_PATH, 1));

        steps.return();

        assert.deepEqual(collection.getVariablesForPath(FOO_PATH).length, 1);
        assert.deepEqual(collection.variableNames, ["first"]);
        assert.deepEqual(collection.variableNameCounts.get("first"), 1);
        checkColor(collection.getVariableByName("first").color, "#0f0");
      });

      it("mirrors worker colors and references without reevaluating or replacing variables", async function (t) {
        collection.addMany([
          createVar("base", "#f00", [0, 10], FOO_PATH, 1),
          createVar("alias", "base", [12, 22], FOO_PATH, 2),
        ]);
        const base = collection.getVariableByName("base");
        const alias = collection.getVariableByName("alias");
        const aliasId = alias.id;
        t.mock.method(collection, "evaluateVariableColor");
        const content = [
          {
            ...createVar("base", "#00f", [0, 10], FOO_PATH, 1),
            isColor: true,
            color: [0, 0, 255, 1],
            variables: [],
          },
          {
            ...createVar("alias", "base", [12, 22], FOO_PATH, 2),
            isColor: true,
            color: [0, 0, 255, 1],
            variables: ["base"],
          },
        ];

        await collection.updateCollectionAsync(content, [FOO_PATH], { preEvaluated: true });

        assert.equal(collection.getVariableByName("base"), base);
        assert.equal(collection.getVariableByName("alias"), alias);
        assert.deepEqual(alias.id, aliasId);
        checkColor(alias.color, "#00f");
        assert.deepEqual(alias.color.variables, ["base"]);
        assert.deepEqual(collection.dependencyGraph.base, ["alias"]);
        assert.equal(collection.evaluateVariableColor.mock.callCount(), 0);
        assert.deepEqual(content[0].color, [0, 0, 255, 1]);
        assert.deepEqual(content[1].variables, ["base"]);

        await collection.updateCollectionAsync(
          [createVar("alias", "base", [12, 22], FOO_PATH, 2)],
          [FOO_PATH],
          { preEvaluated: true },
        );
        assert.equal(collection.getVariableByName("base"), undefined);
        assert.equal(collection.getVariableByName("alias"), alias);
        assert.ok(!alias.isColor);
        assert.deepEqual(collection.getColorVariables(), []);
        assert.equal(collection.evaluateVariableColor.mock.callCount(), 0);
      });
    });

    //#    ########  ########  ######  ########  #######  ########  ########
    //#    ##     ## ##       ##    ##    ##    ##     ## ##     ## ##
    //#    ##     ## ##       ##          ##    ##     ## ##     ## ##
    //#    ########  ######    ######     ##    ##     ## ########  ######
    //#    ##   ##   ##             ##    ##    ##     ## ##   ##   ##
    //#    ##    ##  ##       ##    ##    ##    ##     ## ##    ##  ##
    //#    ##     ## ########  ######     ##     #######  ##     ## ########

    describe("::initialize", function () {
      it("restores dependency references without scanning the growing name array", function (t) {
        const includes = t.mock.fn(Array.prototype.includes);
        collection.variableNames.includes = includes;
        for (let index = 0; index < 2048; index++) {
          collection.restoreVariable(createVar(`name${index}`, "literal", [0, 1], FOO_PATH, index));
        }
        collection.restoreVariable(createVar("alias", "name0", [0, 1], FOO_PATH, 2048));

        assert.deepEqual(collection.dependencyGraph.name0, ["alias"]);
        assert.equal(includes.mock.callCount(), 0);
      });

      it("keeps a dependency name until its last definition has been removed", function () {
        const first = createVar("shared", "1", [0, 1], FOO_PATH, 1);
        const second = createVar("shared", "2", [2, 3], FOO_PATH, 2);
        collection.addMany([first, second]);

        collection.remove(first);
        assert.deepEqual(collection.getVariableDependencies({ value: "shared" }), ["shared"]);
        collection.remove(second);
        assert.deepEqual(collection.getVariableDependencies({ value: "shared" }), []);

        collection.restoreVariable(createVar("shared", "1", [0, 1], FOO_PATH, 1));
        collection.reset();
        assert.deepEqual(collection.getVariableDependencies({ value: "shared" }), []);
      });

      it("yields while restoring a collection that exceeds one frame", function (t) {
        const frames = [];
        const content = [
          createVar("foo", "#fff", [0, 10], "/path/to/foo.styl", 1),
          createVar("bar", "foo", [12, 20], "/path/to/foo.styl", 2),
          createVar("baz", "0.5", [22, 30], "/path/to/foo.styl", 3),
        ];

        t.mock.method(lumine.views, "updateDocument", (callback) => {
          frames.push(callback);
        });
        t.mock.method(
          Date,
          "now",
          (
            (values) => () =>
              values.shift()
          )([0, 0, 17]),
        );

        collection.initialized = false;
        collection.initialize(content);

        assert.deepEqual(collection.length, 1);
        assert.ok(!collection.initialized);
        assert.deepEqual(content.length, 3);
        assert.deepEqual(frames.length, 1);

        Date.now.mock.mockImplementation(() => 17);
        frames.shift()();

        assert.deepEqual(collection.length, 3);
        assert.ok(collection.initialized);
      });
    });

    describe("::evaluateVariables", function () {
      it("yields while reevaluating stable variables that exceed one frame", function (t) {
        const frames = [];
        collection.addMany([
          createVar("foo", "#fff", [0, 10], "/path/to/foo.styl", 1),
          createVar("bar", "#000", [12, 22], "/path/to/foo.styl", 2),
          createVar("baz", "#abc", [24, 34], "/path/to/foo.styl", 3),
        ]);
        t.mock.method(lumine.views, "updateDocument", (callback) => {
          frames.push(callback);
        });
        t.mock.method(
          Date,
          "now",
          (
            (values) => () =>
              values.shift()
          )([0, 0, 17]),
        );
        t.mock.method(collection, "evaluateVariableColor", () => {});
        const complete = t.mock.fn();

        collection.evaluateVariables(collection.getVariables(), complete);

        assert.deepEqual(collection.evaluateVariableColor.mock.callCount(), 1);
        assert.deepEqual(frames.length, 1);
        assert.equal(complete.mock.callCount(), 0);

        Date.now.mock.mockImplementation(() => 17);
        frames.shift()();

        assert.deepEqual(collection.evaluateVariableColor.mock.callCount(), 3);
        assert.ok(
          ((calls, expected) => calls.some((call) => isDeepStrictEqual(call.arguments, expected)))(
            complete.mock.calls,
            [[]],
          ),
        );
      });
    });

    describe("::dispose", function () {
      it("stops restoration after its collection has been disposed", function (t) {
        const frames = [];
        t.mock.method(lumine.views, "updateDocument", (callback) => frames.push(callback));
        t.mock.method(
          Date,
          "now",
          (
            (values) => () =>
              values.shift()
          )([0, 0, 17]),
        );
        collection.initialized = false;
        const initialized = t.mock.fn();
        collection.onceInitialized(initialized);
        collection.initialize([
          createVar("first", "1px", [0, 10], FOO_PATH, 1),
          createVar("second", "2px", [12, 22], FOO_PATH, 2),
        ]);
        assert.deepEqual(collection.length, 1);
        assert.deepEqual(frames.length, 1);

        collection.dispose();
        frames.shift()();

        assert.deepEqual(collection.length, 1);
        assert.equal(initialized.mock.callCount(), 0);
      });

      it("stops pending reevaluation without registering colors or invoking completion", function (t) {
        collection.addMany([
          createVar("first", "1px", [0, 10], FOO_PATH, 1),
          createVar("second", "2px", [12, 22], FOO_PATH, 2),
        ]);
        const frames = [];
        t.mock.method(lumine.views, "updateDocument", (callback) => frames.push(callback));
        t.mock.method(
          Date,
          "now",
          (
            (values) => () =>
              values.shift()
          )([0, 0, 17]),
        );
        t.mock.method(collection, "evaluateVariableColor", (variable) => {
          variable.isColor = true;
        });
        t.mock.method(collection, "updateColorVariablesExpression");
        const complete = t.mock.fn();
        collection.evaluateVariables(collection.getVariables(), complete);
        assert.deepEqual(collection.evaluateVariableColor.mock.callCount(), 1);
        assert.deepEqual(frames.length, 1);

        collection.dispose();
        frames.shift()();

        assert.deepEqual(collection.evaluateVariableColor.mock.callCount(), 1);
        assert.equal(collection.updateColorVariablesExpression.mock.callCount(), 0);
        assert.equal(complete.mock.callCount(), 0);
      });

      it("stops a pending worker-state update without emitting a change", async function (t) {
        const timers = [];
        t.mock.method(window, "setTimeout", (callback) => timers.push(callback));
        t.mock.method(
          Date,
          "now",
          (
            (values) => () =>
              values.shift()
          )([0, 0, 9]),
        );
        const pending = collection.updateCollectionAsync([
          createVar("first", "1px", [0, 10], FOO_PATH, 1),
          createVar("second", "2px", [12, 22], FOO_PATH, 2),
        ]);
        assert.deepEqual(timers.length, 1);

        collection.dispose();
        timers.shift()();

        assert.equal(await pending, null);
        assert.equal(changeSpy.mock.callCount(), 0);
      });
    });

    describe("::serialize", function () {
      describe("with an empty collection", () =>
        it("returns an empty serialized collection", () =>
          assert.deepEqual(collection.serialize(), {
            deserializer: "VariablesCollection",
            content: [],
          })));

      describe("with a collection that contains a non-color variable", function () {
        beforeEach(() => collection.add(createVar("bar", "0.5", [12, 20], "/path/to/foo.styl", 2)));

        return it("returns the serialized collection", () =>
          assert.deepEqual(collection.serialize(), {
            deserializer: "VariablesCollection",
            content: [
              {
                name: "bar",
                value: "0.5",
                range: [12, 20],
                path: "/path/to/foo.styl",
                line: 2,
              },
            ],
          }));
      });

      describe("with a collection that contains a color variable", function () {
        beforeEach(() =>
          collection.add(createVar("bar", "#abc", [12, 20], "/path/to/foo.styl", 2)),
        );

        return it("returns the serialized collection", () =>
          assert.deepEqual(collection.serialize(), {
            deserializer: "VariablesCollection",
            content: [
              {
                name: "bar",
                value: "#abc",
                range: [12, 20],
                path: "/path/to/foo.styl",
                line: 2,
                isColor: true,
                color: [170, 187, 204, 1],
                variables: [],
              },
            ],
          }));
      });

      return describe("with a collection that contains color variables with references", function () {
        beforeEach(function () {
          collection.add(createVar("foo", "#abc", [0, 10], "/path/to/foo.styl", 1));
          return collection.add(createVar("bar", "foo", [12, 20], "/path/to/foo.styl", 2));
        });

        return it("returns the serialized collection", () =>
          assert.deepEqual(collection.serialize(), {
            deserializer: "VariablesCollection",
            content: [
              {
                name: "foo",
                value: "#abc",
                range: [0, 10],
                path: "/path/to/foo.styl",
                line: 1,
                isColor: true,
                color: [170, 187, 204, 1],
                variables: [],
              },
              {
                name: "bar",
                value: "foo",
                range: [12, 20],
                path: "/path/to/foo.styl",
                line: 2,
                isColor: true,
                color: [170, 187, 204, 1],
                variables: ["foo"],
              },
            ],
          }));
      });
    });

    return describe(".deserialize", function () {
      beforeEach(
        () =>
          (collection = VariablesCollection.deserialize({
            deserializer: "VariablesCollection",
            content: [
              {
                name: "foo",
                value: "#abc",
                range: [0, 10],
                path: "/path/to/foo.styl",
                line: 1,
                isColor: true,
                color: [170, 187, 204, 1],
                variables: [],
              },
              {
                name: "bar",
                value: "foo",
                range: [12, 20],
                path: "/path/to/foo.styl",
                line: 2,
                isColor: true,
                color: [170, 187, 204, 1],
                variables: ["foo"],
              },
              {
                name: "baz",
                value: "0.5",
                range: [22, 30],
                path: "/path/to/foo.styl",
                line: 3,
              },
            ],
          })),
      );

      it("restores the variables", function () {
        assert.deepEqual(collection.length, 3);
        return assert.deepEqual(collection.getColorVariables().length, 2);
      });

      it("leaves serialized variables reusable by another restoration", function () {
        const state = {
          content: [
            {
              name: "accent",
              value: "#abc",
              range: [0, 10],
              path: "/path/to/foo.styl",
              line: 1,
              isColor: true,
              color: [170, 187, 204, 1],
              variables: [],
            },
          ],
        };

        const first = VariablesCollection.deserialize(state);
        const second = VariablesCollection.deserialize(state);

        checkColor(first.getColorVariables()[0].color, 170, 187, 204, 1);
        checkColor(second.getColorVariables()[0].color, 170, 187, 204, 1);
        assert.deepEqual(state.content[0].color, [170, 187, 204, 1]);
        assert.deepEqual(state.content[0].variables, []);
      });

      return it("restores all the denormalized data in the collection", function () {
        assert.deepEqual(collection.variableNames, ["foo", "bar", "baz"]);
        assert.deepEqual(Object.keys(collection.variablesByPath), [FOO_PATH]);
        assert.deepEqual(collection.variablesByPath[FOO_PATH].length, 3);
        return assert.deepEqual(collection.dependencyGraph, {
          foo: ["bar"],
        });
      });
    });
  });
});
