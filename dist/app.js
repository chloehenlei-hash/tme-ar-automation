(function () {
  'use strict';
  const C=window.TMECore, W=window.TMEWorkbook;
  const storageKey='tme-ar-workspace-v1';
  const sheets=['debtors','invoices','credits','bank','advice'];
  const sourceLabels={debtors:'Debtor List',invoices:'Outstanding Invoice',credits:'Credit Note',bank:'Bank credits',advice:'Payment Advice'};
  const statuses={matched:['Matched','good'],suggested:['Name + amount','info'],partial:['Partial payment','warn'],multiple:['Multiple invoices','info'],group:['Group payment','info'],deduction:['Credit deduction','warn'],advice:['Needs payment advice','warn'],ambiguous:['Ambiguous','warn'],duplicate:['Possible duplicate','bad'],'invoice-missing':['Invoice not found','warn'],'non-ar':['Gateway / wallet','info'],unmatched:['Unmatched','bad'],approved:['Approved','good'],excluded:['Excluded',''],test:['Test batch','info']};
  const current=()=>({format:1,debtors:[],invoices:[],credits:[],bank:[],advice:[],reviews:{},batches:[],source:'',reviewed:{}});
  const read=()=>{try{return localStorage.getItem(storageKey);}catch{return null;}};
  let stored = read();
  let state, bootstrap;
  try{bootstrap=JSON.parse(document.getElementById('private-data')?.textContent||'null');state=stored?decode(JSON.parse(stored)):decode(bootstrap||current());}
  catch{state=current();}
  let results=[], accepted=[], screen='review', query='', filter='all', page=0, active=null, working=[], currentBatch='', persistError='';
  let reviewFilter='all';
  const pageSize=25;
  const $=selector=>document.querySelector(selector);
  const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const currency=new Intl.NumberFormat('en-MY',{minimumFractionDigits:2,maximumFractionDigits:2});
  const money=amount=>'RM '+currency.format(amount/100);
  const amount=amount=>(amount/100).toFixed(2);
  const displayDate=date=>date ? date.split('-').reverse().join('/') : '—';
  const stamp=()=>new Date().toISOString();
  const prettyStamp=value=>value ? new Intl.DateTimeFormat('en-MY',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Kuala_Lumpur'}).format(new Date(value)) : '—';

  function decode(input) {
    if(input?.format!==1 || !sheets.every(kind=>Array.isArray(input[kind]) && input[kind].length<=40000)) throw new Error('This is not a TME workspace backup');
    return {...current(),...input,reviews:input.reviews??{},batches:input.batches??[]};
  }

  function save(next) {
    try {
      if(read()!==stored) throw new Error('This workspace changed in another tab. Reload before saving.');
      const snapshot=JSON.stringify(next);
      localStorage.setItem(storageKey,snapshot);
      stored=snapshot;
    } catch (error) { throw new Error(error.message?.startsWith('This workspace')?error.message:'Browser storage is unavailable or full. Open the Site in a regular browser window.'); }
    state=next;
    recalculate();
  }

  function recalculate(){
    const issues=C.validate(state);
    results=issues.length?[]:C.matches(state);
    accepted=results.filter(item=>state.reviews[item.key]?.status==='approved').map(item=>({key:item.key,...state.reviews[item.key]}));
  }

  function notify(text,error=false){
    const el=$('#notice');el.hidden=!text;el.className=error?'error':'';el.textContent=text;
  }

  function chip(status){const [label,tone]=statuses[status]??[status,''];return `<span class="chip ${tone}">${escape(label)}</span>`;}

  function download(name,content,type) {
    const href=URL.createObjectURL(new Blob([content],{type}));
    const link=document.createElement('a');link.href=href;link.download=name;
    document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(href),1200);
  }

  function view(name,keep=false){
    screen=name;
    if(!keep)notify('');
    document.querySelectorAll('nav button').forEach(button=>button.toggleAttribute('aria-current',button.dataset.view===name));
    document.querySelector(`nav [data-view="${name}"]`).setAttribute('aria-current','page');
    render();
  }

  function render(){
    $('#screen').innerHTML=screen==='review'?renderReview():screen==='sources'?renderSources():renderExports();
    if(screen==='review')renderTable();
    if(persistError)notify(persistError,true);
  }

  function renderReview() {
    const outstanding=results.filter(item=>!state.reviews[item.key]);
    const proposals=outstanding.filter(item=>item.allocations.length).length;
    const bankSpan=state.bank.length?`${displayDate(state.bank.map(a=>a.date).sort()[0])} – ${displayDate(state.bank.map(a=>a.date).sort().at(-1))}`:'';
    const note=state.source==='Recovered TME documents'?`Recovered CIMB statement · ${bankSpan}`:bankSpan?`Statement period · ${bankSpan}`:'Upload accounting data and bank credits to start.';
    return `<div class="pagehead"><div><h1>Payment review</h1><p>${escape(note)}</p></div><button class="button secondary" type="button" data-view="sources">Manage data sources</button></div>
      <section class="kpis" aria-label="Reconciliation summary">
       ${[['Bank credits',state.bank.length.toLocaleString('en-MY')],['Total received',money(C.sum(state.bank.map(row=>row.amount)))],['Proposed matches',proposals.toLocaleString('en-MY')],['Approved',accepted.length.toLocaleString('en-MY')]].map(([label,n],i)=>`<article class="kpi ${i===3?'accent':''}"><span>${label}</span><strong>${n}</strong></article>`).join('')}
      </section>
      <section class="panel"><div class="panelhead"><h2>Receipts</h2><div class="controls"><input id="search" type="search" placeholder="Search bank memo or invoice" aria-label="Search bank memo or invoice" value="${escape(query)}"><select id="filter" aria-label="Receipt category">
       <option value="all">All categories</option>${Object.entries(statuses).filter(([key])=>!['test','approved','excluded'].includes(key)).map(([key,[label]])=>`<option value="${key}" ${filter===key?'selected':''}>${label}</option>`).join('')}</select>
       <select id="review-filter" aria-label="Review status"><option value="all">All review statuses</option>${[['open','Awaiting review'],['approved','Approved'],['excluded','Excluded']].map(([s,label])=>`<option value="${s}" ${reviewFilter===s?'selected':''}>${label}</option>`).join('')}</select></div></div><div id="receipts"></div></section>`;
  }

  function renderTable(){
    const term=query.trim().toUpperCase();
    const rows=results.filter(item=>{
      const review=state.reviews[item.key];
      if(reviewFilter!=='all' && (review?.status??'open')!==reviewFilter)return false;
      if(filter!=='all' && item.category!==filter)return false;
      const choices=review?.allocations??item.allocations;
      return !term||[item.bank.memo,item.bank.reference,item.bank.date,item.key,...choices.map(a=>a.key)].join(' ').toUpperCase().includes(term);
    });
    page=Math.min(page,Math.max(0,Math.ceil(rows.length/pageSize)-1));
    if(!rows.length){
      const issues=C.validate(state);
      $('#receipts').innerHTML=`<div class="empty"><strong>${issues.length?'Source validation failed':state.bank.length?'No receipts match this view':'No bank credits loaded'}</strong>${issues.length?escape(issues[0]):state.bank.length?'Adjust the filters or search.':'Open Data Sources to upload a statement or load a workspace backup.'}</div>`;return;
    }
    $('#receipts').innerHTML=`<div class="table-scroll"><table class="ledger"><thead><tr><th scope="col">Date</th><th scope="col">Bank description</th><th scope="col" class="money">Credit</th><th scope="col">Match category</th><th scope="col">Review</th><th scope="col"><span class="nowrap">Action</span></th></tr></thead><tbody>
      ${rows.slice(page*pageSize,(page+1)*pageSize).map(item=>{
        const review=state.reviews[item.key], choices=review?.allocations??item.allocations;
        const details=choices.length?choices.map(a=>a.key.split('|').slice(1).filter((_,i)=>i!==1).join(' · ')).join(', '):item.bank.reference??'';
        return `<tr><td class="date">${displayDate(item.bank.date)}</td><td class="memo"><div class="line" title="${escape(item.bank.memo)}">${escape(item.bank.memo)}</div>${details?`<small>${escape(details)}</small>`:''}</td><td class="money">${money(item.bank.amount)}</td><td>${chip(item.category)}</td><td>${review?chip(review.status):'Pending'}</td><td><button type="button" class="button secondary small" data-receipt="${item.key}">${review?'View':'Review'}</button></td></tr>`;
      }).join('')}</tbody></table></div><div class="pagination"><span>${page*pageSize+1}–${Math.min((page+1)*pageSize,rows.length)} of ${rows.length} receipts</span><div class="actions"><button type="button" class="button secondary small" data-page="-1" ${page===0?'disabled':''}>Previous</button><button type="button" class="button secondary small" data-page="1" ${(page+1)*pageSize>=rows.length?'disabled':''}>Next</button></div></div>`;
  }

  function renderSources(){
    const details={debtors:'Customer codes and names.',invoices:'Load an open-item snapshot by debtor and currency.',credits:'Credit notes and available balances. Leave empty when none apply.',bank:'MYR bank credits with dates and descriptions.',advice:'Allocate one bank reference across invoice numbers and outlets.'};
    return `<div class="pagehead"><div><h1>Data sources</h1><p>Import CSV, TSV or the first worksheet in an XLSX file.</p></div>${state.bank.length?'<button class="button secondary" data-new-batch>Start a new batch</button>':''}</div>
      <div class="callout">Google Sheets is the source archive. This workspace runs and saves reviews in your browser. Download a backup if you need to resume on a different browser.</div>
      <div class="source-grid">${sheets.map(kind=>`<section class="source-card"><div class="line"><h3>${sourceLabels[kind]}</h3><span class="chip ${state[kind].length?'good':''}">${state[kind].length.toLocaleString('en-MY')} rows</span></div><small>${details[kind]}</small><label class="field">Choose file<input type="file" data-import="${kind}" accept=".csv,.tsv,.xlsx"></label><button type="button" class="linklike" data-template="${kind}">Download CSV headers</button></section>`).join('')}</div>
      <section class="panel"><div class="panelbody"><h2>Workspace backup</h2><p class="muted">Restore a TME workspace file to an empty browser. A backup contains finance data and review history.</p><label class="field source-restore">Choose workspace JSON<input type="file" id="restore" accept=".json,application/json"></label></div></section>`;
  }

  function blockers(item,review) {
    if(!review || review.status!=='approved')return 'Review is required.';
    if(state.batches.some(batch=>batch.keys.includes(item.key)))return 'This receipt belongs to an existing test batch.';
    if(new Set(review.allocations.map(a=>a.key.split('|')[1])).size!==1)return 'Multiple DebtorCodes require the confirmed accounting treatment.';
    if(review.allocations.some(a=>a.deduction>0))return 'Credit-note handling requires an AutoCount test.';
    if(review.allocations.some(a=>a.key.split('|')[1].length>12 || a.key.split('|')[3].length>20))return 'Debtor code or document number exceeds the template length.';
    return C.approvalIssue(item,review.allocations,state,accepted.filter(a=>a.key!==item.key));
  }

  function exportable(){return results.filter(item=>!blockers(item,state.reviews[item.key]));}

  function renderExports(){
    const ready=exportable();
    const parked=accepted.map(review=>[results.find(item=>item.key===review.key),review]).filter(([item,review])=>item&&blockers(item,review));
    return `<div class="pagehead"><div><h1>Export batches</h1><p>Prepare a review record or an AutoCount test workbook.</p></div><button class="button secondary" data-review-csv>Download review CSV</button></div>
      <section class="panel"><div class="panelbody"><h2>AutoCount test workbook</h2><p class="muted">Uses the original AR Payment column order. Use a test company to verify the payment method, receipt numbering and knock-off. Production import is pending verification.</p><form class="export-form" id="export-form"><label class="field">PaymentMethod code<input name="method" maxlength="20" placeholder="Exact code from AutoCount" required ${ready.length?'':'disabled'}></label><button class="button primary" ${ready.length?'':'disabled'}>Create test XLS (${ready.length})</button></form>${parked.length?`<p class="muted">${parked.length} approved receipts are in an existing batch or require manual export checks.</p>`:''}</div></section>
      <section class="panel"><div class="panelhead"><h2>Batch history</h2>${state.batches.length?'<button class="button secondary small" data-batch-csv>Download export log CSV</button>':''}</div>${state.batches.length?`<div class="table-scroll"><table class="ledger"><thead><tr><th>Batch</th><th>Created (MYT)</th><th>Receipts</th><th class="money">Total</th><th>Workbook</th></tr></thead><tbody>${state.batches.map(batch=>`<tr><td>${escape(batch.id)}</td><td>${prettyStamp(batch.at)}</td><td>${batch.keys.length}</td><td class="money">${money(batch.total)}</td><td><button class="button secondary small" data-batch="${escape(batch.id)}">Download again</button></td></tr>`).join('')}</tbody></table></div>`:'<div class="empty">No test batches yet.</div>'}</section>`;
  }

  function openReceipt(key){
    active=results.find(item=>item.key===key);
    if(!active)return;
    const recorded=state.reviews[key];
    currentBatch=state.batches.find(batch=>batch.keys.includes(key))?.id??'';
    working=(recorded?.allocations??active.allocations).map(a=>({
      input:a.key.split('|').slice(1).join(' · '), cash:amount(a.cash), credit:a.credit??'', deduction:a.deduction?amount(a.deduction):''
    }));
    if(!working.length)working=[{input:'',cash:amount(active.bank.amount),credit:'',deduction:''}];
    renderReceipt();
    $('#receipt-dialog').showModal();
  }

  function choicesForReceipt(){
    const label=item=>[item.code,item.kind,item.number.toUpperCase()].join(' · ');
    return new Map(state.invoices.filter(row=>row.currency==='MYR' && row.outstanding>0).map(item=>[label(item),item]));
  }

  function renderReceipt(){
    const review=state.reviews[active.key];
    const candidates=choicesForReceipt();
    const disabled=Boolean(currentBatch);
    const status=review?chip(review.status):chip(active.category);
    const reason=review?.reason??active.reason;
    $('#receipt-form').innerHTML=`<div class="dialoghead"><h2 id="receipt-title">Review bank receipt</h2><button class="button secondary small" type="button" data-close>Close</button></div>
      <div class="dialogbody"><div class="summaryline">${status}<strong>${money(active.bank.amount)}</strong><span>${displayDate(active.bank.date)} · ${escape(active.bank.account)}</span></div><p>${escape(active.bank.memo)}</p><p class="muted">${escape(reason)}${currentBatch?' · Test batch '+escape(currentBatch):''}</p>
      <div id="receipt-notice" class="callout warn" role="status" hidden></div><h3>Invoice allocations</h3><datalist id="invoice-options">${[...candidates.keys()].map(label=>`<option value="${escape(label)}"></option>`).join('')}</datalist>
      <div class="allocations">${working.map((line,index)=>{
        const invoice=candidates.get(line.input);
        return `<div class="allocation" data-line="${index}"><label class="field">Debtor · Type · Document<input list="invoice-options" name="input" value="${escape(line.input)}" placeholder="Search debtor code or invoice" ${disabled?'disabled':''}>${invoice?`<small>Open ${money(invoice.outstanding)}</small>`:''}</label><label class="field">Cash (RM)<input name="cash" inputmode="decimal" value="${escape(line.cash)}" ${disabled?'disabled':''}></label><label class="field">Credit Note No.<input name="credit" value="${escape(line.credit)}" ${disabled?'disabled':''}></label><label class="field">Deduction (RM)<input name="deduction" inputmode="decimal" value="${escape(line.deduction)}" ${disabled?'disabled':''}></label><button class="button secondary small" type="button" data-remove="${index}" ${disabled?'disabled':''}>Remove</button></div>`;
      }).join('')}</div>${disabled?'':`<div><button class="button secondary small" type="button" data-add>Add allocation</button></div><label class="field">Review note<input name="reason" id="review-note" maxlength="240" value="${escape(review?.reason??'')}" placeholder="Required when excluding a receipt"></label>`}</div>
      <div class="dialogfoot"><span class="muted">${review?.at?prettyStamp(review.at):'Pending review'}</span><div class="actions">${disabled?'':`<button type="button" class="button secondary" data-exclude>Exclude</button>${review?'<button type="button" class="button secondary" data-reopen>Reopen</button>':''}<button class="button primary" ${active.category==='duplicate'?'disabled':''}>Approve</button>`}</div></div>`;
  }

  function readWorking(){
    return [...document.querySelectorAll('.allocation')].map(el=>Object.fromEntries(['input','cash','credit','deduction'].map(name=>[name,el.querySelector(`[name="${name}"]`).value.trim()])));
  }

  function receiptDecision(status){
    if(!active||currentBatch)return;
    const reviews={...state.reviews};
    if(status==='open')delete reviews[active.key];
    else {
      const reason=$('#review-note')?.value.trim()??'';
      let allocations=[];
      if(status==='excluded'&&!reason)throw new Error('Add a review note before excluding this receipt.');
      if(status==='approved') {
        const invoices=choicesForReceipt();
        allocations=readWorking().map(line=>{
          const invoice=invoices.get(line.input);
          if(!invoice)throw new Error('Select an invoice from the list for every allocation.');
          return {key:C.invoiceKey(invoice),cash:line.cash?C.cents(line.cash):0,credit:line.credit,deduction:line.deduction?C.cents(line.deduction):0};
        });
        const error=C.approvalIssue(active,allocations,state,accepted.filter(a=>a.key!==active.key));
        if(error)throw new Error(error);
      }
      reviews[active.key]={status,allocations,reason,at:stamp()};
    }
    save({...state,reviews});
    $('#receipt-dialog').close();
    active=null;
    render();
    notify(status==='open'?'Receipt reopened.':status==='excluded'?'Receipt excluded.':'Receipt approved.');
  }

  function buildPaymentRows(items,method){
    return items.flatMap(item=>{
      const approvals=state.reviews[item.key].allocations;
      const grouped=new Map();
      for(const a of approvals)grouped.set(a.key,(grouped.get(a.key)??0)+a.cash);
      return [...grouped.entries()].map(([key,cash],index)=>{
        const doc=state.invoices.find(invoice=>C.invoiceKey(invoice)===key);
        const row=Array(23).fill('');
        if(index===0){row[1]='<<New>>';row[2]=item.bank.date;row[3]=doc.code;row[4]=`AR payment ${item.key}`.slice(0,40);row[7]='MYR';row[8]=1;row[9]=1;row[11]=method;row[13]=item.bank.amount/100;row[14]=0;row[15]=1;}
        row[20]=doc.kind==='DN'?'RD':'RI';row[21]=doc.number;row[22]=cash/100;
        return row;
      });
    });
  }

  function createBatch(form){
    const method=form.elements.method.value.trim();
    if(!method || method.length>20 || /[\u0000-\u001f]/.test(method))throw new Error('Enter a valid AutoCount PaymentMethod code.');
    const items=exportable();
    if(!items.length)throw new Error('No eligible approved receipts.');
    const at=stamp(), keys=items.map(item=>item.key), id=`TME-TEST-${at.slice(0,10)}-${state.batches.length+1}`;
    const rows=buildPaymentRows(items,method);
    const file=W.makeXls(rows);
    save({...state,batches:[{id,at,keys,total:C.sum(items.map(item=>item.bank.amount)),rows},...state.batches]});
    download(`${id}.xls`,file,'application/vnd.ms-excel');
    render();
    notify('Test workbook created and stored in batch history.');
  }

  function reviewCsv(){
    const headings=['TransactionId','Date','BankReference','DebtorCode','DocumentNo','CashApplied','CreditNote','Status','ReviewedAt','Reason','CreditDeduction'];
    const data=results.flatMap(item=>{
      const review=state.reviews[item.key];
      if(!review)return [];
      const lines=review.allocations.length?review.allocations:[{}];
      return lines.map(line=>[item.key,item.bank.date,item.bank.reference??'',line.key?.split('|')[1],line.key?.split('|')[3],line.cash!==undefined?line.cash/100:'',line.credit,review.status,review.at,review.reason,line.deduction!==undefined?line.deduction/100:'']);
    });
    if(!data.length)throw new Error('Review a receipt before exporting a review record.');
    download('TME-Matching-Review.csv',C.csv([headings,...data]),'text/csv');
  }

  async function importSource(input,kind){
    const file=input.files[0];
    if(!file)return;
    if(file.size>15_000_000)throw new Error('Select a file under 15 MB.');
    const cells=/\.xlsx$/i.test(file.name)?await W.readXlsx(await file.arrayBuffer()):C.readDelimited(await file.text());
    const inputRows=C.parseTable(kind,cells);
    let rows=inputRows;
    let duplicates=0;
    if(kind==='bank'){
      if(!state.debtors.length || !state.invoices.length || C.validate(state).length)throw new Error('Load a valid Debtor List and Outstanding Invoice file first.');
      const seen=new Set([...state.bank.map(C.bankKey),...state.batches.flatMap(batch=>batch.keys)]);
      const added=inputRows.filter(item=>{const key=C.bankKey(item);if(seen.has(key)){duplicates++;return false;}seen.add(key);return true;});
      rows=[...state.bank,...added];
    }
    if(!['advice','bank'].includes(kind)&&Object.keys(state.reviews).length)throw new Error('Save a backup and use a clean browser workspace for a new accounting snapshot.');
    const proposed={...state,[kind]:rows,source:state.source||'Uploaded sources'};
    const issues=C.validate(proposed);
    if(issues.length)throw new Error(issues.slice(0,5).join('\n'));
    save(proposed);
    render();
    notify(`${sourceLabels[kind]} · ${inputRows.length-duplicates} rows loaded.${duplicates?` ${duplicates} repeated bank rows skipped.`:''}`);
  }

  document.addEventListener('click',event=>{
    const button=event.target.closest('button');
    if(!button)return;
    const data=button.dataset;
    const handleReceiptError=error=>{const note=$('#receipt-notice');note.textContent=error.message;note.hidden=false;};
    try{
      if(data.view){view(data.view);return;}
      if(data.page){page+=Number(data.page);renderTable();return;}
      if(data.receipt){openReceipt(data.receipt);return;}
      if(data.close!==undefined){$('#receipt-dialog').close();active=null;return;}
      if(data.remove!==undefined || data.add!==undefined){working=readWorking();if(data.add!==undefined)working.push({input:'',cash:'',credit:'',deduction:''});else working.splice(Number(data.remove),1);renderReceipt();return;}
      if(data.exclude!==undefined){receiptDecision('excluded');return;}
      if(data.reopen!==undefined){receiptDecision('open');return;}
      if(button.id==='backup'){download(`TME-workspace-${stamp().slice(0,10)}.json`,JSON.stringify(state),'application/json');return;}
      if(data.newBatch!==undefined){
        if(!window.confirm('Start a new batch? The current sources and reviews will be downloaded as a backup before the workspace is cleared. Test batch history will stay available.'))return;
        download(`TME-workspace-${stamp().slice(0,10)}.json`,JSON.stringify(state),'application/json');
        save({...current(),batches:state.batches});render();notify('New batch ready. Load the Debtor List and Outstanding Invoice first.');return;
      }
      if(data.template){download(`${sourceLabels[data.template]}-headers.csv`,C.csv([C.columns[data.template]]),'text/csv');return;}
      if(data.reviewCsv!==undefined){reviewCsv();return;}
      if(data.batchCsv!==undefined){download('TME-Export-Log.csv',C.csv([['BatchId','CreatedAt','TransactionCount','Amount','Status','ImportedAt'],...state.batches.map(batch=>[batch.id,batch.at,batch.keys.length,batch.total/100,'Test',''])]),'text/csv');return;}
      if(data.batch){const batch=state.batches.find(item=>item.id===data.batch);download(`${batch.id}.xls`,W.makeXls(batch.rows),'application/vnd.ms-excel');}
    }catch(error){if(active&&$('#receipt-dialog').open)handleReceiptError(error);else notify(error.message,true);}
  });

  document.addEventListener('input',event=>{
    if(event.target.id==='search'){query=event.target.value;page=0;renderTable();}
  });
  document.addEventListener('change',async event=>{
    const input=event.target;
    if(input.id==='filter'){filter=input.value;page=0;renderTable();return;}
    if(input.id==='review-filter'){reviewFilter=input.value;page=0;renderTable();return;}
    if(!input.dataset.import&&input.id!=='restore')return;
    try {
      if(input.dataset.import){await importSource(input,input.dataset.import);return;}
      if(!input.files[0])return;
      if(input.files[0].size>20_000_000)throw new Error('Workspace backup is too large.');
      if(sheets.some(kind=>state[kind].length))throw new Error('This browser already contains a workspace. Use a new browser profile to restore a different one.');
      const next=decode(JSON.parse(await input.files[0].text()));
      const issues=C.validate(next);
      if(issues.length)throw new Error(issues.slice(0,5).join('\n'));
      save(next);view('review');notify('Workspace backup loaded.');
    }catch(error){notify(error.message,true);}
    finally{input.value='';}
  });
  document.addEventListener('submit',event=>{
    if(!['receipt-form','export-form'].includes(event.target.id))return;
    event.preventDefault();
    try{if(event.target.id==='receipt-form')receiptDecision('approved');else createBatch(event.target);}
    catch(error){if(event.target.id==='receipt-form'){const notice=$('#receipt-notice');notice.hidden=false;notice.textContent=error.message;}else notify(error.message,true);}
  });
  window.addEventListener('storage',event=>{if(event.key===storageKey){persistError='Workspace updated in another tab. Reload this tab before saving changes.';notify(persistError,true);}});
  recalculate();
  view(state.bank.length?'review':'sources');
})();
