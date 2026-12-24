import test from "node:test";
import assert from "node:assert/strict";
import { assessReview, hoursDraft, previewReview } from "../src/lib/recommendationReview.js";

const day = "2027-01-05";
const phase = { id:"winter", subjects:[{id:"a", name:"Art"}], manualTargets:{}, slots:[],
  targetHours:{a:1}, availability:{windows:[{id:"w",kind:"study",day:1,start:540,end:720}]} };

test("decisions survive serialization; changed dates and goals invalidate a pending draft", () => {
  const review = assessReview(phase, day, null);
  assert.equal(review.record.status,"pending");
  for (const status of ["pending","dismissed","rejected","accepted"]) {
    const stored = JSON.parse(JSON.stringify({...review.record,status}));
    assert.equal(assessReview(phase,day,stored).record.status,status);
    assert.equal(assessReview({...phase,targetHours:{a:2}},day,stored).record.status,"pending");
  }
  assert.equal(assessReview(phase,"2027-01-06",{...review.record,status:"dismissed"}).record.status,"dismissed");
  assert.equal(hoursDraft(phase,review,"2027-01-06"),null);
  assert.equal(hoursDraft({...phase,targetHours:{a:2}},review,day),null);
  assert.equal(hoursDraft(phase,review,day).targetHours.a,3);
  assert.equal(phase.targetHours.a,1);
  assert.equal(assessReview({...phase,manualTargets:undefined},day,null).report.allocation.targetHours.a,1);
});

test("preview reserves historical and completed generated slots and leaves accepted slots intact", () => {
  const p = structuredClone(phase);
  p.slots = [0,1].map(n=>({id:String(n),generated:true,day:n,start:540,end:600,subjectId:"a"}));
  p.availability.windows.push({...p.availability.windows[0],id:"m",day:0});
  const review = assessReview(p,day,null);
  const preview = previewReview(p,review,day,{"winter:2027-01-05:1":true},{});
  for (const slot of p.slots) assert.deepEqual(preview.slots.find(s=>s.id===slot.id),{...slot,fixed:true});
  assert.deepEqual(hoursDraft(p,review,day).slots,p.slots);
  assert.ok(p.slots.every(s=>!s.fixed));
});
