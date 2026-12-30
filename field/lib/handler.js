import { processRequest,summary } from './round.js';
export function endpoint(db,clock=Date.now) {
  return async (req,res)=>{
    const send=(status,body)=>{
      res.setHeader('Content-Type','application/json; charset=utf-8');
      res.setHeader('Cache-Control','private, no-store');
      res.setHeader('X-Content-Type-Options','nosniff');
      res.statusCode=status;
      res.end(JSON.stringify(body));
    };
    const fail=(n,reason)=>send(n,{message:reason});
    try {
      if (req.method!=='GET' && req.url.includes('?')) return fail(400,'invalid');
      if (req.method==='GET') {
        const {record}=await db.read();
        return send(200,summary(record.slots,clock()));
      }
      if (req.method!=='POST') return fail(405,'method');
      const h=req.headers;
      if (h.origin!=='https://aftercell-field.vercel.app' ||
          h.host!=='aftercell-field.vercel.app' ||
          (h['sec-fetch-site'] && h['sec-fetch-site']!=='same-origin')) return fail(403,'origin');
      if (!/^application\/json(?:;\s*charset=utf-8)?$/i.test(h['content-type']??'')) return fail(415,'format');
      const length=h['content-length'];
      if (h['content-encoding'] || (length!==undefined &&
          (!/^\d{1,3}$/.test(length) || Number(length)>384))) return fail(413,'length');
      let body;
      try {
        const raw=typeof req.body==='string'?req.body:JSON.stringify(req.body);
        if (Buffer.byteLength(raw)>384) return fail(413,'length');
        body=typeof req.body==='string'?JSON.parse(raw):req.body;
      }
      catch { return fail(400,'invalid'); }
      const {status,message}=await processRequest(body,db,clock);
      return send(status,{message});
    } catch {
      // Neither provider errors nor participant input are logged or reflected.
      return fail(503,'retry');
    }
  };
}
