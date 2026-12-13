"use strict";
const assert = require("node:assert/strict");
require("../js/samples.js");
const rows = KM.sequences({
  records: ["chr1", "chr2", "scaffold1", "contig2", "chloroplast", "x"].map(
    (id, i) => ({ id, key: id, length: i + 1 }),
  ),
});
assert.deepEqual(
  rows.map((o) => o.group),
  [0, 0, 1, 2, 3, 4].map((i) => KM.groups[i]),
);
const f = KM.blank(),
  pick = () => KM.select(rows, f).members;
assert.equal(pick().length, 6);
f.ids = [];
assert.equal(pick().length, 0);
f.ids = null;
f.query = "chr?";
assert.equal(pick().length, 2);
f.query = "*missing*";
assert.equal(pick().length, 0);
assert.equal(KM.select(rows, KM.blank(), [], (o) => o.key).members.length, 0);
const a = {
  kind: "genes",
  fingerprint: "1",
  assembly: "g",
  members: rows.slice(0, 3),
};
const b = { ...a, members: rows.slice(1) };
for (const [op, len] of [
  ["Union", 6],
  ["Intersection", 2],
  ["Difference", 1],
])
  assert.equal(KM.combine(a, b, op).length, len);
for (const change of [
  { assembly: "other" },
  { kind: "sequences" },
  { fingerprint: "2" },
])
  assert.throws(() => KM.combine(a, { ...b, ...change }, "Union"));
assert.equal(KM.stats([]).mean, null);
assert.equal(KM.stats(rows).median, 3.5);
assert.equal(
  KM.histogram(rows, 6).reduce((n, b) => n + b[2], 0),
  6,
);
console.log(
  "Sample model, inheritance, null/empty, types, glob, statistics and set safety passed",
);

const genes = ["+", "-", ".", "?"].map((strand,i)=>({
  key:String(i), id:String(i), length:4+i, record:i<3?"chr1":"chr2",
  strand, biotype:["A","B","C",null][i], evidence:i===1?"Inferred":"Annotated"
}));
const filtered = params => KM.select(genes,{...KM.blank(),...params}).members.map(x=>x.id);
assert.deepEqual(filtered({strand:["+","-"],biotype:["A","B"]}),["0","1"]);
assert.deepEqual(filtered({strand:["+","-"],biotype:["A","B"],evidence:["Annotated"]}),["0"]);
assert.deepEqual(filtered({strand:["Unknown"]}),["2","3"]);
assert.deepEqual(filtered({biotype:["Unknown"]}),["3"]);
assert.deepEqual(filtered({strand:[]}),[]);
assert.deepEqual(filtered({strand:null}),["0","1","2","3"]);
assert.deepEqual(filtered({strand:"unknown"}),["2","3"]);
assert.equal(KM.select(rows,{...KM.blank(),preset:"both"}).members.length,3);
assert.equal(KM.select(rows,{...KM.blank(),group:[]}).members.length,0);
console.log("Category OR, property AND, unknown values, legacy filters and empty selections passed");
