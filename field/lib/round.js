import { createHash } from 'node:crypto';
import { OPEN, CLOSE, WEEK, LIMIT, validCounts, validWeek } from '../public/rules.js';

export const ID = 'aftercell-dec30-first-ten-v1';
export function empty() { return {round:ID, slots:[]}; }

export function validRound(record) {
  return record?.round===ID && Array.isArray(record.slots) && record.slots.length<=LIMIT &&
    record.slots.every(s=>/^[0-9a-f]{64}$/.test(s.id) && Number.isInteger(s.joined)
      && s.joined>=OPEN && s.joined<=CLOSE
      && (s.row===undefined || (validCounts(s.row) && Number.isInteger(s.received) && s.received>=s.joined && s.received<=CLOSE))
      && (s.week===undefined || (s.row && validWeek(s.week) && Number.isInteger(s.followed) && s.followed>=s.received && s.followed<=WEEK)))
    && new Set(record.slots.map(s=>s.id)).size===record.slots.length;
}
export function validRequest(body) {
  if (!body || typeof body!=='object' || Array.isArray(body) ||
      typeof body.code!=='string' || !/^[a-f0-9]{48}$/.test(body.code) || body.agree!==true) return false;
  if (body.action==='join' || body.action==='resume') return Object.keys(body).length===3;
  if (Object.keys(body).length!==4) return false;
  if (body.action==='return') return validCounts(body.row);
  return body.action==='week' && validWeek(body.row);
}
export function summary(slots,now) {
  // Public operational state only. Keep all participant-level counts private.
  return { phase:now<OPEN?'early':now>CLOSE?'closed':slots.length>=LIMIT?'full':'open',
    reserved:slots.length, received:slots.filter(s=>s.row).length };
}
const reply=(status,message)=>({status,message});
export async function processRequest(data,db,clock=Date.now) {
  if (!validRequest(data)) return reply(400,'invalid');
  const id = createHash('sha256').update(data.code).digest('hex');
  for (let attempt=0;attempt<12;attempt++) {
    const now=clock();
    if (now<OPEN || now>((data.action==='week'||data.action==='resume')?WEEK:CLOSE)) return reply(410,'closed');
    const {version,record}=await db.read();
    if (!validRound(record)) throw new Error('Read failed');
    const slot=record.slots.find(s=>s.id===id);
    if (data.action==='resume') {
      if (!slot) return reply(403,'unknown');
      if (slot.week) return reply(200,'followed');
      if (slot.row) return reply(200,'saved');
      return now>CLOSE?reply(410,'closed'):reply(200,'joined');
    }
    if (data.action==='join') {
      if (slot) return reply(200,'joined');
      if (record.slots.length>=LIMIT) return reply(409,'full');
      record.slots.push({id,joined:now});
    } else {
      if (!slot) return reply(403,'unknown');
      const week=data.action==='week';
      if (week && !slot.row) return reply(409,'missing');
      const field=week?'week':'row';
      if (slot[field]) {
        if (slot[field].every((v,i)=>v===data.row[i])) return reply(200,'saved');
        return reply(409,'already');
      }
      slot[field]=data.row.slice();
      slot[week?'followed':'received']=now;
    }
    if (await db.commit(record,version)) return reply(200,data.action==='join'?'joined':'saved');
  }
  return reply(503,'retry');
}
