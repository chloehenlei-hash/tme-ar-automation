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
import Demo from './fixtures/sample.cjs';
import {previewServer} from '../scripts/preview.mjs';

test('all browser scripts parse',()=>{
  const dist=new URL('../dist/',import.meta.url);
  for(const file of readdirSync(dist).filter(name=>name.endsWith('.js'))){
    execFileSync(process.execPath,['--check',fileURLToPath(new URL(file,dist))]);
  }
});

test('sample batch resolves one receipt across three outlets',()=>{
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
  for(const file of ['style.css','app.js','core.js','inputs.js','workbook.js']){
    const asset=await fetch(`${base}/${file}`,{method:'HEAD'});
    assert.equal(asset.status,200);
  }
  assert.equal((await fetch(`${base}/.env`)).status,404);
  assert.equal((await fetch(`${base}/.openai/hosting.json`)).status,404);
});

function autoCountPdf(title,pages,{window=false}={}){
  const glyphs=Array.from({length:95},(_,index)=>String.fromCharCode(index+32));
  const hex=text=>[...text].map(char=>(glyphs.indexOf(char)+3).toString(16).padStart(4,'0')).join('');
  const cmap=`${glyphs.length} beginbfchar\n${glyphs.map((char,index)=>`<${(index+3).toString(16).padStart(4,'0')}> <${char.charCodeAt(0).toString(16).padStart(4,'0')}>`).join('\n')}\nendbfchar`;
  const stream=text=>{
    const data=deflateSync(Buffer.from(text));
    if(window){data[0]=0x58;data[1]=0x85;}
    return Buffer.concat([Buffer.from(`<</Filter /FlateDecode /Length ${data.length} >>\r\nstream\r\n`),data,Buffer.from('\r\nendstream')]);
  };
  const first=6, objects=['<</Type /Catalog /Pages 2 0 R >>',`<</Type /Pages /Kids [${pages.map((_,index)=>`${first+index*2} 0 R`).join(' ')}] >>`,'<</Font <</FNT0 4 0 R >> >>','<</Type /Font /Subtype /Type0 /ToUnicode 5 0 R >>',stream(cmap)];
  pages.forEach((cells,index)=>{
    objects.push(`<</Parent 2 0 R /Resources 3 0 R /Type /Page /Contents ${first+index*2+1} 0 R >>`);
    objects.push(stream([[250,745,title],[540,714,`Page ${index+1} of ${pages.length}`],...cells].map(([x,y,text])=>`q BT /FNT0 8 Tf ${x} ${y} Td ${[text].flat().map(line=>`[ <${hex(line.slice(0,1))}> 4.5 <${hex(line.slice(1))}>] TJ`).join(' 0 -9.6 Td ')} ET Q`).join(' ')));
  });
  const file=Buffer.concat([Buffer.from('%PDF-1.4\r\n'),...objects.map((object,index)=>Buffer.concat([Buffer.from(`${index+1} 0 obj\r\n`),Buffer.from(object),Buffer.from('\r\nendobj\r\n')]))]);
  return new File([file],'report.pdf');
}
const invoiceRow=(y,number,outstanding)=>[[36,y,'02/11/2026'],[85,y,'IN'],[102,y,number],[158,y,'300-A001'],[340,y,'1,250.00'],[382,y,'30'],[400,y,'02/12/2026'],[460,y,'32'],[508,y,outstanding],[562,y,outstanding],[200,y+1.3,'EXAMPLE']];

test('reads AutoCount PDF reports and checks their printed totals',async()=>{
  const debtors=await Inputs.readFile('debtors',autoCountPdf('Debtor Listing',[[[36,660,'300-A001'],[84,660,['EXAMPLE RETAIL SDN','BHD (NORTH)']],[216,660,'1 ROAD']],[[36,660,'3000-B02'],[84,660,'EXAMPLE BISTRO']]],{window:true}));
  assert.deepEqual(debtors,[{code:'300-A001',name:'EXAMPLE RETAIL SDN BHD (NORTH)'},{code:'3000-B02',name:'EXAMPLE BISTRO'}]);
  const pages=total=>[[[36,650,'Currency :'],[84,650,'MYR'],...invoiceRow(630,'TME-26-700001','1,250.00')],[...invoiceRow(630,'TME-26-700002','750.50'),[455,600,'Total :'],[540,601.3,total]]];
  const invoices=await Inputs.readFile('invoices',autoCountPdf('Outstanding AR Invoice',pages('2,000.50')));
  assert.deepEqual(invoices.map(row=>[row.number,row.code,row.outstanding,row.due]),[['TME-26-700001','300-A001',125000,'2026-12-02'],['TME-26-700002','300-A001',75050,'2026-12-02']]);
  await assert.rejects(Inputs.readFile('invoices',autoCountPdf('Outstanding AR Invoice',pages('2,000.60'))),/do not add up/);
  await assert.rejects(Inputs.readFile('debtors',autoCountPdf('Outstanding AR Invoice',pages('2,000.50'))),/Upload it under Outstanding Invoice List/);
});

