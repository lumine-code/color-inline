const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const uris = require("../../lib/uris");

describe("color-inline workspace views", () => {
  let main, previousProject, results;

  beforeEach(async (t) => {
    main = (await lumine.packages.activatePackage("color-inline")).mainModule;
    previousProject = main.project;
    results = {};
    main.project = {
      initialize: t.mock.fn(async () => {}),
      findAllColors: t.mock.fn(
        ((value) => () => {
          return value;
        })(results),
      ),
    };
  });

  afterEach(async () => {
    main.project = previousProject;
    await lumine.packages.deactivatePackage("color-inline");
  });

  it("opens search, palette, and settings through the workspace", async (t) => {
    const open = t.mock.method(lumine.workspace, "open", async (uri) => uri);

    await main.findColors();
    await main.showPalette();
    await main.showSettings();

    assert.deepEqual(
      open.mock.calls.map((call) => call.arguments),
      [
        [results],
        [uris.PALETTE, { searchAllPanes: true }],
        [uris.SETTINGS, { searchAllPanes: true }],
      ],
    );
  });
});
