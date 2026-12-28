const test = require("node:test");
const assert = require("node:assert");
const { numbers } = require("../app/js/network");

test("the numbers are those of jfconnect", () => {
  const values = Array.from({ length: 100 }, (_, n) => n + 1);
  assert.deepEqual(numbers(values, 7), { last: 7, average: 50.5, p95: 96, worst: 100, stalls: 0 });
  assert.deepEqual(numbers([250, 3, 101], null), { last: null, average: 118, p95: 250, worst: 250, stalls: 2 });
  assert.deepEqual(numbers([], undefined), { last: null, average: null, p95: null, worst: null, stalls: 0 });
});
