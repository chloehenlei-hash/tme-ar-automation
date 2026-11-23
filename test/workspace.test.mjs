import assert from 'node:assert/strict';
import {once} from 'node:events';
import {readdirSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {deflateSync} from 'node:zlib';
import {test} from 'node:test';
import Core from '../dist/core.js';
import Workbook from '../dist/workbook.js';
import Inputs from '../dist/inputs.js';
import Demo from '../dist/demo.js';
import {previewServer} from '../scripts/preview.mjs';

test('all browser scripts parse',()=>{
  const dist=new URL('../dist/',import.meta.url);
  for(const file of readdirSync(dist).filter(name=>name.endsWith('.js'))){
    execFileSync(process.execPath,['--check',fileURLToPath(new URL(file,dist))]);
  }
});

test('preloaded demo resolves one receipt across three outlets',()=>{
  const data=Demo.create();
  assert.deepEqual(Core.validate(data),[]);
  const report=Core.reviewCollection(data.collections[0],data);
  assert.equal(report.bank.amount,249000);
  assert.equal(report.reason,'');
  assert.equal(report.allocations.length,3);
  assert.equal(new Set(report.allocations.map(line=>line.key.split('|')[1])).size,3);
  const results=Core.matches(data);
  assert.equal(results.filter(row=>row.category==='group').length,1);
  assert.equal(results.filter(row=>row.category==='ignored').length,2);
  assert(results.some(row=>row.category==='duplicate'));
  assert(results.some(row=>row.category==='amount-mismatch'));
});

test('checks the invoice before using a matching bank amount',()=>{
  const data=Demo.create();
  const report=data.collections[0];
  const withoutPayer={...data,bank:data.bank.map((row,index)=>index?row:{...row,memo:'UNKNOWN CUSTOMER'})};
  assert.equal(Core.reviewCollection(report,withoutPayer).bank,null);
  const withoutInvoice={...data,invoices:data.invoices.slice(1)};
  assert.equal(Core.reviewCollection(report,withoutInvoice).bank,null);
});

test('GrabMart and Touch n Go bypass allocation and approval',()=>{
  const demo=Demo.create();
  for(const name of ['NO:482001GRAB MART PAYOUT','TOUCH N GO','Touch & Go','TNG DIGITAL']){
    const bank={...demo.bank[0],memo:`${name} TME-26-700001`,amount:125000};
    assert.equal(Core.matches({...demo,bank:[bank]})[0].category,'ignored');
    const allocation={key:Core.invoiceKey(demo.invoices[0]),cash:125000,deduction:0};
    assert.match(Core.approvalIssue({bank},[allocation],demo,[]),/ignored/);
  }
});

function pdf(first,second){
  const stream=text=>{
    const data=deflateSync(Buffer.from(text));
    return Buffer.concat([Buffer.from(`<< /Length ${data.length} /Filter /FlateDecode >>\nstream\n`),data,Buffer.from('\nendstream')]);
  };
  const source=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] >>','<< /Type /Page /Contents 6 0 R >>',stream(first),stream(second),'[4 0 R 5 0 R]'];
  return Buffer.concat([Buffer.from('%PDF-1.3\n'),...source.flatMap((item,i)=>[Buffer.from(`${i+1} 0 obj\n`),Buffer.from(item),Buffer.from('\nendobj\n')]),Buffer.from('%%EOF')]);
}

test('reads the supported Collection Advice PDF and checks its printed total',async ()=>{
  const tx=(x,y,value)=>`${x} ${y} Td (${value}) Tj`;
  const headers=[tx(40,827,'Example Vendor Ltd'),tx(223,820,'Collection Advice'),tx(49,677,'Doc. No'),tx(299,677,'Reference'),tx(409,677,'Amount')].join('\n');
  const row=[tx(38,661,'INV-EXAMPLE'),tx(110,661,'01/11/2026'),tx(223,661,'IN'),tx(248,661,'DEMO-PO1'),tx(424,661,'150.00'),tx(525,661,'150.00')].join('\n');
  const subtotal=`${tx(400,132,'Total :')}\n${tx(482,132,'150.00')}`;
  const report=await Inputs.readCollectionAdvice(pdf(headers,`${row}\n${subtotal}`));
  assert.equal(report.total,15000);
  assert.deepEqual(report.lines.map(line=>[line.number,line.reference,line.cash]),[['INV-EXAMPLE','DEMO-PO1',15000]]);
  await assert.rejects(Inputs.readCollectionAdvice(pdf(headers,`${row}\n${subtotal.replace('150.00','155.00')}`)));
});

test('reads and reconciles a text-based sample bank statement',async ()=>{
  const tx=(x,y,value)=>`1 0 0 1 ${x} ${y} Tm (${value}) Tj`;
  const lines=[tx(35,800,'Public Bank Berhad'),tx(38,701,'01/11/2026'),tx(125,701,'OPENING BALANCE'),tx(510,701,'1,000.00'),tx(38,681,'02/11/2026'),tx(125,681,'DEMO TRANSFER'),tx(440,681,'250.00'),tx(510,681,'1,250.00'),tx(38,661,'03/11/2026'),tx(125,661,'CLOSING BALANCE'),tx(510,661,'1,250.00')];
  const credits=await Inputs.readBankPdf(pdf(lines.slice(0,4).join('\n'),lines.slice(4).join('\n')));
  assert.equal(credits.length,1);
  assert.equal(credits[0].amount,25000);
});

test('generates a legacy AutoCount test workbook',()=>{
  const rows=[['','<<New>>','2026-11-23','DEMO-04','Synthetic payment','','','MYR',1,1,'','BANK','',925,0,1,'','','','','RI','TME-26-700004',925]];
  assert.equal(Buffer.from(Workbook.makeXls(rows)).subarray(0,8).toString('hex'),'d0cf11e0a1b11ae1');
});

test('serves only the static app and its assets',async t=>{
  const server=previewServer().listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>server.close());
  const base=`http://127.0.0.1:${server.address().port}`;
  const page=await fetch(base);
  assert.equal(page.status,200);
  assert.match(await page.text(),/Receipt Reconciliation/);
  for(const file of ['style.css','app.js','core.js','demo.js','inputs.js','workbook.js']){
    const asset=await fetch(`${base}/${file}`,{method:'HEAD'});
    assert.equal(asset.status,200);
  }
  assert.equal((await fetch(`${base}/.env`)).status,404);
  assert.equal((await fetch(`${base}/.openai/hosting.json`)).status,404);
});
