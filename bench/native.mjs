import { createInterface } from 'node:readline';
import { readWorkbook, scoreWorkbook } from '../dist/index.js';

for await (const line of createInterface({input:process.stdin})) {
  const {task,xlsx} = JSON.parse(line);
  const bytes = Buffer.from(xlsx,'base64');
  const book = {task,sheets:[]};
  try {
    const {sheetNames} = readWorkbook(bytes);
    for (const [i] of sheetNames.entries()) {
      try {
        const {counts} = scoreWorkbook(bytes,i);
        book.sheets.push({number:i+1,counts});
      } catch (e) {
        book.sheets.push({number:i+1,error:e.message});
      }
    }
  } catch (e) {
    book.error = e.message;
  }
  console.log(JSON.stringify(book));
}
