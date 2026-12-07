(function (root) {
  'use strict';
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  const view = a => new DataView(a.buffer,a.byteOffset,a.byteLength);
  const bytes = n => new Uint8Array(n);
  const concat = list => { const out=bytes(list.reduce((n,a)=>n+a.length,0));let offset=0;for(const a of list){out.set(a,offset);offset+=a.length;}return out; };
  const pack = (size,write) => {const data=bytes(size);write(view(data),data);return data;};
  const u16 = value => pack(2,v=>v.setUint16(0,value,true));
  const u32 = value => pack(4,v=>v.setUint32(0,value,true));
  const utf16 = value => pack(value.length*2,v=>{for(let i=0;i<value.length;i++)v.setUint16(i*2,value.charCodeAt(i),true);});

  async function readXlsx(buffer) {
    const source=new Uint8Array(buffer), data=view(source);
    let footer=source.length-22;
    while(footer>=Math.max(0,source.length-65557) && data.getUint32(footer,true)!==0x06054b50) footer--;
    if(footer<Math.max(0,source.length-65557)) throw new Error('This is not a readable XLSX workbook');
    const files=new Map();
    let pos=data.getUint32(footer+16,true);
    const count=data.getUint16(footer+10,true);
    if(count>3500) throw new Error('Workbook contains too many files');
    for(let i=0;i<count;i++) {
      if(data.getUint32(pos,true)!==0x02014b50) throw new Error('Workbook directory is invalid');
      const nameLength=data.getUint16(pos+28,true), name=decoder.decode(source.subarray(pos+46,pos+46+nameLength));
      files.set(name,{offset:data.getUint32(pos+42,true),size:data.getUint32(pos+20,true),limit:data.getUint32(pos+24,true),method:data.getUint16(pos+10,true)});
      pos+=46+nameLength+data.getUint16(pos+30,true)+data.getUint16(pos+32,true);
    }
    const xml=async name=>{
      const item=files.get(name);
      if(!item || item.limit>24_000_000) throw new Error('Workbook sheet is missing or too large');
      const start=item.offset+30+data.getUint16(item.offset+26,true)+data.getUint16(item.offset+28,true);
      const end=start+item.size;
      if(end>source.length) throw new Error('Workbook data is incomplete');
      let content=source.subarray(start,end);
      if(item.method===8){
        const reader=new Blob([content]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
        const chunks=[];
        let size=0;
        for(;;){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>24_000_000){await reader.cancel();throw new Error('Workbook data exceeds the size limit');}chunks.push(value);}
        content=concat(chunks);
      } else if(item.method!==0) throw new Error('Unsupported XLSX compression');
      const doc=new DOMParser().parseFromString(decoder.decode(content),'application/xml');
      if(doc.querySelector('parsererror')) throw new Error('Workbook XML is invalid');
      return doc;
    };
    const tags=(doc,name)=>[...doc.getElementsByTagNameNS('*',name)];
    const workbook=await xml('xl/workbook.xml');
    if(/^(1|true)$/i.test(tags(workbook,'workbookPr')[0]?.getAttribute('date1904')??'')) throw new Error('Save the workbook as CSV to preserve dates from the 1904 date system');
    const sheet=tags(workbook,'sheet')[0];
    const id=sheet?.getAttribute('r:id');
    const rels=await xml('xl/_rels/workbook.xml.rels');
    const target=tags(rels,'Relationship').find(rel=>rel.getAttribute('Id')===id)?.getAttribute('Target');
    if(!target || !/^(?:\/xl\/|)worksheets\/[a-zA-Z0-9._-]+\.xml$/.test(target)) throw new Error('The first worksheet could not be read');
    const shared=files.has('xl/sharedStrings.xml') ? tags(await xml('xl/sharedStrings.xml'),'si').map(el=>tags(el,'t').map(t=>t.textContent).join('')) : [];
    const worksheet=await xml(target.startsWith('/')?target.slice(1):`xl/${target}`);
    return tags(worksheet,'row').map(row=>{
      const values=[];
      for(const cell of tags(row,'c')) {
        const type=cell.getAttribute('t'), raw=tags(cell,'v')[0]?.textContent ?? '';
        const letters=/^([A-Z]+)\d+$/.exec(cell.getAttribute('r')??'')?.[1];
        if(!letters) continue;
        const pos=[...letters].reduce((n,c)=>n*26+c.charCodeAt(0)-64,0)-1;
        if(pos>300) continue;
        values[pos]=type==='s' ? shared[Number(raw)]??'' : type==='inlineStr' ? tags(cell,'t').map(t=>t.textContent).join('') : raw;
      }
      return values;
    });
  }

  const header=['Bold column are mandate fields.','DocNo','DocDate','DebtorCode','Description','ProjNo','DeptNo','CurrencyCode','ToHomeRate','ToDebtorRate','Note','PaymentMethod','ChequeNo','PaymentAmt','BankCharge','ToBankRate','PaymentBy','FloatDay','IsRCHQ','RCHQDate','KnockOffDocType','KnockOffDocNo','KnockOffAmt'];
  const groups=['','Master Column','','','','','','','','','','Payment Detail Column','','','','','','','','','Knock Off Detail'];
  const formatText=['','(20 chars)','(Date: dd/MM/yyyy)','(12 chars)','(40 chars)','(10 chars)','(10 chars)','(5 chars)','(Number, use System Currency Rate Decimal)','(Number, use System Currency Rate Decimal)','(Rich Text)','(20 chars)','(20 chars)','(Number, use System Currency Decimal)','(Number, use System Currency Decimal)','(Number, use System Currency Rate Decimal)','(20 chars)','(Integer)','(Boolean)','(Returned Cheque Date: dd/MM/yyyy)','(2 chars, RI for Invoice, RD for D/N)','(20 chars)','(Number, use System Currency Decimal)'];
  const record=(kind,body=bytes(0))=>concat([u16(kind),u16(body.length),body]);
  const bof=kind=>record(0x0809,concat([u16(0x0600),u16(kind),u16(0x0dbb),u16(0x07cc),u32(0x41),u32(0x06)]));
  const eof=record(0x000a);
  const dateSerial=value=>(Date.parse(value+'T00:00:00Z')-Date.UTC(1899,11,30))/86400000;
  const inline=value=>concat([u16(value.length),Uint8Array.of(1),utf16(value)]);

  function makeXls(paymentRows) {
    if(!paymentRows.length || paymentRows.length>3500) throw new Error('A test workbook must have 1–3,500 payment rows');
    const rows=[groups,formatText,header,...paymentRows];
    const fileStrings=[];
    const index=new Map();
    let stringCount=0;
    const cells=[];
    for(let r=0;r<rows.length;r++) for(let c=0;c<rows[r].length;c++) {
      const value=rows[r][c];
      if(value==='' || value==null) continue;
      const date=r>=3 && (c===2 || c===19);
      const prefix=concat([u16(r),u16(c),u16(date?17:16)]);
      if(typeof value==='number' || date) cells.push(record(0x0203,concat([prefix,pack(8,v=>v.setFloat64(0,date?dateSerial(value):value,true))])));
      else {
        if(!index.has(value)){index.set(value,index.size);fileStrings.push(inline(value));}
        stringCount++;
        cells.push(record(0x00fd,concat([prefix,u32(index.get(value))])));
      }
    }
    const strings=[];
    let segment=[u32(stringCount),u32(index.size)], length=8;
    for(const entry of fileStrings){
      if(entry.length>8200) throw new Error('An export cell exceeds the supported text length');
      if(length+entry.length>8224){strings.push(record(strings.length?0x003c:0x00fc,concat(segment)));segment=[];length=0;}
      segment.push(entry);length+=entry.length;
    }
    strings.push(record(strings.length?0x003c:0x00fc,concat(segment)));
    const font=record(0x0031,concat([u16(200),u16(0),u16(0x7fff),u16(400),u16(0),Uint8Array.of(0,0,0,0,5,0),encoder.encode('Arial')]));
    const format=record(0x041e,concat([u16(164),inline('dd/mm/yyyy')]));
    const xf=(numberFormat,style)=>record(0x00e0,pack(20,v=>{v.setUint16(2,numberFormat,true);v.setUint16(4,style?0xfff5:1,true);if(!style)v.setUint8(9,0xf8);}));
    const xfs=Array.from({length:16},()=>xf(0,true));
    const window=record(0x003d,pack(18,v=>{v.setUint16(4,17580,true);v.setUint16(6,9000,true);v.setUint16(8,0x38,true);v.setUint16(14,1,true);v.setUint16(16,600,true);}));
    const globals=[bof(5),record(0x0042,u16(1200)),window,record(0x0022,u16(0)),font,format,...xfs,xf(0,false),xf(164,false),record(0x0293,concat([u16(0x8000),Uint8Array.of(0,0xff)]))];
    const bound=offset=>record(0x0085,concat([u32(offset),Uint8Array.of(0,0,10,0),encoder.encode('AR Payment')]));
    const offset=concat([...globals,bound(0),...strings,eof]).length;
    const dimensions=record(0x0200,concat([u32(0),u32(rows.length),u16(0),u16(header.length),u16(0)]));
    const colInfo=header.map((_,i)=>record(0x007d,concat([u16(i),u16(i),u16((i===0?15:i===4?27:17)*256),u16(16),u16(0),u16(0)])));
    const sheet=concat([bof(0x10),dimensions,...colInfo,...cells,record(0x023e,concat([u16(0x06b6),bytes(16)])),eof]);
    return compound(concat([...globals,bound(offset),...strings,eof,sheet]));
  }

  function compound(workbook) {
    const FREE=0xffffffff, END=0xfffffffe, FAT=0xfffffffd;
    const size=Math.max(4096,workbook.length), sectors=Math.ceil(size/512);
    let fatCount=1;
    while(Math.ceil((sectors+1+fatCount)/128)>fatCount) fatCount++;
    if(fatCount>=109) throw new Error('Workbook is too large');
    const file=bytes(512*(2+sectors+fatCount)), v=view(file);
    file.set(Uint8Array.of(0xd0,0xcf,0x11,0xe0,0xa1,0xb1,0x1a,0xe1));
    for(const [offset,value] of [[24,0x3e],[26,3],[28,0xfffe],[30,9],[32,6]])v.setUint16(offset,value,true);
    for(const [offset,value] of [[44,fatCount],[48,sectors],[56,4096],[60,END],[68,END]])v.setUint32(offset,value,true);
    for(let i=0;i<109;i++)v.setUint32(76+i*4,i<fatCount?sectors+1+i:FREE,true);
    file.set(workbook,512);
    const dir=(index,name,type,child,start,length)=>{
      const p=512*(sectors+1)+index*128;
      const label=utf16(name+'\0');file.set(label,p);v.setUint16(p+64,label.length,true);file[p+66]=type;file[p+67]=1;
      v.setUint32(p+68,FREE,true);v.setUint32(p+72,FREE,true);v.setUint32(p+76,child,true);v.setUint32(p+116,start,true);v.setUint32(p+120,length,true);
    };
    dir(0,'Root Entry',5,1,END,0);dir(1,'Workbook',2,FREE,0,size);
    const fatStart=512*(sectors+2);
    for(let i=0;i<fatCount*128;i++)v.setUint32(fatStart+i*4,i<sectors-1?i+1:i===sectors-1||i===sectors?END:i<=sectors+fatCount?FAT:FREE,true);
    return file;
  }

  // What AutoCount's Import AR Payment > Paste from Clipboard expects: the column names, then one line per row, tab separated.
  function clipboardText(paymentRows){
    const cell=(value,column)=>{
      if(value===''||value==null)return '';
      if(column===2||column===19)return String(value).split('-').reverse().join('/');
      if(column===13||column===14||column===22)return Number(value).toFixed(2);
      return String(value).replace(/[\t\r\n]+/g,' ');
    };
    return [header.slice(1),...paymentRows.map(row=>row.map(cell).slice(1))].map(row=>row.join('\t')).join('\r\n')+'\r\n';
  }

  const api={readXlsx,makeXls,header,clipboardText};
  root.TMEWorkbook=api;
  if(typeof module!=='undefined')module.exports=api;
})(globalThis);
