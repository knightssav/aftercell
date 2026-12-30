import { get, put, BlobPreconditionFailedError } from '@vercel/blob';
import { empty, validRound } from './round.js';
const path='aftercell/first-ten.json';

export async function read() {
  const r=await get(path,{access:'private',useCache:false});
  if (r===null) return {version:null,record:empty()};
  if (r.statusCode!==200 || !r.blob.etag) throw new Error('Unavailable');
  const record=await new Response(r.stream).json();
  if (!validRound(record)) throw new Error('Unavailable');
  return {record,version:r.blob.etag};
}
export async function commit(record,version) {
  if (!validRound(record)) throw new Error('Refusing invalid data');
  try {
    await put(path,JSON.stringify(record),{access:'private',contentType:'application/json',
      ttlDays:30,addRandomSuffix:false,cacheControlMaxAge:60,
      ...(version?{ifMatch:version,allowOverwrite:true}:{allowOverwrite:false})});
    return true;
  } catch (error) {
    if (error instanceof BlobPreconditionFailedError) return false;
    // Another first writer may have created the object. For a response lost
    // after a successful write, reread the latest state before any retry.
    const current=await read();
    if (current.version!==version) return false;
    throw new Error('Storage unavailable');
  }
}
