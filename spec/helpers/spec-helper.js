const { beforeEach, afterEach } = require("node:test");
const registry = require("../../lib/colors/color-expressions");
const ColorInline = require("../../lib/main");

const deserializers = {
  Palette: "deserializePalette",
  ColorSearch: "deserializeColorSearch",
  ColorProject: "deserializeColorProject",
  ColorProjectElement: "deserializeColorProjectElement",
  VariablesCollection: "deserializeVariablesCollection",
};

beforeEach(function () {
  lumine.config.set("color-inline.markerType", "background");
  lumine.views.addViewProvider(ColorInline.colorInlineViewProvider);

  for (var k in deserializers) {
    var v = deserializers[k];
    lumine.deserializers.add({ name: k, deserialize: ColorInline[v] });
  }

  registry.removeExpression("color-inline:variables");

  const testContent = document.body.querySelector("#test-content");
  testContent.style.width = "100%";
  return (testContent.style.height = "100%");
});

afterEach(() => registry.removeExpression("color-inline:variables"));
