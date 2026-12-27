const { it } = require("node:test");
const assert = require("node:assert/strict");
const ColorProject = require("../../lib/project/color-project");
const VariablesCollection = require("../../lib/variables/variables-collection");

function projectWithPaths(paths) {
  return Object.assign(Object.create(ColorProject.prototype), {
    initialized: true,
    paths,
    emitter: { emit() {} },
    loadVariablesForPaths: async (current) => current,
    updateVariablesCollection: (result) => result,
  });
}

it("keeps surviving paths in order and appends recreated and new paths once", async () => {
  const project = projectWithPaths(["old", "keep", "remove", "other"]);
  const removed = ["remove", "old"];
  const dirtied = ["other", "old", "new", "new"];
  project.loadPaths = async () => {
    project.pathsAbortController = new AbortController();
    return { dirtied, removed };
  };
  project.deleteVariablesForPaths = (paths) => assert.deepEqual(paths, removed);
  await project.updatePaths();
  assert.deepEqual(project.getPaths(), ["keep", "other", "old", "new"]);
});

it("rebases a queued scan after a removal without changing its original request", async () => {
  const project = projectWithPaths(["one", "two", "three"]);
  const request = project.paths;
  const scans = [];
  const result = await project.scanAndUpdateVariables(request, {
    load: async (paths) => {
      scans.push(paths);
      if (scans.length === 1) {
        project.paths = ["three", "two", "new"];
        project.invalidateVariables();
      }
      return paths;
    },
  });
  assert.deepEqual(scans, [
    ["one", "two", "three"],
    ["two", "three"],
  ]);
  assert.notEqual(scans[0], request);
  assert.deepEqual(result, ["two", "three"]);
  assert.deepEqual(await project.reloadVariablesForPaths(["one", "two"]), []);
});

it("scans a full path list without searching the same array once per path", async () => {
  const paths = Array.from({ length: 1000 }, (_, index) => `styles/${index}.css`);
  const expected = paths.slice();
  paths.includes = () => assert.fail("linear search over the project for a batch");
  const project = projectWithPaths(paths);
  assert.deepEqual(await project.reloadVariablesForPaths(paths), expected);
  assert.deepEqual(await project.reloadVariablesForPaths(expected), expected);
});

function emptyCollection() {
  const collection = Object.create(VariablesCollection.prototype);
  collection.reset();
  collection.updateDependencies = (changes) => changes;
  collection.emitChangeEvent = (changes) => changes;
  return collection;
}

it("preserves bucket order and removes each declaration only once for repeated paths", () => {
  const collection = emptyCollection();
  const a = { name: "red", path: "a.css" };
  const b = { name: "blue", path: "b.css" };
  const c = { name: "green", path: "a.css" };
  for (const variable of [a, b, c]) collection.registerVariable(variable);
  const variables = collection.getVariablesForPaths(["a.css", "missing.css", "b.css", "a.css"]);
  assert.deepEqual(variables, [a, c, b, a, c]);
  assert.deepEqual(collection.removeMany(variables, true).destroyed, [a, c, b]);
  assert.deepEqual(collection.getVariables(), []);
});

it("removes duplicate names in bulk without dropping another root's definitions", () => {
  const collection = emptyCollection();
  const keep = { name: "shade", path: "other/keep.css" };
  const first = { name: "shade", path: "project/first.css" };
  const second = { name: "shade", path: "project/second.css" };
  for (const variable of [first, keep, second]) collection.registerVariable(variable);
  const names = collection.variableNames;
  const result = collection.deleteVariablesForPaths([second.path, first.path, first.path]);
  assert.deepEqual(result.destroyed, [second, first]);
  assert.deepEqual(names, ["shade"]);
  assert.equal(collection.variableNameCounts.get("shade"), 1);
  assert.equal(collection.getVariableByName("shade"), keep);
  assert.deepEqual(collection.getVariablesForPath(first.path), []);
});

it("keeps a moved declaration's identity when the next edit changes its length", () => {
  const collection = emptyCollection();
  const declaration = {
    name: "spacing",
    value: "10px",
    line: 1,
    range: [8, 23],
    path: "layout.styl",
  };
  collection.add({ ...declaration });
  const first = collection.getVariableByName("spacing");

  collection.add({ ...declaration, line: 6, range: [58, 73] });
  assert.equal(first.line, 6);
  collection.add({ ...declaration, line: 6, range: [58, 74], value: "120px" });
  assert.equal(collection.getVariableByName("spacing"), first);
  assert.equal(first.value, "120px");
  assert.equal(collection.length, 1);
});

