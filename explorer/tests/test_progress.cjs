"use strict";
const assert = require("node:assert/strict");
require("../js/common.js");
const { progressPercent, progressReporter } = Explorer;
let clock = 0;
const events = [];
const report = progressReporter(v => events.push(progressPercent(v)), () => clock);
for (let done = 0; done <= 1000; done++) {
  clock = done * 100;
  report({ done, total: 1000 });
}
assert.deepEqual(events, Array.from({ length: 101 }, (_, i) => i));
assert.equal(progressPercent({ done: 99999, total: 100000 }), 99);
assert.equal(progressPercent({ done: 0, total: 0 }), null);

events.length = 0;
for (let done = 0; done <= 100; done++) {
  clock += 10;
  report({ done, total: 100 });
}
assert.deepEqual(events, [0, 25, 50, 75, 100]);
events.length = 0;
report({ phase: "Scan", record: "A", done: 1, total: 100 });
report({ phase: "Scan", record: "B", done: 1, total: 100 });
report({ phase: "Finish", record: "B", done: 1, total: 100 });
report({ phase: "Finish", record: "B", done: 100, total: 100 });
report({ phase: "Save" });
clock += 499;
report({ phase: "Save" });
clock++;
report({ phase: "Save" });
assert.deepEqual(events, [1, 1, 1, 100, null, null]);
console.log("Progress: 1001 to 101 messages, rate limits, transitions and completion passed");
