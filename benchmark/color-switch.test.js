"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { setImmediate, clearImmediate } = require("node:timers");

const count = 10000;
const warmups = 2;
const samples = 7;

function median(values) {
  return values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)];
}

// The scanner has already evaluated these declarations. Measure ingestion
// through the project's real update queue, including the publication event.
// The interval between event-loop turns measures responsiveness, not paint.
async function measure(project, snapshot) {
  let gap = 0;
  let handle;
  const start = performance.now();
  let last = start;
  function sample() {
    const now = performance.now();
    gap = Math.max(gap, now - last);
    last = now;
  }
  function probe() {
    sample();
    handle = setImmediate(probe);
  }
  handle = setImmediate(probe);
  try {
    await project.updateVariablesCollection(snapshot, snapshot.paths, project.variablesRevision);
    sample();
    return { elapsed: last - start, gap };
  } finally {
    clearImmediate(handle);
  }
}

test("switches ten thousand declarations between colors and plain values", async (t) => {
  const root = path.resolve(__dirname, "..");
  const pack = await lumine.packages.activatePackage(root);
  t.after(() => lumine.packages.deactivatePackage(pack.name));
  assert.equal(fs.realpathSync(pack.path), fs.realpathSync(root));
  const project = pack.mainModule.getProject();
  const collection = project.variables;
  const source = "global.styl";
  const plain = Array.from({ length: count }, (_, i) => ({
    name: "K" + i,
    value: "10px",
    line: i,
    range: [10 * i, 10 * i + 8],
    path: source,
    isColor: false,
  }));
  const colors = plain.map((entry, i) => ({
    ...entry,
    value: "#abcdef",
    isColor: true,
    color: [171, 205, 239, 1],
    variables: i === 0 ? [] : ["K0"],
  }));
  for (const snapshot of [plain, colors]) {
    snapshot.paths = [source];
    snapshot.preEvaluated = true;
  }
  await project.updateVariablesCollection(colors, colors.paths, project.variablesRevision);
  const original = collection.getVariables();
  assert.equal(original.length, count);
  const events = [];
  const subscription = collection.onDidChange((change) => events.push(change));
  t.after(() => subscription.dispose());

  const timings = {
    colorsToPlainMs: [],
    plainToColorsMs: [],
    colorsToPlainMaxGapMs: [],
    plainToColorsMaxGapMs: [],
  };
  for (let round = 0; round < warmups + samples; round++) {
    for (const [snapshot, direction] of [
      [plain, "colorsToPlain"],
      [colors, "plainToColors"],
    ]) {
      const result = await measure(project, snapshot);
      if (round >= warmups) {
        timings[direction + "Ms"].push(result.elapsed);
        timings[direction + "MaxGapMs"].push(result.gap);
      }
      const active = snapshot === colors;
      assert.equal(events.length, 1);
      const event = events.pop();
      assert.equal(event.created.length, 0);
      assert.equal(event.destroyed.length, 0);
      assert.equal(event.updated.length, count);
      assert.equal(collection.length, count);
      const palette = project.getColorVariables();
      assert.equal(palette.length, active ? count : 0);
      assert.equal(collection.colorVariableSet.size, palette.length);
      assert.equal(collection.dependentsByName.get("K0")?.size ?? 0, active ? count - 1 : 0);
      for (let index = 0; index < count; index++) {
        const variable = original[index];
        assert.equal(event.updated[index], variable);
        assert.equal(variable.value, snapshot[index].value);
        assert.equal(variable.isColor, active);
        if (active) {
          assert.equal(palette[index], variable);
          assert.equal(variable.color.red, 171);
        } else assert.equal(variable.color, undefined);
      }
    }
  }

  const metrics = {};
  for (const [name, values] of Object.entries(timings)) {
    assert.equal(values.length, samples);
    assert.ok(values.every((value) => Number.isFinite(value) && value >= 0));
    metrics[name] = median(values);
  }
  console.log(
    "LUMINE_PERF=" +
      JSON.stringify({
        scenario: "color-switch",
        metrics,
        parameters: { declarations: count, paths: 1, warmups, samples },
      }),
  );
});
