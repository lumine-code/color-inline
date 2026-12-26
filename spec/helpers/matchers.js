const assert = require("node:assert/strict");

const closeTo = (a, b, precision) => Math.abs(b - a) < Math.pow(10, -precision) / 2;

function colorFrom(colorOrRed, green = 0, blue = 0, alpha = 1) {
  switch (typeof colorOrRed) {
    case "object":
      return colorOrRed;
    case "number":
      return { red: colorOrRed, green, blue, alpha };
    case "string": {
      const text = colorOrRed.replace(/#|0x/, "");
      const hex = parseInt(text, 16);
      switch (text.length) {
        case 8:
          return {
            red: (hex >> 16) & 0xff,
            green: (hex >> 8) & 0xff,
            blue: hex & 0xff,
            alpha: ((hex >> 24) & 0xff) / 255,
          };
        case 6:
          return { red: (hex >> 16) & 0xff, green: (hex >> 8) & 0xff, blue: hex & 0xff, alpha };
        case 3:
          return {
            red: ((hex >> 8) & 0xf) * 17,
            green: ((hex >> 4) & 0xf) * 17,
            blue: (hex & 0xf) * 17,
            alpha,
          };
        default:
          return { red: 0, green: 0, blue: 0, alpha: 1 };
      }
    }
    default:
      return { red: 0, green: 0, blue: 0, alpha: 1 };
  }
}

function checkColor(actual, ...components) {
  const expected = colorFrom(...components);
  for (const channel of ["red", "green", "blue"])
    assert.equal(Math.round(actual[channel]), expected[channel], channel);
  assert.ok(
    closeTo(actual.alpha, expected.alpha, 1),
    "Expected alpha " + expected.alpha + " but got " + actual.alpha,
  );
}
function checkComponents(actual, expected, precision = 0) {
  assert.equal(actual.length, expected.length);
  for (const [index, value] of actual.entries()) {
    assert.ok(
      closeTo(value, expected[index], precision),
      "Component " + index + " expected " + expected[index] + " but got " + value,
    );
  }
}
module.exports = { checkColor, checkComponents };