test('refuses credit note PDFs whose numbers are cut off',async()=>{
  const page=number=>[[[85,630,number],[131,630,'300-A001'],[412,630,'MYR'],[433,630,'1'],[491,630,'55.50'],[555,630,'55.50'],[384,600,'Count:'],[432,600,'1'],[494,600,'Total :'],[539,600,'55.50']]];
  const complete=await Inputs.readFile('credits',autoCountPdf('AR Credit Note Listing',page('CN-004110')));
  assert.equal(complete[0].available,5550);
  await assert.rejects(Inputs.readFile('credits',autoCountPdf('AR Credit Note Listing',page('CN-2612-001'))),/last digit/);
});

const ledger=(debtors,invoices,bank,credits=[])=>({debtors:debtors.map(([code,name])=>({code,name})),invoices:invoices.map(([number,code,date,outstanding])=>({number,code,date,outstanding,kind:'IN',currency:'MYR'})),bank:bank.map(([memo,amount,date='2026-11-20'])=>({date,account:'B',memo,amount})),credits:credits.map(([number,code,available])=>({number,code,available,invoice:'',currency:'MYR'})),advice:[],collections:[]});

test('knocks off an unused credit note that exactly covers a short payment',()=>{
  const run=credits=>{const data=ledger([['300-A01','EXAMPLE GROCER SDN BHD']],[['TME-26-700001','300-A01','2026-11-02',50000]],[['EXAMPLE GROCER SDN BHD TME-26-700001',48800]],credits);const [row]=Core.matches(data);return {data,row};};
  const {data,row}=run([['CN-2611-0001','300-A01',1200],['CN-2611-0002','300-A01',3000]]);
  assert.equal(row.category,'deduction');
  assert.deepEqual(row.allocations,[{key:'MYR|300-A01|IN|TME-26-700001',cash:48800,deduction:1200,credit:'CN-2611-0001'}]);
  assert.equal(Core.approvalIssue(row,row.allocations,data,[]),'');
  const pair=run([['CN-2611-0001','300-A01',700],['CN-2611-0002','300-A01',500]]);
  assert.equal(Core.sum(pair.row.allocations.map(line=>line.deduction)),1200);
  assert.equal(Core.approvalIssue(pair.row,pair.row.allocations,pair.data,[]),'');
  for(const credits of [[],[['CN-1','300-A01',1300]],[['CN-1','300-B01',1200]],[['CN-1','300-A01',1200],['CN-2','300-A01',1200]]])assert.equal(run(credits).row.category,'amount-mismatch');
});

test('does not give one credit note to two payments',()=>{
  const data=ledger([['300-A01','EXAMPLE GROCER SDN BHD']],[['TME-26-700001','300-A01','2026-11-02',50000],['TME-26-700002','300-A01','2026-11-02',60000]],[['EXAMPLE GROCER SDN BHD TME-26-700001',48800],['EXAMPLE GROCER SDN BHD TME-26-700002',58800]],[['CN-1','300-A01',1200]]);
  assert(Core.matches(data).every(row=>row.category==='amount-mismatch'));
});

test('suggests a credit note for review when the payer names no invoice',()=>{
  const data=ledger([['300-A01','EXAMPLE GROCER SDN BHD']],[['TME-26-700001','300-A01','2026-11-02',50000]],[['EXAMPLE GROCER SDN BHD',48800]],[['CN-1','300-A01',1200]]);
  const [row]=Core.matches(data);
  assert.equal(row.category,'suggested-credit');
  assert.equal(Core.approvalIssue(row,row.allocations,data,[]),'');
});

test('recognises bank spellings, shorthand references and whole months',()=>{
  const one=(debtors,invoices,memo,amount)=>Core.matches(ledger(debtors,invoices,[[memo,amount]]))[0];
  assert.equal(one([['300-A01','EURODEMO TRADING SDN BHD']],[['TME-26-700001','300-A01','2026-11-02',50000]],'EURO DEMO TRADING S111',50000).category,'matched');
  assert.equal(one([['300-A01','SYARIKAT PERNIAGGAAN DEMO']],[['TME-26-700001','300-A01','2026-11-02',50000]],'SYKT PERNIAGAAN DEMO DO-1',50000).category,'similar-payer');
  assert.equal(one([['300-A01','EXAMPLE BAKERY SDN BHD']],[['TME-26-088514','300-A01','2026-11-02',102900],['TME-26-088823','300-A01','2026-11-09',110700],['TME-26-089238','300-A01','2026-11-10',110700]],'EXAMPLE BAKERY SDN. BHD.088514,823',213600).category,'multiple');
  const month=one([['300-A01','EXAMPLE BAKERY SDN BHD']],[['TME-26-1','300-A01','2026-09-02',10000],['TME-26-2','300-A01','2026-09-09',20000],['TME-26-3','300-A01','2026-09-19',30000],['TME-26-4','300-A01','2026-10-19',35000]],'EXAMPLE BAKERY SDN BHD SEPT',60000);
  assert.equal(month.category,'suggested-split');
  assert.equal(month.allocations.length,3);
  assert.notEqual(one([['300-A01','EXAMPLE HERO SDN BHD']],[['TME-26-700001','300-A01','2026-11-02',50000]],'EXAMPLE HERO SDN BHD DHPV078401',20000).category,'likely-or');
});

