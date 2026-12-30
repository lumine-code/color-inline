"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");

const frame = () => new Promise(requestAnimationFrame);

test("moves a small selection through six thousand background swatches", async (t) => {
  const rows = 6000;
  const samples = 48;
  const warmups = 6;
  const host = lumine.workspace.getElement();
  host.style.cssText = "width:800px;height:600px";
  globalThis.attachToDOM(host);
  const file = path.join(globalThis.createTempDirectory("swatches-"), "palette.css");
  fs.writeFileSync(
    file,
    Array.from({ length: rows }, (_, i) => `.c${i} { color: #abcdef; }`).join("\n"),
  );
  await lumine.packages.activatePackage("language-text");
  const root = path.resolve(__dirname, "..");
  const pack = await lumine.packages.activatePackage(root);
  t.after(() => lumine.packages.deactivatePackage(pack.name));
  assert.equal(fs.realpathSync(pack.path), fs.realpathSync(root));
  lumine.config.set("color-inline.markerType", "background");
  const editor = await lumine.workspace.open(file);
  t.after(() => editor.destroy());
  const element = editor.getElement();
  // Match a live editor. Synchronous test rendering would lay out the
  // document inside every decoration change during the timed pass.
  element.setUpdatedSynchronously(false);
  await editor.whenGrammarSettled();
  const buffer = pack.mainModule.getProject().colorBufferForEditor(editor);
  await buffer.initialize();
  const view = lumine.views.getView(buffer);
  await globalThis.conditionPromise(
    () => view.displayedMarkers.length === rows,
    "publish every background swatch",
  );
  const middle = rows / 2;
  editor.setCursorBufferPosition([middle, 0]);
  editor.scrollToCursorPosition({ mode: "center" });
  await frame();
  await frame();
  assert.ok(element.isVisible() && element.clientHeight > 0);
  const nearby = view.displayedMarkers
    .map((marker) => ({ row: marker.getBufferRange().start.row, marker }))
    .filter(({ row }) => row >= middle - 1 && row <= middle + 2);
  assert.equal(nearby.length, 4);

  // Time the package's selection pass separately from waiting for the frame.
  const update = view.updateSelections.bind(view);
  const intersects = editor.selectionIntersectsBufferRange.bind(editor);
  const durations = [];
  let queries = 0;
  editor.selectionIntersectsBufferRange = (...args) => {
    queries++;
    return intersects(...args);
  };
  t.after(() => delete editor.selectionIntersectsBufferRange);
  t.mock.method(view, "updateSelections", () => {
    const start = performance.now();
    update();
    durations.push(performance.now() - start);
  });
  let checked = 0;
  const timings = [];
  for (let i = 0; i < warmups + samples; i++) {
    const start = middle + (i % 3) - 1;
    const end = i % 3 === 2 ? start : start + 2;
    durations.length = 0;
    queries = 0;
    editor.setSelectedBufferRange(
      [
        [start, 0],
        [end, 0],
      ],
      { reversed: i % 2 === 0 },
    );
    await frame();
    assert.ok(durations.length > 0, "selection was not published before the next frame");
    for (const { row, marker } of nearby) {
      const decoration = view.decorationByMarkerId[marker.id];
      assert.equal(
        decoration.getProperties().class.includes("-in-selection"),
        start <= row && row < end,
        `sample ${i} row ${row}`,
      );
    }
    if (i >= warmups) {
      checked += queries;
      timings.push(durations.reduce((sum, time) => sum + time, 0));
    }
  }
  timings.sort((a, b) => a - b);
  console.log(
    "LUMINE_PERF=" +
      JSON.stringify({
        scenario: "color-selection",
        parameters: { rows, samples, warmups },
        metrics: {
          selectionChecks: checked,
          selectionMedianMs: timings[samples / 2 - 1],
          selectionP95Ms: timings[Math.ceil(samples * 0.95) - 1],
          selectionMaxMs: timings.at(-1),
        },
      }),
  );
});