it("indexes aliases with ordinary method names and retires empty path buckets", async () => {
  const collection = emptyCollection();
  const file = "palette.styl";
  const entries = ["constructor", "toString"].flatMap((key, i) => [
    { name: key, value: "3px", path: file, line: 2 * i, range: [20 * i, 20 * i + 8] },
    {
      name: "accent" + i,
      value: key,
      path: file,
      line: 2 * i + 1,
      range: [20 * i + 9, 20 * i + 18],
    },
  ]);
  await collection.updateCollectionAsync(entries, [file], { preEvaluated: true });
  assert.deepEqual(collection.dependencyGraph, { constructor: ["accent0"], toString: ["accent1"] });
  await collection.updateCollectionAsync([], [file], { preEvaluated: true });
  assert.equal(collection.variablesByPathAndName.size, 0);
  assert.deepEqual(Object.keys(collection.variablesByPath), []);
  assert.deepEqual(collection.dependencyGraph, {});
});

it("preserves precedence and a single alias across a large partial removal", async () => {
  const collection = emptyCollection();
  const base = { name: "accent", value: "1px", path: "theme.styl", line: 1, range: [0, 12] };
  const aliases = Array.from({ length: 500 }, (_, i) => ({
    name: "tone",
    value: "accent",
    path: "file-" + i + ".styl",
    line: 1,
    range: [1, 14],
  }));
  const entries = [base, ...aliases];
  await collection.updateCollectionAsync(entries, undefined, { preEvaluated: true });
  const survivors = collection.getVariablesForPaths([aliases[9].path, aliases[118].path]);
  collection.deleteVariablesForPaths(
    aliases.filter((_, i) => i !== 9 && i !== 118).map((v) => v.path),
  );
  assert.deepEqual(collection.getVariables().slice(1), survivors);
  assert.equal(collection.getVariableByName("tone"), survivors[1]);
  assert.equal(collection.variablesByPathAndName.size, 3);
  assert.deepEqual(collection.dependencyGraph.accent, ["tone"]);
  collection.deleteVariablesForPaths(survivors.map((v) => v.path));
  assert.deepEqual(collection.dependencyGraph, {});
  assert.deepEqual(collection.variableNames, ["accent"]);
});

function declarations(value, total = 80) {
  return Array.from({ length: total }, (_, line) => ({
    name: "color" + line,
    value,
    path: "theme.styl",
    line,
    range: [line * 20, line * 20 + 10],
  }));
}

for (const preEvaluated of [true, false]) {
  const source = preEvaluated ? "worker" : "open buffer";
  it(`exposes one complete ${source} palette while updating, removing and retrying`, async () => {
    const paths = ["theme.styl"];
    const reference = emptyCollection();
    const collection = emptyCollection();
    const options = { preEvaluated };
    for (const [value, status] of [
      ["1px", "created"],
      ["2px", "updated"],
      [null, "destroyed"],
    ]) {
      const input = () => (value === null ? [] : declarations(value));
      const first = collection.getVariableByName("color0");
      const last = collection.getVariableByName("color79");
      const before = collection.serialize();
      const anchors = [first?.value, last?.value];
      // Cancel at the last checkpoint without assuming a particular slice size.
      let checks = 0;
      const expected = await reference.updateCollectionAsync(input(), paths, {
        ...options,
        shouldAbort() {
          checks++;
          return false;
        },
      });
      const stopped = await collection.updateCollectionAsync(input(), paths, {
        ...options,
        shouldAbort() {
          return --checks === 0;
        },
      });
      assert.equal(stopped, null);
      assert.deepEqual(collection.serialize(), before);
      assert.equal(collection.getVariableByName("color0"), first);
      assert.equal(collection.getVariableByName("color79"), last);
      const result = await collection.updateCollectionAsync(input(), paths, {
        ...options,
        shouldAbort() {
          assert.deepEqual(
            [
              collection.getVariableByName("color0")?.value,
              collection.getVariableByName("color79")?.value,
            ],
            anchors,
          );
          return false;
        },
      });
      assert.equal(result[status].length, 80);
      assert.equal(result[status].length, expected[status].length);
      assert.deepEqual(collection.serialize(), reference.serialize());
      if (status === "updated") {
        assert.equal(collection.getVariableByName("color0"), first);
        assert.equal(collection.getVariableByName("color79"), last);
      }
    }
  });
}