test('reads unused balances from the AutoCount credit note listing',()=>{
  const listing=(count,total,details=true)=>[[,'AR Credit Note Listing'],['46267'],['',,'CN-2609-0001',,'300-A01',,'MYR',,'1',,'979.79999999999995',,'979.79999999999995'],[,'EXAMPLE'],['46267',,'CN-2609-0002',,'300-B02','EXAMPLE TWO','MYR','1','194.4','194.4'],...(details?[['Date','Doc No','Original Amount','Outstanding','Paid Amount'],['46266','TME-26-086190','7497.73','0','100']]:[]),['JV-2609-0001','300-B02','MYR','1','50','50'],...(details?[['46266','TME-26-086191','50','0','50']]:[]),['Count:',count,'Total :',total]];
  assert.deepEqual(Inputs.readCreditListing(listing('3','1224.2')).map(row=>[row.number,row.code,row.available]),[['CN-2609-0001','300-A01',97980],['CN-2609-0002','300-B02',9440]]);
  assert.throws(()=>Inputs.readCreditListing(listing('4','1224.2')),/do not match/);
  assert.throws(()=>Inputs.readCreditListing(listing('3','1224.2',false)),/KnockOff Detail/);
  assert.equal(Inputs.readCreditListing([['CreditNoteNo','DebtorCode','Available']]),null);
});

test('name and amount agree with several identical invoices: all are listed for review',()=>{
  const data=ledger([['300-A01','EXAMPLE KOPITIAM SDN BHD']],[['TME-26-700003','300-A01','2026-11-20',61200],['TME-26-700001','300-A01','2026-11-02',61200],['TME-26-700002','300-A01','2026-11-09',61200]],[['EXAMPLE KOPITIAM SDN BHD PV-1',61200,'2026-11-21']]);
  const [row]=Core.matches(data);
  assert.equal(row.category,'advice');
  assert.equal(row.allocations.length,0);
  assert.equal(row.candidates.length,3);
  const single=Core.matches(ledger([['300-A01','EXAMPLE KOPITIAM SDN BHD']],[['TME-26-700001','300-A01','2026-11-02',61200]],[['EXAMPLE KOPITIAM SDN BHD',61200]]))[0];
  assert.equal(single.category,'matched');
  const short=Core.matches(ledger([['300-A01','EXAMPLE KOPITIAM SDN BHD']],[['TME-26-700001','300-A01','2026-11-02',61200]],[['EXAMPLE KOPITIAM SDN BHD',50000]]))[0];
  assert.equal(short.category,'amount-mismatch');
  const unknown=Core.matches(ledger([['300-A01','EXAMPLE KOPITIAM SDN BHD'],['300-B01','OTHER CAFE SDN BHD']],[['TME-26-700001','300-A01','2026-11-02',61200],['TME-26-700002','300-B01','2026-11-03',61200]],[['SOMEONE ELSE',61200]]))[0];
  assert.equal(unknown.category,'unmatched');
  assert.deepEqual(unknown.candidates.map(item=>item.code).sort(),['300-A01','300-B01']);
});

test('copies payment rows in the layout AutoCount pastes',()=>{
  const rows=[['','<<New>>','2026-12-01','300-A01','AR payment x','','','MYR',1,1,'','BANK','',1058.1,0,1,'','','','','RI','TME-26-089047',247.5],['','','','','','','','','','','','','','','','','','','','','RI','TME-26-089055',810.6]];
  const lines=Workbook.clipboardText(rows).trimEnd().split('\r\n').map(line=>line.split('\t'));
  assert.equal(lines[0][0],'DocNo');
  assert.equal(lines[0].length,22);
  assert.deepEqual(lines[1].slice(0,3),['<<New>>','01/12/2026','300-A01']);
  assert.equal(lines[1][12],'1058.10');
  assert.deepEqual(lines[2].slice(19),['RI','TME-26-089055','810.60']);
});
