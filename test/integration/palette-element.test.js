const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const { registerViewProvider } = require("../../spec/helpers/view-provider");
const { THEME_VARIABLES } = require("../../lib/uris");
const { change, click } = require("../../spec/helpers/events");

describe("PaletteElement", function () {
  let [nextID, palette, paletteElement, workspaceElement, colors, project] = Array.from([0]);
  let Color, Palette;

  // The counts in the grouped-palette specs were a census of upstream's fixture
  // tree and went stale as soon as a fixture was added or removed. What the
  // element actually owes is one group per file that has color variables, and,
  // with merging on, one row per distinct color in each of those groups -- plus
  // the group headers, which are list items too. Both are derived from the
  // project rather than restated as a number.
  const colorsByFile = function () {
    const byFile = new Map();
    for (const variable of project.getColorVariables()) {
      if (!byFile.has(variable.path)) byFile.set(variable.path, new Set());
      byFile.get(variable.path).add(variable.color.toCSS());
    }
    return byFile;
  };

  const createVar = (name, color, path, line, isAlternate = false) => ({
    name,
    color,
    path,
    line,
    id: nextID++,
    isAlternate,
  });

  beforeEach(async function () {
    Color = require("../../lib/colors/color");
    Palette = require("../../lib/palette/palette");
    registerViewProvider();
    workspaceElement = lumine.views.getView(lumine.workspace);
    globalThis.attachToDOM(workspaceElement);
    lumine.config.set("color-inline.delayBeforeScan", 0);
    lumine.config.set("color-inline.sourceNames", ["*.styl", "*.less"]);

    await lumine.packages.activatePackage("color-inline").then(function (pkg) {
      colors = pkg.mainModule;
      return (project = colors.getProject());
    });

    await project.initialize();
  });

  afterEach(async () => project.destroy());

  describe("as a view provider", function () {
    beforeEach(async function () {
      registerViewProvider();
      palette = new Palette([
        createVar("red", new Color("#ff0000"), "file.styl", 0),
        createVar("green", new Color("#00ff00"), "file.styl", 1),
        createVar("blue", new Color("#0000ff"), "file.styl", 2),
        createVar("redCopy", new Color("#ff0000"), "file.styl", 3),
        createVar("red_copy", new Color("#ff0000"), "file.styl", 3, true),
        createVar("red", new Color("#ff0000"), THEME_VARIABLES, 0),
      ]);

      paletteElement = lumine.views.getView(palette);
      return globalThis.attachToDOM(paletteElement);
    });

    it("is associated with the Palette model", async () =>
      assert.notEqual(paletteElement, undefined));

    it("does not render alernate form of a variable", async () =>
      assert.deepEqual(paletteElement.querySelectorAll("li").length, 5));

    return it("does not render the file link when the variable comes from a theme", async () =>
      assert.ok(
        !(
          paletteElement.querySelectorAll("li")[4].querySelector(" [data-variable-id]") instanceof
          HTMLElement
        ),
      ));
  });

  describe("when color-inline:show-palette command is triggered", function () {
    beforeEach(async function () {
      registerViewProvider();
      lumine.commands.dispatch(workspaceElement, "color-inline:show-palette");

      await conditionPromise(
        () => (paletteElement = workspaceElement.querySelector("color-inline-palette")),
      );

      palette = paletteElement.getModel();
      globalThis.attachToDOM(paletteElement);
    });

    it("opens a palette element", async () => assert.notEqual(paletteElement, undefined));

    it("creates as many list item as there is colors in the project", async function () {
      assert.notDeepEqual(paletteElement.querySelectorAll("li").length, 0);
      return assert.deepEqual(
        paletteElement.querySelectorAll("li").length,
        palette.variables.filter((v) => !v.isAlternate).length,
      );
    });

    it("binds colors with project variables", async function () {
      const projectVariables = project.getColorVariables();

      const li = paletteElement.querySelector("li");
      return assert.deepEqual(
        li.querySelector(".path").textContent,
        lumine.project.relativize(projectVariables[0].path),
      );
    });

    describe("clicking on a result path", () =>
      it("shows the variable in its file", async function (t) {
        t.mock.method(project, "showVariableInFile", () => {});

        const pathElement = paletteElement.querySelector("[data-variable-id]");

        click(pathElement);

        await conditionPromise(() => project.showVariableInFile.mock.callCount() > 0);
      }));

    describe("when the sortPaletteColors settings is set to color", function () {
      beforeEach(async () => lumine.config.set("color-inline.sortPaletteColors", "by color"));

      return it("reorders the colors", async function () {
        const sortedColors = project
          .getPalette()
          .sortedByColor()
          .filter((v) => !v.isAlternate);
        const lis = paletteElement.querySelectorAll("li");

        return (() => {
          const result = [];
          for (let i = 0; i < sortedColors.length; i++) {
            var { name } = sortedColors[i];
            result.push(assert.deepEqual(lis[i].querySelector(".name").textContent, name));
          }
          return result;
        })();
      });
    });

    describe("when the sortPaletteColors settings is set to name", function () {
      beforeEach(async () => lumine.config.set("color-inline.sortPaletteColors", "by name"));

      return it("reorders the colors", async function () {
        const sortedColors = project
          .getPalette()
          .sortedByName()
          .filter((v) => !v.isAlternate);
        const lis = paletteElement.querySelectorAll("li");

        return (() => {
          const result = [];
          for (let i = 0; i < sortedColors.length; i++) {
            var { name } = sortedColors[i];
            result.push(assert.deepEqual(lis[i].querySelector(".name").textContent, name));
          }
          return result;
        })();
      });
    });

    describe("when the groupPaletteColors setting is set to file", function () {
      beforeEach(async () => lumine.config.set("color-inline.groupPaletteColors", "by file"));

      it("renders the list with sublists for each files", async function () {
        const files = colorsByFile().size;
        assert.ok(files > 1);

        const ols = paletteElement.querySelectorAll("ol ol");
        return assert.deepEqual(ols.length, files);
      });

      it("adds a header with the file path for each sublist", async function () {
        const ols = paletteElement.querySelectorAll(".color-inline-color-group-header");
        return assert.deepEqual(ols.length, colorsByFile().size);
      });

      it("keeps group headers sticky without a scroll handler", function () {
        const header = paletteElement.querySelector(".color-inline-color-group-header");
        const style = getComputedStyle(header);

        assert.equal(style.position, "sticky");
        assert.equal(style.top, "0px");
        assert.equal(paletteElement.stickyTitle, undefined);
      });

      describe("and the sortPaletteColors is set to name", function () {
        beforeEach(async () => lumine.config.set("color-inline.sortPaletteColors", "by name"));

        return it("sorts the nested list items", async function () {
          const palettes = paletteElement.getFilesPalettes();
          const ols = paletteElement.querySelectorAll(".color-inline-color-group");
          let n = 0;

          return (() => {
            const result = [];
            for (var file in palettes) {
              palette = palettes[file];
              var ol = ols[n++];
              var lis = ol.querySelectorAll("li");
              var sortedColors = palette.sortedByName().filter((v) => !v.isAlternate);

              result.push(
                (() => {
                  const result1 = [];
                  for (let i = 0; i < sortedColors.length; i++) {
                    var { name } = sortedColors[i];
                    result1.push(assert.deepEqual(lis[i].querySelector(".name").textContent, name));
                  }
                  return result1;
                })(),
              );
            }
            return result;
          })();
        });
      });

      return describe("when the mergeColorDuplicates", function () {
        beforeEach(async () => lumine.config.set("color-inline.mergeColorDuplicates", true));

        return it("groups identical colors together", async function () {
          const byFile = colorsByFile();
          const distinct = [...byFile.values()].reduce((total, set) => total + set.size, 0);
          assert.ok(distinct < project.getColorVariables().length);

          const lis = paletteElement.querySelectorAll("li");

          return assert.deepEqual(lis.length, byFile.size + distinct);
        });
      });
    });

    describe("sorting selector", function () {
      let sortSelect;

      return describe("when changed", function () {
        beforeEach(async function () {
          registerViewProvider();
          sortSelect = paletteElement.querySelector("#sort-palette-colors");
          sortSelect.querySelector('option[value="by name"]').setAttribute("selected", "selected");

          return change(sortSelect);
        });

        return it("changes the settings value", async () =>
          assert.deepEqual(lumine.config.get("color-inline.sortPaletteColors"), "by name"));
      });
    });

    return describe("grouping selector", function () {
      let groupSelect;

      return describe("when changed", function () {
        beforeEach(async function () {
          registerViewProvider();
          groupSelect = paletteElement.querySelector("#group-palette-colors");
          groupSelect.querySelector('option[value="by file"]').setAttribute("selected", "selected");

          return change(groupSelect);
        });

        return it("changes the settings value", async () =>
          assert.deepEqual(lumine.config.get("color-inline.groupPaletteColors"), "by file"));
      });
    });
  });

  describe("when the palette settings differs from defaults", function () {
    beforeEach(async function () {
      registerViewProvider();
      lumine.config.set("color-inline.sortPaletteColors", "by name");
      lumine.config.set("color-inline.groupPaletteColors", "by file");
      return lumine.config.set("color-inline.mergeColorDuplicates", true);
    });

    return describe("when color-inline:show-palette command is triggered", function () {
      beforeEach(async function () {
        registerViewProvider();
        lumine.commands.dispatch(workspaceElement, "color-inline:show-palette");

        await conditionPromise(
          () => (paletteElement = workspaceElement.querySelector("color-inline-palette")),
        );

        palette = paletteElement.getModel();
      });

      describe("the sorting selector", () =>
        it("selects the current value", async function () {
          const sortSelect = paletteElement.querySelector("#sort-palette-colors");
          return assert.deepEqual(sortSelect.querySelector("option[selected]").value, "by name");
        }));

      describe("the grouping selector", () =>
        it("selects the current value", async function () {
          const groupSelect = paletteElement.querySelector("#group-palette-colors");
          return assert.deepEqual(groupSelect.querySelector("option[selected]").value, "by file");
        }));

      return it("checks the merge checkbox", async function () {
        const mergeCheckBox = paletteElement.querySelector("#merge-duplicates");
        return assert.ok(mergeCheckBox.checked);
      });
    });
  });

  return describe("when the project variables are modified", function () {
    let spy, initialColorCount;
    beforeEach(async function (t) {
      registerViewProvider();
      lumine.commands.dispatch(workspaceElement, "color-inline:show-palette");

      await conditionPromise(
        () => (paletteElement = workspaceElement.querySelector("color-inline-palette")),
      );

      palette = paletteElement.getModel();
      initialColorCount = palette.getColorsCount();
      spy = t.mock.fn();

      project.onDidUpdateVariables(spy);

      lumine.config.set("color-inline.sourceNames", ["*.styl", "*.less", "*.sass"]);

      await conditionPromise(() => spy.mock.callCount() > 0);
    });

    return it("updates the palette", async function () {
      assert.notDeepEqual(palette.getColorsCount(), initialColorCount);

      const lis = paletteElement.querySelectorAll("li");

      return assert.notDeepEqual(lis.length, initialColorCount);
    });
  });
});