it("keeps live source ownership when a disk refresh becomes stale before publication", async () => {
  const path = "theme.styl";
  const editor = {};
  const project = Object.assign(Object.create(ColorProject.prototype), {
    variables: emptyCollection(),
    liveVariableSources: new Map([[path, editor]]),
  });
  const result = Object.assign(declarations("1px"), { paths: [path], preEvaluated: true });
  let active = true;
  const cancelled = project.updateVariablesCollection(result, [path], 0, () => {
    const current = active;
    active = false;
    return current;
  });
  await cancelled;
  assert.equal(project.liveVariableSources.get(path), editor);
  assert.equal(project.variables.length, 0);
  await project.updateVariablesCollection(result, [path], 0);
  assert.equal(project.liveVariableSources.has(path), false);
  assert.equal(project.variables.length, 80);
});

it("matches each declaration once when two definitions exchange values in a worker snapshot", async () => {
  const collection = emptyCollection();
  const options = { preEvaluated: true };
  const source = (values) =>
    values.map((value, line) => ({
      name: "gap",
      path: "spacing.styl",
      value,
      line,
      range: [20 * line, 20 * line + 10],
    }));
  await collection.updateCollectionAsync(source(["1px", "2px"]), undefined, options);
  const [first, second] = collection.getVariables();
  const changes = await collection.updateCollectionAsync(
    source(["2px", "1px"]),
    undefined,
    options,
  );
  assert.deepEqual(
    collection.getVariables().map((v) => v.value),
    ["2px", "1px"],
  );
  assert.equal(collection.getVariables()[0], first);
  assert.equal(collection.getVariableByName("gap"), second);
  assert.deepEqual(changes.updated, [first, second]);
});

it("appends newly activated colors in evaluation order and keeps declaration handles", async () => {
  const collection = emptyCollection();
  const options = { preEvaluated: true };
  const [first, second] = declarations("12px", 2);
  const color = (v) => ({ ...v, value: "#fff", isColor: true, color: [255, 255, 255, 1] });
  await collection.updateCollectionAsync([first, second], undefined, options);
  const [a, b] = collection.getVariables();
  await collection.updateCollectionAsync([color(second), color(first)], undefined, options);
  assert.deepEqual(
    collection.getColorVariables().map((v) => v.name),
    [second.name, first.name],
  );
  assert.equal(collection.getColorVariables()[1], a);
  assert.equal(collection.getColorVariables()[0], b);
  await collection.updateCollectionAsync([second, first], undefined, options);
  assert.deepEqual(collection.getColorVariables(), []);
  assert.equal(a.color, undefined);
  assert.equal(b.color, undefined);
});

function asColor(entry, variables = []) {
  return { ...entry, isColor: true, value: "#abc", color: [170, 187, 204, 1], variables };
}

it("switches colors without rebuilding path and name indexes for retained declarations", async (t) => {
  const collection = emptyCollection();
  const options = { preEvaluated: true };
  const [base, alias] = declarations("12px", 2);
  const fallback = { ...base, path: "defaults.styl", default: true };
  await collection.updateCollectionAsync([fallback, base, alias], undefined, options);
  const [defaultHandle, baseHandle, aliasHandle] = collection.getVariables();
  const register = t.mock.method(collection, "registerVariable");

  await collection.updateCollectionAsync(
    [asColor(fallback), asColor(alias, [base.name]), asColor(base)],
    undefined,
    options,
  );
  assert.deepEqual(collection.getColorVariables(), [defaultHandle, aliasHandle, baseHandle]);
  assert.equal(collection.contextVariables.defaultColorVars[base.name], defaultHandle);
  assert.equal(collection.contextVariables.colorVars[base.name], baseHandle);
  assert.deepEqual(collection.dependencyGraph, { [base.name]: [alias.name] });
  assert.equal(collection.getVariableByName(base.name), baseHandle);
  assert.equal(collection.getVariablesForPath(base.path)[1], aliasHandle);

  await collection.updateCollectionAsync([base, alias], undefined, options);
  assert.deepEqual(collection.getColorVariables(), [defaultHandle]);
  assert.deepEqual(collection.dependencyGraph, {});
  assert.equal(collection.contextVariables.colorVars[base.name], undefined);
  assert.equal(collection.contextVariables.defaultColorVars[base.name], defaultHandle);
  assert.equal(collection.contextVariables.vars[base.name], baseHandle);
  assert.equal(collection.contextVariables.defaultVars[base.name], defaultHandle);
  assert.equal(register.mock.callCount(), 0);

  await collection.updateCollectionAsync([], [base.path], options);
  assert.equal(collection.getVariableByName(base.name), defaultHandle);
  assert.equal(collection.getVariableByName(alias.name), undefined);
  assert.deepEqual(collection.getColorVariables(), [defaultHandle]);
});

