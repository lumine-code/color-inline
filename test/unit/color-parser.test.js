"use strict";

const { describe, it, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const { checkColor } = require("../../spec/helpers/matchers");
const ColorContext = require("../../lib/colors/color-context");
const registry = require("../../lib/colors/color-expressions");

const invalid = Symbol("invalid color");

// A missing expression returns undefined. A recognized expression with
// invalid arguments returns a Color whose isValid() is false.
function examples(scope, cases) {
  for (const [expression, expected, bindings] of cases) {
    const context = bindings ? " with " + JSON.stringify(bindings) : "";
    const outcome =
      expected === undefined
        ? "unrecognized"
        : expected === invalid
          ? "invalid"
          : JSON.stringify(expected);
    it(`${expression}${context} → ${outcome}`, () => {
      const variables = Object.entries(bindings ?? {}).map(([name, definition]) => ({
        name,
        path: "/path/to/file.styl",
        value: definition.color ?? definition,
        isColor: typeof definition === "object",
      }));
      const colorVariables = variables.filter((v) => v.isColor);
      const { parser } = new ColorContext({ variables, colorVariables, registry });
      const result = parser.parse(expression, scope);
      if (expected === undefined) assert.equal(result, undefined);
      else if (expected === invalid) assert.equal(result.isValid(), false);
      else if (Array.isArray(expected)) checkColor(result, ...expected);
      else checkColor(result, expected);
    });
  }
}

describe("ColorParser", () => {
  beforeEach((t) => {
    const named = registry.getExpression("color-inline:named_colors");
    const original = named.scopes;
    named.scopes = ["*"];
    registry.removeExpression("color-inline:variables");
    t.after(() => {
      named.scopes = original;
      registry.removeExpression("color-inline:variables");
    });
  });
  examples("less", [
    [
      "@list-item-height",
      undefined,
      {
        "@text-height": "@scale-b-xxl * 1rem",
        "@component-line-height": "@text-height",
        "@list-item-height": "@component-line-height",
      },
    ],
    ["$text-color !default", [0, 255, 255], { "$text-color": { color: "cyan" } }],
    ["c", undefined, { c: "c" }],
    ["c", undefined, { c: "d", d: "e", e: "c" }],
    ["#ff7f00", [255, 127, 0]],
    ["#f70", [255, 119, 0]],
    ["#ff7f00cc", [255, 127, 0, 0.8]],
    ["#f70c", [255, 119, 0, 0.8]],
    ["0xff7f00", [255, 127, 0]],
    ["0x00ff7f00", [255, 127, 0, 0]],
  ]);
  describe("in context other than css and pre-processors", () => {
    examples("xaml", [["#ccff7f00", [255, 127, 0, 0.8]]]);
  });
  examples("less", [
    ["rgb(255,127,0)", [255, 127, 0]],
    ["rgb( 255, 127, 0 )", [255, 127, 0]],
    ["rgb(\n255,\n127,\n0\n)", [255, 127, 0]],
    ["RGB(255,127,0)", [255, 127, 0]],
    ["RgB(255,127,0)", [255, 127, 0]],
    ["rGb(255,127,0)", [255, 127, 0]],
    ["rgb($r,$g,$b)", invalid],
    ["rgb($r,0,0)", invalid],
    ["rgb(0,$g,0)", invalid],
    ["rgb(0,0,$b)", invalid],
    ["rgb($r,$g,$b)", [255, 127, 0], { $r: "255", $g: "127", $b: "0" }],
    ["rgba(255,127,0,0.5)", [255, 127, 0, 0.5]],
    ["rgba(255,127,0,.5)", [255, 127, 0, 0.5]],
    ["RGBA(255,127,0,.5)", [255, 127, 0, 0.5]],
    ["rGbA(255,127,0,.5)", [255, 127, 0, 0.5]],
    ["rgba(255,127,0,)", undefined],
    ["rgba($r,$g,$b,$a)", invalid],
    ["rgba($r,0,0,0)", invalid],
    ["rgba(0,$g,0,0)", invalid],
    ["rgba(0,0,$b,0)", invalid],
    ["rgba(0,0,0,$a)", invalid],
    ["rgba($r,$g,$b,$a)", [255, 127, 0, 0.5], { $r: "255", $g: "127", $b: "0", $a: "0.5" }],
    ["rgba(green, 0.5)", [0, 128, 0, 0.5]],
    ["rgba($c,$a,)", undefined],
    ["rgba($c,$a)", invalid],
    ["rgba($c,1)", invalid],
    ["rgba($c, $r)", invalid, { $c: { color: "hsv($h, $s, $v)" }, $r: "1" }],
    ["rgba($c,$a)", [0, 128, 0, 0.5], { $c: { color: "green" }, $a: "0.5" }],
  ]);
  describe("css", () => {
    examples("css", [
      ["hsl(200,50%,50%)", [64, 149, 191]],
      ["hsl(200,50,50)", [64, 149, 191]],
      ["HSL(200,50,50)", [64, 149, 191]],
      ["hSl(200,50,50)", [64, 149, 191]],
      ["hsl(200.5,50.5,50.5)", [65, 150, 193]],
      ["hsl($h,$s,$l,)", undefined],
      ["hsl($h,$s,$l)", invalid],
      ["hsl($h,0%,0%)", invalid],
      ["hsl(0,$s,0%)", invalid],
      ["hsl(0,0%,$l)", invalid],
      ["hsl($h,$s,$l)", [64, 149, 191], { $h: "200", $s: "50%", $l: "50%" }],
    ]);
  });
  describe("less", () => {
    examples("less", [
      ["hsl(285, 0.7, 0.7)", "#cd7de8"],
      ["hsl(200,50%,50%)", [64, 149, 191]],
    ]);
  });
  examples("less", [
    ["hsla(200,50%,50%,0.5)", [64, 149, 191, 0.5]],
    ["hsla(200,50%,50%,.5)", [64, 149, 191, 0.5]],
    ["hsla(200,50,50,.5)", [64, 149, 191, 0.5]],
    ["HSLA(200,50,50,.5)", [64, 149, 191, 0.5]],
    ["HsLa(200,50,50,.5)", [64, 149, 191, 0.5]],
    ["hsla(200.5,50.5,50.5,.5)", [65, 150, 193, 0.5]],
    ["hsla(200,50%,50%,)", undefined],
    ["hsla($h,$s,$l,$a)", invalid],
    ["hsla($h,0%,0%,0)", invalid],
    ["hsla(0,$s,0%,0)", invalid],
    ["hsla(0,0%,$l,0)", invalid],
    ["hsla(0,0%,0%,$a)", invalid],
    ["hsla($h,$s,$l,$a)", [64, 149, 191, 0.5], { $h: "200", $s: "50%", $l: "50%", $a: "0.5" }],
    ["hsv(200,50%,50%)", [64, 106, 128]],
    ["HSV(200,50%,50%)", [64, 106, 128]],
    ["hSv(200,50%,50%)", [64, 106, 128]],
    ["hsb(200,50%,50%)", [64, 106, 128]],
    ["hsb(200,50,50)", [64, 106, 128]],
    ["hsb(200.5,50.5,50.5)", [64, 107, 129]],
    ["hsv($h,$s,$v,)", undefined],
    ["hsv($h,$s,$v)", invalid],
    ["hsv($h,0%,0%)", invalid],
    ["hsv(0,$s,0%)", invalid],
    ["hsv(0,0%,$v)", invalid],
    ["hsv($h,$s,$v)", [64, 106, 128], { $h: "200", $s: "50%", $v: "50%" }],
    ["hsva(200,50%,50%,0.5)", [64, 106, 128, 0.5]],
    ["hsva(200,50,50,0.5)", [64, 106, 128, 0.5]],
    ["HSVA(200,50,50,0.5)", [64, 106, 128, 0.5]],
    ["hsba(200,50%,50%,0.5)", [64, 106, 128, 0.5]],
    ["HsBa(200,50%,50%,0.5)", [64, 106, 128, 0.5]],
    ["hsva(200,50%,50%,.5)", [64, 106, 128, 0.5]],
    ["hsva(200.5,50.5,50.5,.5)", [64, 107, 129, 0.5]],
    ["hsva(200,50%,50%,)", undefined],
    ["hsva($h,$s,$v,$a)", invalid],
    ["hsva($h,0%,0%,0)", invalid],
    ["hsva(0,$s,0%,0)", invalid],
    ["hsva(0,0%,$v,0)", invalid],
    ["hsva($h,$s,$v,$a)", [64, 106, 128, 0.5], { $h: "200", $s: "50%", $v: "50%", $a: "0.5" }],
    ["hcg(200,50%,50%)", [64, 149, 191]],
    ["HCG(200,50%,50%)", [64, 149, 191]],
    ["hcg(200,50,50)", [64, 149, 191]],
    ["hcg(200.5,50.5,50.5)", [64, 150, 193]],
    ["hcg($h,$c,$g,)", undefined],
    ["hcg($h,$c,$g)", invalid],
    ["hcg($h,0%,0%)", invalid],
    ["hcg(0,$c,0%)", invalid],
    ["hcg(0,0%,$g)", invalid],
    ["hcg($h,$c,$g)", [64, 149, 191], { $h: "200", $c: "50%", $g: "50%" }],
    ["hcga(200,50%,50%,0.5)", [64, 149, 191, 0.5]],
    ["hcga(200,50,50,0.5)", [64, 149, 191, 0.5]],
    ["HCGA(200,50,50,0.5)", [64, 149, 191, 0.5]],
    ["hcga(200,50%,50%,.5)", [64, 149, 191, 0.5]],
    ["hcga(200.5,50.5,50.5,.5)", [64, 150, 193, 0.5]],
    ["hcga(200,50%,50%,)", undefined],
    ["hcga($h,$c,$g,$a)", invalid],
    ["hcga($h,0%,0%,0)", invalid],
    ["hcga(0,$c,0%,0)", invalid],
    ["hcga(0,0%,$g,0)", invalid],
    ["hcga($h,$c,$g,$a)", [64, 149, 191, 0.5], { $h: "200", $c: "50%", $g: "50%", $a: "0.5" }],
    ["hwb(210,40%,40%)", [102, 128, 153]],
    ["hwb(210,40,40)", [102, 128, 153]],
    ["HWB(210,40,40)", [102, 128, 153]],
    ["hWb(210,40,40)", [102, 128, 153]],
    ["hwb(210,40%,40%, 0.5)", [102, 128, 153, 0.5]],
    ["hwb(210.5,40.5,40.5)", [103, 128, 152]],
    ["hwb(210.5,40.5%,40.5%, 0.5)", [103, 128, 152, 0.5]],
    ["hwb($h,$w,$b,)", undefined],
    ["hwb($h,$w,$b)", invalid],
    ["hwb($h,0%,0%)", invalid],
    ["hwb(0,$w,0%)", invalid],
    ["hwb(0,0%,$b)", invalid],
    ["hwb($h,0%,0%,0)", invalid],
    ["hwb(0,$w,0%,0)", invalid],
    ["hwb(0,0%,$b,0)", invalid],
    ["hwb(0,0%,0%,$a)", invalid],
    ["hwb($h,$w,$b)", [102, 128, 153], { $h: "210", $w: "40%", $b: "40%" }],
    ["hwb($h,$w,$b,$a)", [102, 128, 153, 0.5], { $h: "210", $w: "40%", $b: "40%", $a: "0.5" }],
    ["cmyk(0,0.5,1,0)", "#ff7f00"],
    ["CMYK(0,0.5,1,0)", "#ff7f00"],
    ["cMyK(0,0.5,1,0)", "#ff7f00"],
    ["cmyk(c,m,y,k)", "#ff7f00", { c: "0", m: "0.5", y: "1", k: "0" }],
    ["cmyk(c,m,y,k)", invalid],
    ["gray(100%)", [255, 255, 255]],
    ["gray(100)", [255, 255, 255]],
    ["GRAY(100)", [255, 255, 255]],
    ["gRaY(100)", [255, 255, 255]],
    ["gray(100%, 0.5)", [255, 255, 255, 0.5]],
    ["gray($c, $a,)", undefined],
    ["gray($c, $a)", invalid],
    ["gray(0%, $a)", invalid],
    ["gray($c, 0)", invalid],
    ["gray($c, $a)", [255, 255, 255, 0.5], { $c: "100%", $a: "0.5" }],
    ["yellowgreen", "#9acd32"],
    ["YELLOWGREEN", "#9acd32"],
    ["yellowGreen", "#9acd32"],
    ["YellowGreen", "#9acd32"],
    ["yellow_green", "#9acd32"],
    ["YELLOW_GREEN", "#9acd32"],
    [">YELLOW_GREEN", "#9acd32"],
    ["darken(cyan, 20%)", [0, 153, 153]],
    ["darken(  rgb(255,255,255)  ,  100%  )", [0, 0, 0]],
    ["darken(cyan, 20)", [0, 153, 153]],
    ["darken(#fff, 100%)", [0, 0, 0]],
    ["darken(cyan, $r)", invalid],
    ["darken($c, $r)", invalid, { $c: { color: "hsv($h, $s, $v)" }, $r: "1" }],
    ["darken($c, $r)", [0, 153, 153], { $c: { color: "cyan" }, $r: "20%" }],
    [
      "darken($a, $r)",
      [0, 153, 153],
      { $a: { color: "rgba($c, 1)" }, $c: { color: "cyan" }, $r: "20%" },
    ],
    ["lighten(cyan, 20%)", [102, 255, 255]],
    ["lighten(cyan, 20)", [102, 255, 255]],
    ["lighten(#000, 100%)", [255, 255, 255]],
    ["lighten(cyan, $r)", invalid],
    ["lighten($c, $r)", invalid, { $c: { color: "hsv($h, $s, $v)" }, $r: "1" }],
    ["lighten($c, $r)", [102, 255, 255], { $c: { color: "cyan" }, $r: "20%" }],
    [
      "lighten($a, $r)",
      [102, 255, 255],
      { $a: { color: "rgba($c, 1)" }, $c: { color: "cyan" }, $r: "20%" },
    ],
    ["transparentize(cyan, 50%)", [0, 255, 255, 0.5]],
    ["transparentize(cyan, 50)", [0, 255, 255, 0.5]],
    ["transparentize(cyan, 0.5)", [0, 255, 255, 0.5]],
    ["transparentize(cyan, .5)", [0, 255, 255, 0.5]],
    ["fadeout(cyan, 0.5)", [0, 255, 255, 0.5]],
    ["fade-out(cyan, 0.5)", [0, 255, 255, 0.5]],
    ["fade_out(cyan, 0.5)", [0, 255, 255, 0.5]],
    ["fadeout(cyan, .5)", [0, 255, 255, 0.5]],
    ["fadeout(cyan, @r)", invalid],
    ["fadeout($c, $r)", invalid, { $c: { color: "hsv($h, $s, $v)" }, $r: "1" }],
    ["fadeout(@c, @r)", [0, 255, 255, 0.5], { "@c": { color: "cyan" }, "@r": "0.5" }],
    [
      "fadeout(@a, @r)",
      [0, 255, 255, 0.5],
      { "@a": { color: "rgba(@c, 1)" }, "@c": { color: "cyan" }, "@r": "0.5" },
    ],
    ["opacify(0x7800FFFF, 50%)", [0, 255, 255, 1]],
    ["opacify(0x7800FFFF, 50)", [0, 255, 255, 1]],
    ["opacify(0x7800FFFF, 0.5)", [0, 255, 255, 1]],
    ["opacify(0x7800FFFF, .5)", [0, 255, 255, 1]],
    ["fadein(0x7800FFFF, 0.5)", [0, 255, 255, 1]],
    ["fade-in(0x7800FFFF, 0.5)", [0, 255, 255, 1]],
    ["fade_in(0x7800FFFF, 0.5)", [0, 255, 255, 1]],
    ["fadein(0x7800FFFF, .5)", [0, 255, 255, 1]],
    ["fadein(0x7800FFFF, @r)", invalid],
    ["fadein($c, $r)", invalid, { $c: { color: "hsv($h, $s, $v)" }, $r: "1" }],
    ["fadein(@c, @r)", [0, 255, 255, 1], { "@c": { color: "0x7800FFFF" }, "@r": "0.5" }],
    [
      "fadein(@a, @r)",
      [0, 255, 255, 1],
      { "@a": { color: "rgba(@c, 1)" }, "@c": { color: "0x7800FFFF" }, "@r": "0.5" },
    ],
    ["saturate(#855, 20%)", [158, 63, 63]],
    ["saturate(#855, 20)", [158, 63, 63]],
    ["saturate(#855, 0.2)", [158, 63, 63]],
    ["saturate(#855, @r)", invalid],
    ["saturate($c, $r)", invalid, { $c: { color: "hsv($h, $s, $v)" }, $r: "1" }],
    ["saturate(@c, @r)", [158, 63, 63], { "@c": { color: "#855" }, "@r": "0.2" }],
    [
      "saturate(@a, @r)",
      [158, 63, 63],
      { "@a": { color: "rgba(@c, 1)" }, "@c": { color: "#855" }, "@r": "0.2" },
    ],
    ["desaturate(#9e3f3f, 20%)", [136, 85, 85]],
    ["desaturate(#9e3f3f, 20)", [136, 85, 85]],
    ["desaturate(#9e3f3f, 0.2)", [136, 85, 85]],
    ["desaturate(#9e3f3f, .2)", [136, 85, 85]],
    ["desaturate(#9e3f3f, @r)", invalid],
    ["desaturate($c, $r)", invalid, { $c: { color: "hsv($h, $s, $v)" }, $r: "1" }],
    ["desaturate(@c, @r)", [136, 85, 85], { "@c": { color: "#9e3f3f" }, "@r": "0.2" }],
    [
      "desaturate(@a, @r)",
      [136, 85, 85],
      { "@a": { color: "rgba(@c, 1)" }, "@c": { color: "#9e3f3f" }, "@r": "0.2" },
    ],
    ["grayscale(#9e3f3f)", [111, 111, 111]],
    ["greyscale(#9e3f3f)", [111, 111, 111]],
    ["grayscale(@c)", invalid],
    ["grayscale($c)", invalid, { $c: { color: "hsv($h, $s, $v)" } }],
    ["grayscale(@c)", [111, 111, 111], { "@c": { color: "#9e3f3f" } }],
    [
      "grayscale(@a)",
      [111, 111, 111],
      { "@a": { color: "rgba(@c, 1)" }, "@c": { color: "#9e3f3f" } },
    ],
    ["invert(#9e3f3f)", [97, 192, 192]],
    ["invert(@c)", invalid],
    ["invert($c)", invalid, { $c: { color: "hsv($h, $s, $v)" } }],
    ["invert(@c)", [97, 192, 192], { "@c": { color: "#9e3f3f" } }],
    ["invert(@a)", [97, 192, 192], { "@a": { color: "rgba(@c, 1)" }, "@c": { color: "#9e3f3f" } }],
    ["adjust-hue(#811, 45deg)", [136, 106, 17]],
    ["adjust-hue(#811, -45deg)", [136, 17, 106]],
    ["adjust-hue(#811, 45%)", [136, 106, 17]],
    ["adjust-hue(#811, -45%)", [136, 17, 106]],
    ["adjust-hue(#811, 45)", [136, 106, 17]],
    ["adjust-hue(#811, -45)", [136, 17, 106]],
    ["adjust-hue($c, $r)", invalid],
    ["adjust-hue($c, $r)", invalid, { $c: { color: "hsv($h, $s, $v)" }, $r: "1" }],
    ["adjust-hue($c, $r)", [136, 17, 106], { $c: { color: "#811" }, $r: "-45deg" }],
    [
      "adjust-hue($a, $r)",
      [136, 17, 106, 0.5],
      { $a: { color: "rgba($c, 0.5)" }, $c: { color: "#811" }, $r: "-45deg" },
    ],
    ["mix(rgb(255,0,0), blue)", [127, 0, 127]],
    ["mix(red, rgb(0,0,255), 25%)", [63, 0, 191]],
    ["mix(#ff0000, 0x0000ff)", "#7f007f"],
    ["mix(#ff0000, 0x0000ff, 25%)", "#3f00bf"],
    ["mix(red, rgb(0,0,255), 25)", [63, 0, 191]],
    ["mix($a, $b, $r)", invalid],
    [
      "mix($a, $b, $r)",
      invalid,
      { $a: { color: "hsv($h, $s, $v)" }, $b: { color: "blue" }, $r: "25%" },
    ],
    [
      "mix($a, $b, $r)",
      invalid,
      { $a: { color: "blue" }, $b: { color: "hsv($h, $s, $v)" }, $r: "25%" },
    ],
    ["mix($a, $b, $r)", [63, 0, 191], { $a: { color: "red" }, $b: { color: "blue" }, $r: "25%" }],
    [
      "mix($c, $d, $r)",
      [63, 0, 191],
      {
        $a: { color: "red" },
        $b: { color: "blue" },
        $c: { color: "rgba($a, 1)" },
        $d: { color: "rgba($b, 1)" },
        $r: "25%",
      },
    ],
  ]);
  describe("stylus and less", () => {
    examples("styl", [
      ["tint(#fd0cc7,66%)", [254, 172, 235]],
      ["tint(#fd0cc7,66)", [254, 172, 235]],
      ["tint($c,$r)", invalid],
      ["tint($c, $r)", invalid, { $c: { color: "hsv($h, $s, $v)" }, $r: "1" }],
      ["tint($c,$r)", [254, 172, 235], { $c: { color: "#fd0cc7" }, $r: "66%" }],
      [
        "tint($c,$r)",
        [254, 172, 235, 0.966],
        { $a: { color: "#fd0cc7" }, $c: { color: "rgba($a, 0.9)" }, $r: "66%" },
      ],
      ["shade(#fd0cc7,66%)", [86, 4, 67]],
      ["shade(#fd0cc7,66)", [86, 4, 67]],
      ["shade($c,$r)", invalid],
      ["shade($c, $r)", invalid, { $c: { color: "hsv($h, $s, $v)" }, $r: "1" }],
      ["shade($c,$r)", [86, 4, 67], { $c: { color: "#fd0cc7" }, $r: "66%" }],
      [
        "shade($c,$r)",
        [86, 4, 67, 0.966],
        { $a: { color: "#fd0cc7" }, $c: { color: "rgba($a, 0.9)" }, $r: "66%" },
      ],
    ]);
  });
  describe("scss and sass", () => {
    describe("with compass implementation", () => {
      examples("sass:compass", [
        ["tint(#BADA55, 42%)", "#e2efb7"],
        ["tint(#BADA55, 42)", "#e2efb7"],
        ["tint($c,$r)", invalid],
        ["tint($c, $r)", invalid, { $c: { color: "hsv($h, $s, $v)" }, $r: "1" }],
        ["tint($c,$r)", "#e2efb7", { $c: { color: "#BADA55" }, $r: "42%" }],
        [
          "tint($c,$r)",
          [226, 239, 183, 0.942],
          { $a: { color: "#BADA55" }, $c: { color: "rgba($a, 0.9)" }, $r: "42%" },
        ],
        ["shade(#663399, 42%)", "#2a1540"],
        ["shade(#663399, 42)", "#2a1540"],
        ["shade($c,$r)", invalid],
        ["shade($c, $r)", invalid, { $c: { color: "hsv($h, $s, $v)" }, $r: "1" }],
        ["shade($c,$r)", "#2a1540", { $c: { color: "#663399" }, $r: "42%" }],
        [
          "shade($c,$r)",
          [0x2a, 0x15, 0x40, 0.942],
          { $a: { color: "#663399" }, $c: { color: "rgba($a, 0.9)" }, $r: "42%" },
        ],
      ]);
    });
    describe("with bourbon implementation", () => {
      examples("sass:bourbon", [
        ["tint(#BADA55, 42%)", [214, 233, 156]],
        ["tint(#BADA55, 42)", [214, 233, 156]],
        ["tint($c,$r)", invalid],
        ["tint($c, $r)", invalid, { $c: { color: "hsv($h, $s, $v)" }, $r: "1" }],
        ["tint($c,$r)", [214, 233, 156], { $c: { color: "#BADA55" }, $r: "42%" }],
        [
          "tint($c,$r)",
          [214, 233, 156, 0.942],
          { $a: { color: "#BADA55" }, $c: { color: "rgba($a, 0.9)" }, $r: "42%" },
        ],
        ["shade(#663399, 42%)", [59, 29, 88]],
        ["shade(#663399, 42)", [59, 29, 88]],
        ["shade($c,$r)", invalid],
        ["shade($c, $r)", invalid, { $c: { color: "hsv($h, $s, $v)" }, $r: "1" }],
        ["shade($c,$r)", [59, 29, 88], { $c: { color: "#663399" }, $r: "42%" }],
        [
          "shade($c,$r)",
          [59, 29, 88, 0.942],
          { $a: { color: "#663399" }, $c: { color: "rgba($a, 0.9)" }, $r: "42%" },
        ],
      ]);
    });
  });
  examples("less", [
    ["adjust-color(#102030, $red: -5, $blue: 5)", [11, 32, 53]],
    ["adjust-color(hsl(25, 100%, 80%), $lightness: -30%, $alpha: -0.4)", [255, 106, 0, 0.6]],
    ["adjust-color($c, $red: $a, $blue: $b)", invalid],
    [
      "adjust-color($d, $red: $a, $blue: $b)",
      invalid,
      { $a: "-5", $b: "5", $d: { color: "rgba($c, 1)" } },
    ],
    [
      "adjust-color($c, $red: $a, $blue: $b)",
      [11, 32, 53],
      { $a: "-5", $b: "5", $c: { color: "#102030" } },
    ],
    [
      "adjust-color($d, $red: $a, $blue: $b)",
      [11, 32, 53],
      { $a: "-5", $b: "5", $c: { color: "#102030" }, $d: { color: "rgba($c, 1)" } },
    ],
    ["scale-color(rgb(200, 150, 170), $green: -40%, $blue: 70%)", [200, 90, 230]],
    ["change-color(rgb(200, 150, 170), $green: 40, $blue: 70)", [200, 40, 70]],
    ["scale-color($c, $green: $a, $blue: $b)", invalid],
    [
      "scale-color($d, $green: $a, $blue: $b)",
      invalid,
      { $a: "-40%", $b: "70%", $d: { color: "rgba($c, 1)" } },
    ],
    [
      "scale-color($c, $green: $a, $blue: $b)",
      [200, 90, 230],
      { $a: "-40%", $b: "70%", $c: { color: "rgb(200, 150, 170)" } },
    ],
    [
      "scale-color($d, $green: $a, $blue: $b)",
      [200, 90, 230],
      { $a: "-40%", $b: "70%", $c: { color: "rgb(200, 150, 170)" }, $d: { color: "rgba($c, 1)" } },
    ],
    ["spin(#F00, 120)", [0, 255, 0]],
    ["spin(#F00, 120deg)", [0, 255, 0]],
    ["spin(#F00, -120)", [0, 0, 255]],
    ["spin(#F00, -120deg)", [0, 0, 255]],
    ["spin(@c, @a)", [0, 255, 0], { "@c": { color: "#F00" }, "@a": "120" }],
    ["spin(@c, @a)", invalid, { "@a": "120" }],
    ["spin(@c, @a,)", undefined],
    ["fade(#F00, 0.5)", [255, 0, 0, 0.5]],
    ["fade(#F00, 50%)", [255, 0, 0, 0.5]],
    ["fade(#F00, 50)", [255, 0, 0, 0.5]],
    ["fade(@c, @a)", [255, 0, 0, 0.5], { "@c": { color: "#F00" }, "@a": "0.5" }],
    ["fade(@c, @a)", invalid, { "@a": "0.5" }],
    ["fade(@c, @a,)", undefined],
    ["contrast(#bbbbbb)", [0, 0, 0]],
    ["contrast(#333333)", [255, 255, 255]],
    ["contrast(#bbbbbb, rgb(20,20,20))", [20, 20, 20]],
    ["contrast(#333333, rgb(20,20,20), rgb(140,140,140))", [140, 140, 140]],
    ["contrast(#666666, rgb(20,20,20), rgb(140,140,140), 13%)", [140, 140, 140]],
    ["contrast(@base)", [0, 0, 0], { "@base": { color: "#bbbbbb" } }],
    ["contrast(@base)", [255, 255, 255], { "@base": { color: "#333333" } }],
    [
      "contrast(@base, @dark)",
      [20, 20, 20],
      { "@base": { color: "#bbbbbb" }, "@dark": { color: "rgb(20,20,20)" } },
    ],
    [
      "contrast(@base, @dark, @light)",
      [140, 140, 140],
      {
        "@base": { color: "#333333" },
        "@dark": { color: "rgb(20,20,20)" },
        "@light": { color: "rgb(140,140,140)" },
      },
    ],
    [
      "contrast(@base, @dark, @light, @threshold)",
      [140, 140, 140],
      {
        "@base": { color: "#666666" },
        "@dark": { color: "rgb(20,20,20)" },
        "@light": { color: "rgb(140,140,140)" },
        "@threshold": "13%",
      },
    ],
    ["contrast(@base)", invalid],
    ["contrast(@base, @dark)", invalid],
    ["contrast(@base, @dark, @light)", invalid],
    ["contrast(@base, @dark, @light, @threshold)", invalid],
    ["multiply(#ff6600, 0x666666)", "#662900"],
    [
      "multiply(@base, @modifier)",
      "#662900",
      { "@base": { color: "#ff6600" }, "@modifier": { color: "#666666" } },
    ],
    ["multiply(@base, @modifier)", invalid],
    ["screen(#ff6600, 0x666666)", "#ffa366"],
    [
      "screen(@base, @modifier)",
      "#ffa366",
      { "@base": { color: "#ff6600" }, "@modifier": { color: "#666666" } },
    ],
    ["screen(@base, @modifier)", invalid],
    ["overlay(#ff6600, 0x666666)", "#ff5200"],
    [
      "overlay(@base, @modifier)",
      "#ff5200",
      { "@base": { color: "#ff6600" }, "@modifier": { color: "#666666" } },
    ],
    ["overlay(@base, @modifier)", invalid],
    ["softlight(#ff6600, 0x666666)", "#ff5a00"],
    [
      "softlight(@base, @modifier)",
      "#ff5a00",
      { "@base": { color: "#ff6600" }, "@modifier": { color: "#666666" } },
    ],
    ["softlight(@base, @modifier)", invalid],
    ["hardlight(#ff6600, 0x666666)", "#cc5200"],
    [
      "hardlight(@base, @modifier)",
      "#cc5200",
      { "@base": { color: "#ff6600" }, "@modifier": { color: "#666666" } },
    ],
    ["hardlight(@base, @modifier)", invalid],
    ["difference(#ff6600, 0x666666)", "#990066"],
    ["difference(#ff6600,)()", invalid],
    [
      "difference(@base, @modifier)",
      "#990066",
      { "@base": { color: "#ff6600" }, "@modifier": { color: "#666666" } },
    ],
    ["difference(@base, @modifier)", invalid],
    ["exclusion(#ff6600, 0x666666)", "#997a66"],
    [
      "exclusion(@base, @modifier)",
      "#997a66",
      { "@base": { color: "#ff6600" }, "@modifier": { color: "#666666" } },
    ],
    ["exclusion(@base, @modifier)", invalid],
    ["average(#ff6600, 0x666666)", "#b36633"],
    [
      "average(@base, @modifier)",
      "#b36633",
      { "@base": { color: "#ff6600" }, "@modifier": { color: "#666666" } },
    ],
    ["average(@base, @modifier)", invalid],
    [
      "average(@gradient-b, @gradient-mean)",
      "#00a287",
      {
        "@gradient-a": { color: "#00d38b" },
        "@gradient-b": { color: "#009285" },
        "@gradient-mean": { color: "average(@gradient-a, @gradient-b)" },
      },
    ],
    ["negation(#ff6600, 0x666666)", "#99cc66"],
    [
      "negation(@base, @modifier)",
      "#99cc66",
      { "@base": { color: "#ff6600" }, "@modifier": { color: "#666666" } },
    ],
    ["negation(@base, @modifier)", invalid],
    ["blend(rgba(#FFDE00,.42), 0x19C261)", "#7ace38"],
    [
      "blend(@top, @bottom)",
      "#7ace38",
      { "@top": { color: "rgba(#FFDE00,.42)" }, "@bottom": { color: "0x19C261" } },
    ],
    ["blend(@top, @bottom)", invalid],
    ["complement(red)", "#00ffff"],
    ["complement(@base)", "#00ffff", { "@base": { color: "red" } }],
    ["complement(@base)", invalid],
    ["transparentify(#808080)", [0, 0, 0, 0.5]],
    ["transparentify(#414141, black)", [255, 255, 255, 0.25]],
    ["transparentify(#91974C, 0xF34949, 0.5)", [47, 229, 79, 0.5]],
    ["transparentify(a)", [0, 0, 0, 0.5], { a: { color: "#808080" } }],
    [
      "transparentify(a, b, 0.5)",
      [47, 229, 79, 0.5],
      { a: { color: "#91974C" }, b: { color: "#F34949" } },
    ],
    ["transparentify(a)", invalid],
    ["red(#000, 255)", [255, 0, 0]],
    ["red(a, b)", [255, 0, 0], { a: { color: "#000" }, b: "255" }],
    ["red(a, b)", invalid],
    ["green(#000, 255)", [0, 255, 0]],
    ["green(a, b)", [0, 255, 0], { a: { color: "#000" }, b: "255" }],
    ["green(a, b)", invalid],
    ["blue(#000, 255)", [0, 0, 255]],
    ["blue(a, b)", [0, 0, 255], { a: { color: "#000" }, b: "255" }],
    ["blue(a, b)", invalid],
    ["alpha(#000, 0.5)", [0, 0, 0, 0.5]],
    ["alpha(a, b)", [0, 0, 0, 0.5], { a: { color: "#000" }, b: "0.5" }],
    ["alpha(a, b)", invalid],
    ["hue(#00c, 90deg)", [0x66, 0xcc, 0]],
    ["hue(a, b)", [0x66, 0xcc, 0], { a: { color: "#00c" }, b: "90deg" }],
    ["hue(a, b)", invalid],
    ["saturation(#00c, 50%)", [0x33, 0x33, 0x99]],
    ["saturation(a, b)", [0x33, 0x33, 0x99], { a: { color: "#00c" }, b: "50%" }],
    ["saturation(a, b)", invalid],
    ["lightness(#00c, 80%)", [0x99, 0x99, 0xff]],
    ["lightness(a, b)", [0x99, 0x99, 0xff], { a: { color: "#00c" }, b: "80%" }],
    ["lightness(a, b)", invalid],
  ]);
  describe("CSS color function", () => {
    examples("css", [
      ["color(#fd0cc7 tint(66%))", [254, 172, 236]],
      ["COLOR(#fd0cc7 tint(66%))", [254, 172, 236]],
      ["cOlOr(#fd0cc7 tint(66%))", [254, 172, 236]],
      ["color(var(--foo) tint(66%))", [254, 172, 236], { "var(--foo)": { color: "#fd0cc7" } }],
    ]);
  });
  describe("lua color", () => {
    examples("lua", [
      ["Color(255, 0, 0, 255)", [255, 0, 0]],
      ["Color(r, g, b, a)", [255, 0, 0], { r: "255", g: "0", b: "0", a: "255" }],
      ["Color(r, g, b, a)", invalid],
    ]);
  });
  describe("elm-lang support", () => {
    examples("elm", [
      ["rgba 255 0 0 1", [255, 0, 0]],
      ["rgba r g b a", [255, 0, 0], { r: "255", g: "0", b: "0", a: "1" }],
      ["rgba r g b a", invalid],
      ["rgb 255 0 0", [255, 0, 0]],
      ["rgb r g b", [255, 0, 0], { r: "255", g: "0", b: "0" }],
      ["rgb r g b", invalid],
      ["hsla (degrees 200) 50 50 0.5", [64, 149, 191, 0.5]],
      ["hsla (degrees h) s l a", [64, 149, 191, 0.5], { h: "200", s: "50", l: "50", a: "0.5" }],
      ["hsla (degrees h) s l a", invalid],
      ["hsla 3.49 50 50 0.5", [64, 149, 191, 0.5]],
      ["hsla h s l a", [64, 149, 191, 0.5], { h: "3.49", s: "50", l: "50", a: "0.5" }],
      ["hsla h s l a", invalid],
      ["hsl (degrees 200) 50 50", [64, 149, 191]],
      ["hsl (degrees h) s l", [64, 149, 191], { h: "200", s: "50", l: "50" }],
      ["hsl (degrees h) s l", invalid],
      ["hsl 3.49 50 50", [64, 149, 191]],
      ["hsl h s l", [64, 149, 191], { h: "3.49", s: "50", l: "50" }],
      ["hsl h s l", invalid],
      ["grayscale 1", [0, 0, 0]],
      ["greyscale 0.5", [127, 127, 127]],
      ["grayscale 0", [255, 255, 255]],
      ["grayscale g", [127, 127, 127], { g: "0.5" }],
      ["grayscale g", invalid],
      ["complement rgb 255 0 0", "#00ffff"],
      ["complement base", "#00ffff", { base: { color: "red" } }],
      ["complement base", invalid],
    ]);
  });
  describe("latex support", () => {
    examples("tex", [
      ["[gray]{1}", "#ffffff"],
      ["[rgb]{1,0.5,0}", "#ff7f00"],
      ["[RGB]{255,127,0}", "#ff7f00"],
      ["[cmyk]{0,0.5,1,0}", "#ff7f00"],
      ["[HTML]{ff7f00}", "#ff7f00"],
      ["{blue}", "#0000ff"],
      ["{blue!20}", "#ccccff"],
      ["{blue!20!black}", "#000033"],
      ["{blue!20!black!30!green}", "#00590f"],
    ]);
  });
  describe("qt support", () => {
    examples("qml", [["Qt.rgba(1.0,1.0,0,0.5)", [255, 255, 0, 0.5]]]);
  });
  describe("qt cpp support", () => {
    examples("cpp", [["Qt.rgba(1.0,1.0,0,0.5)", [255, 255, 0, 0.5]]]);
  });
});
