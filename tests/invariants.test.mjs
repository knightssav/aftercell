import { test } from 'node:test';
import assert from 'node:assert/strict';
import { address, compare, infer, near, probe, simulate } from '../dist/core/index.js';
import { commonFormat, vote } from '../dist/ocr/vote.js';
import { isolate, segment } from '../dist/ocr/segment.js';

test('a majority currency style helps resolve a repeated digit error but preserves the alternative', () => {
  const readings = ['511,968.48','511,968.48','$11,968.48','$11,968.48'].map((text,i)=>({text,confidence:45+i*10}));
  const common = commonFormat([readings,[{text:'$85.30',confidence:92}],[{text:'$415.00',confidence:90}]]);
  const candidate = vote(readings, common);
  assert.equal(candidate.text,'$11,968.48');
  assert.equal(candidate.alternate,'511,968.48');
  assert.equal(vote([{text:'0034',confidence:79},{text:'34',confidence:99},{text:'34',confidence:98}],'').text,'0034');
  assert.equal(vote([{text:'Maple',confidence:79},{text:'11',confidence:99},{text:'11',confidence:98}],'').text,'Maple');
});

test('image area limits and blank rasters fail with actionable errors', () => {
  assert.throws(()=>segment({width:32,height:32,pixels:new Uint8Array(1024)}),/table/);
  assert.throws(()=>segment({width:320,height:320,pixels:new Uint8Array(1)}),/crop/);
  const crop = isolate({width:50,height:20,pixels:new Uint8Array(1000)}, {x:5,y:5,w:13,h:8});
  assert.equal(crop.width*crop.height, crop.pixels.length);
  assert.equal(crop.pixels[0],255);
});

test('variable shapes, blanks, sparse values and repeated headings obey import and replay invariants', () => {
  let x = 3271;
  const rand = n => Math.floor(((x = (Math.imul(x,1664525)+1013904223)>>>0) / 4294967296) * n);
  const labels = ['Day','Revenue','Total','Balance','Unit','Fee','Count','Share','Profit','Product','Change','Cost','Avg','Gross','Number'];
  for (let i=0; i<550; i++) {
    const height = rand(15)+3, width=rand(9)+3;
    const values = Array.from({ length:height }, (_,r) => {
      const row = Array.from({ length:width }, (_,c) => {
        if (!r || (!c && rand(2))) return labels[rand(labels.length)];
        const n = rand(20);
        if (n < 3) return null;
        if (n < 6) return 0;
        if (n === 6) return '5%';
        if (n === 7) return '$' + rand(500) + '.00';
        return rand(19)-6;
      });
      if (r && i%3===0) { row[1]=rand(7);row[2]=rand(30);row[3]=row[1]*row[2]; }
      return row;
    });
    if (i%2 === 0) {
      values.at(-1)[0]='Total';
      for (let c=1; c<width;c++) values.at(-1)[c] = values.slice(1,-1)
        .reduce((n,row)=>n+(typeof row[c]==='number'?row[c]:0),0);
    }
    const p = infer(values, { policy:i%4===0?'permissive':'conservative' });
    const s = simulate(p);
    assert.equal(new Set(p.families.map(f=>f.id)).size,p.families.length);
    assert.equal(s.errors.size + s.changed.size,0);
    const choices = Object.fromEntries(p.families.map(f=>[f.id,rand(f.rules.length)]));
    const assigned = simulate(p,{choices});
    assert.equal(assigned.errors.size + assigned.changed.size + assigned.pending.length,0);
    for (const f of p.families) {
      for (const id of f.matches) {
        const c = assigned.formulas.get(id);
        assert.ok(c.refs.every(k=>Number.isInteger(k) && k>=0 && k<id));
      }
      if (f.rules.length<2) continue;
      const q = probe(p,f,{},s);
      if (!q) continue;
      assert.ok(q.separated>0);
      const target = compare(p,f,q).outcomes.find(row=>row.cell===q.target);
      for (let n=0;n<q.outputs.length;n++) {
        assert.ok(near(target.values[n],q.outputs[n]),address(q.target,p.table.width));
      }
    }
  }
});