it("keeps a newer color activation when an older worker result resumes", async (t) => {
  const collection = emptyCollection();
  const options = { preEvaluated: true };
  const [plain] = declarations("12px", 1);
  await collection.updateCollectionAsync([plain], undefined, options);
  const original = collection.getVariableByName(plain.name);
  const color = asColor(plain);
  // Force a single turn for the intervening publication at a cancellation checkpoint.
  t.mock.method(Date, "now", () => 0);
  let replacement;
  const result = await collection.updateCollectionAsync([plain], undefined, {
    ...options,
    shouldAbort() {
      replacement ??= collection.updateCollectionAsync([color], undefined, options);
      return false;
    },
  });
  await replacement;
  assert.equal(result, null);
  assert.equal(collection.getColorVariables()[0], original);
  assert.equal(original.value, "#abc");
});

it("leaves all published indexes untouched when a palette switch is cancelled just before commit", async () => {
  const options = { preEvaluated: true };
  const plain = declarations("12px");
  const colors = plain.map((entry, i) => asColor(entry, i ? [plain[0].name] : []));
  const collection = emptyCollection();
  const reference = emptyCollection();
  for (const target of [collection, reference])
    await target.updateCollectionAsync(plain, undefined, options);
  for (const next of [colors, plain]) {
    const before = collection.serialize();
    const palette = collection.getColorVariables();
    const aliases = collection.dependencyGraph;
    const indexes = collection.contextVariables;
    let checks = 0;
    await reference.updateCollectionAsync(next, undefined, {
      ...options,
      shouldAbort() {
        checks++;
        return false;
      },
    });
    const result = await collection.updateCollectionAsync(next, undefined, {
      ...options,
      shouldAbort: () => --checks === 0,
      onCommit: () => assert.fail("published a cancelled palette"),
    });
    assert.equal(result, null);
    assert.deepEqual(collection.serialize(), before);
    assert.deepEqual(collection.getColorVariables(), palette);
    assert.deepEqual(collection.dependencyGraph, aliases);
    assert.equal(collection.contextVariables, indexes);
    assert.equal(indexes.colorVars.color0, palette[0]);

    await collection.updateCollectionAsync(next, undefined, options);
    assert.deepEqual(collection.serialize(), reference.serialize());
    assert.deepEqual(collection.dependencyGraph, reference.dependencyGraph);
  }
});

it("keeps a declaration appended while a worker is preparing new colors", async () => {
  const collection = emptyCollection();
  const options = { preEvaluated: true };
  const [plain, extra] = declarations("12px", 2);
  await collection.updateCollectionAsync([plain], undefined, options);
  let appended = false;
  const result = await collection.updateCollectionAsync([asColor(plain)], undefined, {
    ...options,
    shouldAbort() {
      if (!appended) {
        appended = true;
        collection.add(extra);
      }
      return false;
    },
  });
  assert.equal(result, null);
  assert.equal(collection.getVariableByName(extra.name), extra);
  assert.equal(collection.getVariablesForPath(extra.path)[1], extra);
  assert.equal(collection.length, 2);
  assert.deepEqual(collection.getColorVariables(), []);
});

it("leaves time for a large atomic publication after an already busy turn", async (t) => {
  const collection = emptyCollection();
  const options = { preEvaluated: true };
  await collection.updateCollectionAsync(declarations("1px"), undefined, options);
  // All preparation fits in a turn, but would leave only 3 ms for the write.
  const clock = t.mock.method(Date, "now", () => 5);
  clock.mock.mockImplementationOnce(() => 0);
  const pending = collection.updateCollectionAsync(declarations("2px"), undefined, options);
  assert.equal(collection.getVariableByName("color0").value, "1px");
  await pending;
  assert.equal(collection.getVariableByName("color0").value, "2px");
});
