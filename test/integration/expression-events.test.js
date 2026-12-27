const { test } = require("node:test");
const assert = require("node:assert/strict");
const ExpressionsRegistry = require("../../lib/expressions-registry");
const Palette = require("../../lib/palette/palette");

test("listeners receive only subsequent changes and one update per batch", () => {
  const registry = new ExpressionsRegistry();
  registry.addExpression({ name: "existing" });
  const events = [];
  const record =
    (event) =>
    ({ name, registry: owner }) => {
      assert.equal(owner, registry);
      events.push([event, name]);
    };
  const added = registry.onDidAddExpression(record("added"));
  const removed = registry.onDidRemoveExpression(record("removed"));
  const updated = registry.onDidUpdateExpressions(record("updated"));
  registry.addExpressions([{ name: "first" }, { name: "second" }]);
  added.dispose();
  registry.addExpression({ name: "third" });
  registry.removeExpression("existing");
  registry.dispose();
  registry.removeExpression("third");
  assert.deepEqual(events, [
    ["added", "first"],
    ["added", "second"],
    ["updated", undefined],
    ["updated", "third"],
    ["removed", "existing"],
    ["updated", "existing"],
  ]);
  assert.equal(removed.disposed, true);
  assert.equal(updated.disposed, true);
  assert.throws(() => registry.onDidAddExpression(() => {}), /disposed/);
});

test("palette destruction notifies surviving observers only once", () => {
  const palette = new Palette();
  let count = 0;
  palette.onDidDestroy(() => assert.fail("disposed observer")).dispose();
  palette.onDidDestroy(() => {
    count++;
    palette.destroy();
  });
  palette.destroy();
  palette.destroy();
  assert.equal(count, 1);
  assert.throws(() => palette.onDidDestroy(() => {}), /disposed/);
});

test("late listeners cannot revive objects disposed without observers", () => {
  const registry = new ExpressionsRegistry();
  registry.dispose();
  assert.throws(() => registry.onDidUpdateExpressions(() => {}), /disposed/);
  const palette = new Palette();
  palette.destroy();
  assert.throws(() => palette.onDidDestroy(() => {}), /disposed/);
});
