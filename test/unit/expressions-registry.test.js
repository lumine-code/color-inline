const { test } = require("node:test");
const assert = require("node:assert/strict");
const ExpressionsRegistry = require("../../lib/expressions-registry");

class Expression {
  constructor(options) {
    Object.assign(this, options);
  }
}

test("an unobserved registry accepts batches and can be disposed twice", () => {
  const registry = new ExpressionsRegistry(Expression);
  registry.addExpressions([{ name: "one" }, { name: "two" }]);
  registry.removeExpression("one");
  assert.equal(registry.getExpression("two").name, "two");
  registry.dispose();
  registry.dispose();
});

test("createExpression instantiates the configured type", () => {
  const registry = new ExpressionsRegistry(Expression);
  const expression = registry.createExpression("dummy", "foo");
  assert.equal(expression.constructor, Expression);
  assert.deepEqual(registry.getExpressions(), [expression]);
});

test("addExpression retains the supplied instance", () => {
  const registry = new ExpressionsRegistry(Expression);
  const expression = new Expression({ name: "bar" });
  registry.addExpression(expression);
  assert.equal(registry.getExpression("bar"), expression);
  assert.deepEqual(registry.getExpressions(), [expression]);
});

test("getExpressions sorts by descending priority", () => {
  const registry = new ExpressionsRegistry(Expression);
  const high = registry.createExpression("high", "", 2);
  const low = registry.createExpression("low", "", 0);
  const middle = registry.createExpression("middle", "", 1);
  assert.deepEqual(registry.getExpressions(), [high, middle, low]);
});

test("removeExpression deletes by name", () => {
  const registry = new ExpressionsRegistry(Expression);
  registry.createExpression("dummy", "foo");
  registry.removeExpression("dummy");
  assert.deepEqual(registry.getExpressions(), []);
});
