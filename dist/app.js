(function () {
  'use strict';
  const C=window.TMECore, W=window.TMEWorkbook, I=window.TMEInputs;
  const sheetStorageKey='tme-ar-finance-sheet-url';
  const sheetsLanding='https://docs.google.com/spreadsheets/u/0/';
  let financeSheet='';
  try{financeSheet=normalizeSheetUrl(localStorage.getItem(sheetStorageKey));}catch{}
  const storageKey=()=>'tme-ar-workspace-v1';
  try{localStorage.removeItem('tme-ar-demo-v1');if(/^#(demo|live)$/.test(window.location.hash))window.history.replaceState(null,'',window.location.pathname);}catch{}
  const required=['debtors','invoices'];
  const accountingSources=[...required,'credits'];
  const sheets=[...accountingSources,'bank','advice'];
  const sourceLabels={debtors:'Debtor List',invoices:'Outstanding Invoice List',credits:'Credit Note',bank:'Bank Statement',advice:'Outlet Details'};
  const statuses={matched:['Invoice matched','good'],suggested:['Possible matches','info'],partial:['Partial payments','warn'],multiple:['Multiple invoices','info'],group:['Group payment','info'],deduction:['Credit note deduction','warn'],advice:['Payment advice needed','warn'],ambiguous:['Ambiguous match','warn'],duplicate:['Possible duplicates','bad'],'invoice-missing':['Invoices missing from outstanding list','warn'],'invoice-date':['Invoice dated after payment','warn'],'amount-mismatch':['Invoice and payment amounts differ','warn'],'outlet-advice':['Outlet allocation needs payment advice','info'],'advice-reference':['Ambiguous payment advice reference','warn'],'advice-document':['Unverified invoice or debtor on payment advice','warn'],'advice-amount':['Payment advice total differs','warn'],'advice-allocation':['Invalid payment advice allocation','warn'],'credit-note':['Unverified credit note','warn'],'non-ar':['Payment gateway or wallet receipts','info'],unmatched:['Payer or invoice not identified','bad'],approved:['Approved','good'],excluded:['Excluded by finance','']};
  Object.assign(statuses,{'possible-cash-bill':['Possible cash bill','warn'],'likely-or':['Likely already receipted (OR)','info'],'payer-unverified':['Invoice found, payer unverified','warn'],'invoice-missing':['Customer found · no open invoice','warn'],advice:['Invoice allocation unclear','warn'],'non-ar':['Other bank receipts','info'],unmatched:['Unknown payer','bad']});
  Object.assign(statuses,{approved:['Confirmed','good'],excluded:['Ignored',''],'suggested-split':['Suggested split','info'],'split-options':['Choose a split','warn'],deduction:['Credit note knock-off','info'],'suggested-credit':['Suggested credit note','info'],'similar-payer':['Similar payer name','info']});
  const issueOrder=['suggested-credit','suggested-split','split-options','likely-or','invoice-missing','amount-mismatch','payer-unverified','advice','outlet-advice','partial','invoice-date','advice-reference','advice-document','advice-amount','advice-allocation','credit-note','ambiguous','duplicate','non-ar','unmatched'];
  let filesOpen=false, issueFilter='', receiptQuery='';
  const current=()=>({format:1,debtors:[],invoices:[],credits:[],bank:[],advice:[],collections:[],reviews:{},deferred:{},batches:[],source:'',uploads:{},checked:false});
  const read=()=>{try{return localStorage.getItem(storageKey());}catch{return null;}};
  let stored=read(), bootstrap=null;
  try{bootstrap=JSON.parse(document.getElementById('private-data')?.textContent||'null');}catch{}
  let state=loadWorkspace();
  let results=[], accepted=[], resultView='success', active=null, working=[], currentBatch='', persistError='';
  let reviewQueue=[], editorOpen=false, draftNote='', receiptChoice='', partialOffer=null;
  const drafts=new Map();
  let busy='', progress=0, progressLabel='', completed=Boolean(state.checked), extrasOpen=false;
  let exportOpen=false;
  let selected=new Set(), lastBulk=null, page='main', outletOpen=new Set();
  let closeTimer=0, panelMotion='', listMotion=false, revealResults=false, lastCounts=null;
  const reducedMotion=()=>window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  function closePanel(){
    const dialog=$('#receipt-dialog');
    if(!dialog.open||dialog.classList.contains('closing'))return;
    document.body.classList.remove('reviewing');
    if(reducedMotion()){dialog.close();return;}
    dialog.classList.add('closing');
    closeTimer=setTimeout(()=>{closeTimer=0;dialog.classList.remove('closing');dialog.close();},190);
  }
  const $=selector=>document.querySelector(selector);
  const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const currency=new Intl.NumberFormat('en-MY',{minimumFractionDigits:2,maximumFractionDigits:2});
  const countLabel=(count,label)=>`${count.toLocaleString('en-MY')} ${label}${count===1?'':'s'}`;
  const money=amount=>'RM '+currency.format(amount/100);
  const amount=amount=>(amount/100).toFixed(2);
  const displayDate=date=>date ? date.split('-').reverse().join('/') : '—';
  const receiptDate=value=>{
    const date=new Date(value+'T00:00:00Z');
    return Number.isFinite(date.getTime())?new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}).format(date):displayDate(value);
  };
  const stamp=()=>new Date().toISOString();
  const prettyStamp=value=>value ? new Intl.DateTimeFormat('en-MY',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Kuala_Lumpur'}).format(new Date(value)) : '—';

  function normalizeSheetUrl(input){
    if(!input)return '';
    let url;
    try{url=new URL(input);}catch{return '';}
    if(url.origin!=='https://docs.google.com'||url.username||url.password)return '';
    const sheet=/^\/spreadsheets\/d\/([A-Za-z0-9_-]+)(?:\/(?:edit|view))?\/?$/.exec(url.pathname);
    return sheet?`${url.origin}/spreadsheets/d/${sheet[1]}/edit`:'';
  }

  function configureFinanceSheet(){
    const entered=window.prompt('Enter the private Google Sheets link for this browser.',financeSheet);
    if(entered===null)return;
    const url=normalizeSheetUrl(entered.trim());
    if(entered.trim()&&!url)throw new Error('Enter a valid Google Sheets document link.');
    if(url)localStorage.setItem(sheetStorageKey,url);
    else localStorage.removeItem(sheetStorageKey);
    financeSheet=url;
    render();
    notify(url?'Finance sheet link saved for this browser.':'Finance sheet link cleared.');
  }

  function loadWorkspace(){
    const initial=bootstrap||current();
    try{
      const next=decode(stored?JSON.parse(stored):initial);
      if(next.source==='Recovered TME documents'&&initial.collections?.length){
        const present=new Set(next.collections.map(doc=>doc.id));
        next.collections=[...next.collections,...initial.collections.filter(doc=>!present.has(doc.id))];
        next.payerAliases=initial.payerAliases;
      }
      return next;
    }
    catch{return decode(initial);}
  }

  function decode(input) {
    if(input?.format!==1 || !sheets.every(kind=>Array.isArray(input[kind]) && input[kind].length<=40000)) throw new Error('This is not a TME workspace backup');
    const next={...current(),...input,reviews:input.reviews??{},deferred:input.deferred??{},batches:input.batches??[],uploads:{...input.uploads}};
    if(!Array.isArray(next.collections)||next.collections.some(doc=>!Array.isArray(doc.lines)))throw new Error('Invalid Collection Advice data.');
    for (const kind of sheets) if (next[kind].length && !next.uploads[kind]) next.uploads[kind]='Previously loaded data';
    if (next.source!=='Recovered TME documents'||next.bankNameCorrected) return next;
    next.bankNameCorrected=true;
    const keys=new Map();
    next.bank=next.bank.map(row=>{
      if(row.account!=='CIMB')return row;
      const fixed={...row,account:'PUBLIC BANK'};
      keys.set(C.bankKey(row),C.bankKey(fixed));
      return fixed;
    });
    next.reviews=Object.fromEntries(Object.entries(next.reviews).map(([key,review])=>[keys.get(key)??key,review]));
    next.deferred=Object.fromEntries(Object.entries(next.deferred).map(([key,draft])=>[keys.get(key)??key,draft]));
    next.batches=next.batches.map(batch=>({...batch,keys:batch.keys.map(key=>keys.get(key)??key)}));
    return next;
  }

  function save(next, computed) {
    try {
      if(read()!==stored) throw new Error('This workspace changed in another tab. Reload before saving.');
      const snapshot=JSON.stringify(next);
      localStorage.setItem(storageKey(),snapshot);
      stored=snapshot;
    } catch (error) { throw new Error(error.message?.startsWith('This workspace')?error.message:'Browser storage is unavailable or full. Open the Site in a regular browser window.'); }
    state=next;
    recalculate(computed);
  }

  function recalculate(computed){
    results=state.checked&&ready()?computed??C.matches(state):[];
    accepted=results.filter(item=>item.category!=='ignored'&&state.reviews[item.key]?.status==='approved').map(item=>({key:item.key,...state.reviews[item.key]}));
  }

  function notify(text,error=false){
    const el=$('#notice');el.hidden=!text;el.className=error?'error':'';el.textContent=text;
    if(text){el.classList.remove('pop');void el.offsetWidth;el.classList.add('pop');}
  }

  function chip(status){const [label,tone]=statuses[status]??[status,''];return `<span class="chip ${tone}">${escape(label)}</span>`;}

  function download(name,content,type) {
    const href=URL.createObjectURL(new Blob([content],{type}));
    const link=document.createElement('a');link.href=href;link.download=name;
    document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(href),1200);
  }

  const ready=()=>required.every(kind=>state.uploads[kind])&&state.debtors.length>0&&state.invoices.length>0&&!C.validate(state).length;
  const sourceFormat={debtors:'.pdf,.gz,.xlsx,.csv,.tsv',invoices:'.pdf,.gz,.xlsx,.csv,.tsv',credits:'.pdf,.xlsx,.csv,.tsv',bank:'.pdf,.xlsx,.csv,.tsv',advice:'.pdf,.xlsx,.csv,.tsv'};
  const reviewLocked=()=>Object.keys(state.reviews).length>0;

  function fileButton(kind, text, disabled){
    const label=['Upload','Replace','Add another'].includes(text)?`${text} ${sourceLabels[kind]}`:text;
    return `<label class="file ${disabled?'disabled':''}"><span class="button secondary">${text}</span><input type="file" data-import="${kind}" aria-label="${label}" accept="${sourceFormat[kind]}" ${disabled?'disabled':''}></label>`;
  }

  function renderNextStep(showResults, unlocked, exportCount){
    let title, label, step, kind;
    if(busy){
      title=busy==='bank'?'Checking payments…':'Reading file…';
    }else if(!unlocked){
      kind=required.find(key=>!state.uploads[key]);
      title=kind?`Upload the ${sourceLabels[kind]}`:'Check your accounting files';
      label=kind?'Choose file':'View files';
      step='files';
    }else if(!showResults){
      const loaded=state.bank.length>0;
      title=loaded?'Check your bank payments':'Upload the bank statement';
      label=loaded?'Check payments':'Choose file';
      step=loaded?'check':'files';
      kind=loaded?'':'bank';
    }else{
      const sets=resultSets();
      const pending=sets.success.filter(item=>!state.reviews[item.key]).length;
      if(sets.fail.length){
        title=`${countLabel(sets.fail.length,'payment')} to review`;
        label='Start review';step='fail';
      }else if(pending){
        title=`${pending.toLocaleString('en-MY')} ${pending===1?'match':'matches'} to confirm`;
        label='Confirm matches';step='success';
      }else if(exportCount){
        title=`${countLabel(exportCount,'receipt')} ready for OR export`;
        label='Review export';step='export';
      }else{
        title='Review complete';
      }
    }
    return `<section class="next-step" aria-labelledby="next-step-title"><h2 id="next-step-title">${escape(title)}</h2>${step?`<button type="button" class="button primary" data-next-step="${step}" ${kind?`data-file-kind="${kind}"`:''}>${label}</button>`:''}</section>`;
  }

  function renderBatchRail(stage, exportCount){
    const filesReady=completed&&state.checked;
    const sets=resultSets();
    const pending=sets.success.filter(item=>!state.reviews[item.key]).length;
    const remaining=resultView==='success'?pending:sets.fail.length||pending;
    return `<nav class="batch-rail" aria-label="Batch workflow">
      <h2>Batch</h2><ol>
      <li class="${filesReady?'done':''}"><button type="button" data-rail="files" ${stage==='files'?'aria-current="step"':''}><span class="rail-marker" aria-hidden="true">${filesReady?'✓':''}</span><span>${filesReady?'Files ready':'Batch files'}</span></button></li>
      <li><button type="button" data-rail="review" ${stage==='review'?'aria-current="step"':''} ${filesReady?'':'disabled'}><span class="rail-marker" aria-hidden="true"></span><span>Review payments<small>${remaining} remaining</small></span></button></li>
      <li><button type="button" data-rail="outlets" ${stage==='outlets'?'aria-current="step"':''} ${filesReady?'':'disabled'}><span class="rail-marker" aria-hidden="true"></span><span>Outlet details<small>${filesReady?`${outletRows().filter(row=>row.status==='waiting').length} waiting`:'After the bank check'}</small></span></button></li>
      <li><button type="button" data-rail="export" ${stage==='export'?'aria-current="step"':''} ${filesReady?'':'disabled'}><span class="rail-marker" aria-hidden="true"></span><span>OR Export<small>${countLabel(exportCount,'receipt')} ready</small></span></button></li>
      </ol><button type="button" class="text-button" data-rail="payments" ${filesReady?'':'disabled'}>View all payments</button>
    </nav>`;
  }

  function renderOutletSource(unlocked,outletCount){
    const loaded=outletCount>0;
    const status=loaded?`✓ Uploaded · ${countLabel(outletCount,'payment advice')}`:busy==='advice'?'Reading file…':unlocked?'Optional · AEON-style payment details':'Upload the Debtor List and Outstanding Invoice List first';
    return `<div class="source outlet-source ${loaded?'done':''}"><h3 class="source-name">Outlet Details (optional)</h3><div class="source-status ${loaded?'good':''}">${escape(status)}</div>${`<div class="actions">${fileButton('advice',loaded?'Add another':'Upload',Boolean(busy)||!unlocked)}<button type="button" class="text-button" data-advice-template>CSV template</button></div><small class="muted">Collection Advice PDF, Excel or CSV</small>`}</div>`;
  }

  function render(){
    if($('#advanced')?.open)extrasOpen=true;
    const count=required.filter(kind=>state.uploads[kind]).length;
    const unlocked=ready();
    const collapsed=completed&&unlocked&&busy!=='bank'&&state.bank.length>0;
    const showResults=completed&&state.checked&&busy!=='bank';
    const exportReady=showResults?exportable():[];
    const railStage=!showResults?'files':page==='outlets'?'outlets':exportOpen?'export':'review';
    $('#batch-rail').innerHTML=renderBatchRail(railStage,exportReady.length);
    const hasArchive=Object.values(state.uploads).some(Boolean)||state.batches.length;
    const newButton=$('#new-batch');
    newButton.hidden=!hasArchive;
    newButton.disabled=Boolean(busy);
    newButton.textContent='Start New Batch';
    const fileKinds=[...required,'bank',...(state.uploads.credits?['credits']:[]),...(state.uploads.advice||state.collections.length||state.advice.length?['advice']:[])];
    const shortFiles={debtors:'Debtors',invoices:'Invoices',bank:'Bank',credits:'Credit notes',advice:'Outlet details'};
    const outletCount=state.collections.length+new Set(state.advice.map(row=>row.reference.toUpperCase())).size;
    if(page==='outlets'&&showResults){
      $('#screen').innerHTML=renderOutletPage();
      if(persistError)notify(persistError,true);
      return;
    }
    $('#screen').innerHTML=`${renderNextStep(showResults,unlocked,exportReady.length)}
    <details class="file-panel" id="batch-files" ${!collapsed||filesOpen?'open':''}><summary><span class="file-heading">Batch files</span><span class="file-pills">${fileKinds.map(kind=>`<span class="file-pill ${state.uploads[kind]?'loaded':''}" title="${escape(state.uploads[kind]??sourceLabels[kind])}">${state.uploads[kind]?'✓ ':''}${shortFiles[kind]}</span>`).join('')}</span><span class="file-chevron" aria-hidden="true">⌄</span></summary><div class="file-content">
      <section class="panel" aria-labelledby="source-title"><div class="panel-head"><h2 id="source-title">Upload accounting files</h2><span class="counter">${`${count} of ${required.length} required files uploaded`}</span></div><div class="panel-body">
      <div class="source-line">${accountingSources.map(kind=>{
        const loaded=state.uploads[kind];
        const optional=kind==='credits';
        return `<div class="source ${loaded?'done':''}"><h3 class="source-name">${sourceLabels[kind]}${optional?' (optional)':''}</h3><div class="source-status ${loaded?'good':''}" ${loaded?`title="${escape(loaded)}"`:''}>${loaded?`✓ Uploaded · ${countLabel(state[kind].length,'record')}`:busy===kind?'Reading file…':optional?'Optional':'Awaiting upload'}</div>${`<div class="actions">${fileButton(kind,loaded?'Replace':'Upload',Boolean(busy)||Boolean(loaded&&reviewLocked()))}</div><small class="muted">${optional?'Excel or CSV':'PDF, Excel or CSV'}</small>`}</div>`;
      }).join('')}${renderOutletSource(unlocked,outletCount)}</div></div></section>
      <section class="panel" aria-labelledby="bank-title"><div class="panel-head"><h2 id="bank-title">Upload bank statement</h2>${completed?'<span class="counter">✓ Check complete</span>':''}</div><div class="panel-body">
        ${unlocked?`<div class="bank-actions">${fileButton('bank',state.checked?'Replace Statement':'Upload Statement',Boolean(busy)||reviewLocked())}${state.bank.length&&!state.checked?`<button class="button secondary" data-run-existing ${busy?'disabled':''}>Check ${state.bank.length} Loaded Receipts</button>`:''}<span class="formats">Public Bank PDF, Excel or CSV</span></div>`:`<div class="bank-actions">${fileButton('bank','Upload Statement',true)}<p class="bank-wait">${count===required.length?'Correct the accounting files to continue.':'Upload the Debtor List and Outstanding Invoice List first.'}</p></div>`}
        <div id="progress" class="progress" ${busy==='bank'||completed?'':'hidden'}><div class="progress-label"><span id="progress-label">${escape(progressLabel||'Check complete')}</span><span id="progress-value">${completed&&busy!=='bank'?100:progress}%</span></div><div class="track" role="progressbar" aria-label="Reconciliation progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${completed&&busy!=='bank'?100:progress}"><div id="progress-bar" class="bar" style="width:${completed&&busy!=='bank'?100:progress}%"></div></div></div>
      </div></section></div></details>
      <div class="work-area ${revealResults&&!reducedMotion()?'reveal':''}"><div id="results">${showResults?renderResults():''}</div><aside class="batch-sidebar" aria-label="Batch tools">
      ${showResults?renderORExport(exportReady):''}
      ${renderCollections()}
      <details id="advanced" class="advanced" ${extrasOpen?'open':''}><summary>Finance tools</summary>${`<div class="actions"><a href="${escape(financeSheet||sheetsLanding)}" target="_blank" rel="noopener noreferrer">${financeSheet?'Open Finance Sheet':'Open Google Sheets'}</a><button type="button" class="text-button" data-sheet-link>Set Finance Sheet Link</button><button type="button" id="backup" class="button secondary small">Download Backup</button><label class="file"><span class="button secondary small">Restore Backup</span><input type="file" id="restore" aria-label="Restore backup" accept=".json,application/json" ${busy?'disabled':''}></label></div>`}${renderExports()}</details></aside></div>`;
    revealResults=false;
    if(persistError)notify(persistError,true);
  }

  function isIgnored(item){return item.category==='ignored'||state.reviews[item.key]?.status==='excluded';}

  function success(item){
    if(isIgnored(item))return false;
    const review=state.reviews[item.key];
    if(review)return review.status==='approved';
    return ['matched','multiple','group','deduction','similar-payer','suggested-split'].includes(item.category)&&item.allocations.length>0;
  }

  function explain(item){
    const review=state.reviews[item.key];
    return item.category!=='ignored'&&review?.status==='excluded' ? review.reason||'Ignored by finance.' : item.reason;
  }

  function renderCollections(){
    if(!state.collections.length)return '';
    const debtors=new Map(state.debtors.map(item=>[item.code,item.name]));
    return `<section class="panel advice-panel" aria-labelledby="advice-title"><div class="panel-head"><h2 id="advice-title">Outlet details</h2></div><div class="panel-body issue-groups">${state.collections.map(report=>{
      const check=C.reviewCollection(report,state);
      return `<details class="issue-group collection"><summary><span class="advice-payer">${escape(report.company||report.name||'Collection Advice PDF')}</span><span class="advice-summary"><strong>${money(report.total)}</strong><span class="chip ${check.bank?'good':'warn'}">${check.bank?'Bank matched':'Needs review'}</span></span></summary><div class="collection-body">
        <p class="muted">${check.bank?`One bank payment covers ${countLabel(new Set(check.allocations.map(line=>line.key)).size,'invoice')}.`:escape(check.reason)}</p>
        <ul class="advice-invoices" aria-label="Invoices listed on payment advice">${check.lines.map(line=>{
          const invoice=line.invoice;
          const outlet=invoice&&(debtors.get(invoice.code)||invoice.code);
          return `<li><div class="advice-invoice"><span><strong>${escape(invoice?.number||line.number||'Invoice')}</strong>${outlet?`<small>${escape(outlet)}</small>`:''}</span><strong class="money">${money(line.cash)}</strong></div>${line.reason?`<p class="advice-line-issue">${escape(line.reason)}</p>`:''}</li>`;
        }).join('')}</ul>
        <details class="advice-source"><summary>Original references</summary>
          <p class="muted">${escape([report.name,report.customer,report.date&&`Advice date ${displayDate(report.date)}`,check.bank&&`Bank date ${displayDate(check.bank.date)}`,report.bankReference&&`Bank ref. ${report.bankReference}`].filter(Boolean).join(' · '))}</p>
          <ul class="advice-references">${check.lines.map(line=>`<li>${escape([line.number&&`Advice doc. ${line.number}`,line.reference&&`Ref. ${line.reference}`,line.invoice&&`Debtor ${line.invoice.code}`].filter(Boolean).join(' · '))}</li>`).join('')}</ul>
        </details></div></details>`;
    }).join('')}</div></section>`;
  }

  function resultSets(){
    const sets={success:[],fail:[],ignored:[]};
    for(const item of results)sets[isIgnored(item)?'ignored':success(item)?'success':'fail'].push(item);
    return sets;
  }

  const initialResultView=()=>results.some(item=>!isIgnored(item)&&!success(item))?'fail':'success';

  function canSelect(item){
    return item.category!=='ignored'&&!state.reviews[item.key]&&!state.batches.some(batch=>batch.keys.includes(item.key));
  }

  function bulkPlan(){
    const items=results.filter(item=>selected.has(item.key)&&canSelect(item));
    const approved=[...accepted];
    const confirmable=[];
    for(const item of items){
      if(!success(item)||item.category==='similar-payer'||item.category==='duplicate')continue;
      if(C.approvalIssue(item,item.allocations,state,approved))continue;
      confirmable.push(item);
      approved.push({key:item.key,allocations:item.allocations});
    }
    return {items,confirmable};
  }

  function updateBulkBar(){
    const bar=$('#bulk-bar');
    if(!bar)return;
    const all=$('[data-select-all]');
    if(all){const boxes=[...document.querySelectorAll('[data-select]')];all.indeterminate=!all.checked&&boxes.some(box=>box.checked);}
    if(selected.size){
      const {items,confirmable}=bulkPlan();
      const waiting=items.length-confirmable.length;
      bar.hidden=false;
      bar.className='bulk-bar';
      bar.innerHTML=`<strong>${countLabel(items.length,'payment')} selected</strong><span class="muted">${confirmable.length?`${confirmable.length} can be confirmed`:'None can be confirmed yet'}${waiting?` · ${waiting} need${waiting===1?'s':''} a closer look`:''}</span><span class="bulk-actions"><button type="button" class="button primary small" data-bulk="approved" ${confirmable.length?'':'disabled'}>Confirm ${confirmable.length||''}</button><button type="button" class="button secondary small" data-bulk="excluded">Ignore ${items.length}</button><button type="button" class="text-button" data-bulk-clear>Clear</button></span>`;
    }else if(lastBulk){
      bar.hidden=false;
      bar.className='bulk-bar done';
      bar.innerHTML=`<strong>${escape(lastBulk.message)}</strong><span class="bulk-actions"><button type="button" class="button secondary small" data-bulk-undo>Undo</button><button type="button" class="text-button" data-bulk-dismiss>Dismiss</button></span>`;
    }else{bar.hidden=true;bar.innerHTML='';}
  }

  function bulkDecision(status){
    const {items,confirmable}=bulkPlan();
    const chosen=status==='approved'?confirmable:items;
    if(!chosen.length)return;
    const reviews={...state.reviews}, at=stamp();
    for(const item of chosen)reviews[item.key]={status,allocations:status==='approved'?item.allocations:[],reason:status==='approved'?'Bulk confirmed':'Bulk ignored',at};
    const deferred={...state.deferred};
    for(const item of chosen)delete deferred[item.key];
    if(active&&chosen.some(item=>item.key===active.key)){closePanel();active=null;}
    const before=rowPositions();
    save({...state,reviews,deferred});
    selected.clear();
    lastBulk={keys:chosen.map(item=>item.key),message:`${countLabel(chosen.length,'payment')} ${status==='approved'?'confirmed':'ignored'}.`};
    const listOffset=$('.transaction-list')?.scrollTop??0;
    render();
    if($('.transaction-list'))$('.transaction-list').scrollTop=listOffset;
    slideRows(before);
  }

  function undoBulk(){
    if(!lastBulk)return;
    const reviews={...state.reviews};
    for(const key of lastBulk.keys)if(!state.batches.some(batch=>batch.keys.includes(key)))delete reviews[key];
    lastBulk=null;
    save({...state,reviews});
    render();
    notify('Bulk action undone.');
  }

  const adviceMatched=['Collection Advice invoices and bank receipt reconcile.','Payment advice and bank credit reconcile.'];
  const bankReference=item=>/\bNO:\s*(\d{6})(?!\d)/i.exec(item.bank.memo)?.[1]||C.clean(item.bank.reference);

  function outletRows(){
    const rows=[];
    for(const item of results){
      if(isIgnored(item))continue;
      const review=state.reviews[item.key];
      let status='';
      if(adviceMatched.includes(item.reason))status=review?.status==='approved'?'confirmed':'matched';
      else if(item.category==='advice-amount')status='differs';
      else if(['advice-reference','advice-document','advice-allocation','credit-note'].includes(item.category))status='check';
      else if(item.category==='outlet-advice')status=review?.status==='approved'?'confirmed':'waiting';
      else if(['suggested-split','suggested-credit','split-options'].includes(item.category)&&new Set(item.payerCodes).size>1)status=review?.status==='approved'?'confirmed':item.category==='split-options'?'options':'suggested';
      if(status)rows.push({item,status});
    }
    const order={suggested:0,options:1,differs:2,check:3,waiting:4,matched:5,confirmed:6};
    return rows.sort((a,b)=>order[a.status]-order[b.status]||a.item.bank.date.localeCompare(b.item.bank.date));
  }

  function renderOutletPage(){
    const rows=outletRows();
    const debtors=new Map(state.debtors.map(item=>[item.code,item.name]));
    const waiting=rows.filter(row=>row.status==='waiting');
    const labels={suggested:['Suggested split','info'],options:['Choose a split','warn'],waiting:['Waiting','warn'],matched:['Matched ✓','good'],confirmed:['Confirmed ✓','good'],differs:['Total differs','bad'],check:['Check advice','bad']};
    const groups=new Map();
    for(const line of state.advice){const ref=line.reference.toUpperCase();if(!groups.has(ref))groups.set(ref,[]);groups.get(ref).push(line);}
    const files=[
      ...state.collections.map(doc=>{const check=C.reviewCollection(doc,state);return {kind:'collection',id:doc.id,name:doc.name||doc.company||'Collection Advice',detail:`${escape(doc.company||'')} · ${countLabel(doc.lines.length,'line')} · ${money(doc.total)}`,ok:Boolean(check.bank),note:check.bank?'Matched':check.reason};}),
      ...[...groups].map(([ref,lines])=>({kind:'rows',id:ref,name:`Bank ref. ${ref}`,detail:`${countLabel(lines.length,'invoice line')} · ${money(C.sum(lines.map(line=>line.cash)))}`,ok:results.some(item=>adviceMatched.includes(item.reason)&&bankReference(item)===(/^\d{1,5}$/.test(ref)?ref.padStart(6,'0'):ref)),note:''}))
    ];
    const rowHtml=({item,status})=>{
      const [label,tone]=labels[status];
      const open=outletOpen.has(item.key);
      const review=state.reviews[item.key];
      const allocations=review?.allocations?.length?review.allocations:item.allocations;
      const detail=allocations.length?`<ul class="outlet-lines">${allocations.map(line=>{const [,code,,number]=line.key.split('|');return `<li><span><strong>${escape(number)}</strong><small>${escape(debtors.get(code)??code)}</small></span><strong class="money">${money(line.cash)}</strong></li>`;}).join('')}</ul>`:`<p class="muted">${escape(explain(item))}${bankReference(item)?` Use bank reference <strong>${escape(bankReference(item))}</strong> in the advice or template.`:''}</p>`;
      return `<details class="outlet-row" data-outlet="${item.key}" ${open?'open':''}><summary><span class="outlet-payer">${escape(payerLabel(item,debtors))}<small>${escape(displayDate(item.bank.date))}</small></span><span class="outlet-ref">${escape(bankReference(item)||'—')}</span><strong class="money">${money(item.bank.amount)}</strong><span class="chip ${tone}">${label}</span></summary><div class="outlet-detail">${detail}<p class="muted outlet-memo">${escape(item.bank.memo)}</p>${['matched','suggested','options'].includes(status)?`<button type="button" class="text-button" data-receipt="${item.key}">${status==='options'?'Choose in review':'Confirm in review'}</button>`:''}</div></details>`;
    };
    return `<section class="outlet-page" aria-labelledby="outlet-title">
      <div class="outlet-head"><div><h2 id="outlet-title" tabindex="-1">Outlet details</h2><p class="muted">Upload how a head-office payment splits across outlets and invoices. The bank check re-runs after each upload.</p></div><button type="button" class="button secondary" data-rail="payments">Back to payments</button></div>
      <div class="outlet-upload">
        <label class="outlet-drop" id="outlet-drop"><input type="file" multiple data-import="advice" accept="${sourceFormat.advice}" aria-label="Upload outlet details" ${busy?'disabled':''}><strong>${busy==='advice'?'Reading file…':'Drop files here or choose files'}</strong><span class="muted">Collection Advice PDF, Excel or CSV · several at once</span></label>
        <div class="outlet-template"><strong>No advice from the payer?</strong><span class="muted">Download a template that already lists the ${countLabel(waiting.length,'waiting payment')} with bank reference and amount. Fill in InvoiceNo, DebtorCode and CashAmount, then upload it here.</span><button type="button" class="button secondary small" data-outlet-template ${waiting.length?'':'disabled'}>Download template</button></div>
      </div>
      <div class="outlet-list-head"><h3>Head-office payments · ${rows.length}</h3><span class="muted">${countLabel(waiting.length,'payment')} waiting · ${money(C.sum(waiting.map(row=>row.item.bank.amount)))}</span></div>
      <div class="outlet-columns" aria-hidden="true"><span>Payer</span><span>Bank ref.</span><span class="money">Received</span><span>Status</span></div>
      <div class="outlet-list">${rows.length?rows.map(rowHtml).join(''):'<p class="empty">No payments need outlet details.</p>'}</div>
      <div class="outlet-list-head"><h3>Uploaded outlet details · ${files.length}</h3></div>
      <div class="outlet-files">${files.length?files.map(file=>`<div class="outlet-file"><span><strong>${escape(file.name)}</strong><small>${file.detail}</small></span><span class="chip ${file.ok?'good':'warn'}">${file.ok?'Matched':'Not matched'}</span>${file.note&&!file.ok?`<small class="muted outlet-file-note">${escape(file.note)}</small>`:''}${`<button type="button" class="text-button" data-remove-advice="${escape(file.kind)}:${escape(file.id)}">Remove</button>`}</div>`).join(''):'<p class="empty">No outlet details uploaded yet.</p>'}</div>
    </section>`;
  }

  function outletTemplate(){
    const debtors=new Map(state.debtors.map(item=>[item.code,item.name]));
    const rows=outletRows().filter(row=>row.status==='waiting').map(({item})=>[bankReference(item),'','','','','',payerLabel(item,debtors),item.bank.date,amount(item.bank.amount)]);
    download(`TME-Outlet-Details-Template-${stamp().slice(0,10)}.csv`,C.csv([[...C.columns.advice,'PayerName','BankDate','BankAmount'],...rows]),'text/csv');
  }

  async function removeAdvice(value){
    const [kind,...rest]=value.split(':');const id=rest.join(':');
    const next={...state,checked:false};
    if(kind==='collection')next.collections=state.collections.filter(doc=>doc.id!==id);
    else next.advice=state.advice.filter(line=>line.reference.toUpperCase()!==id);
    if(!next.collections.length&&!next.advice.length){const uploads={...state.uploads};delete uploads.advice;next.uploads=uploads;}
    save(next);completed=false;
    await checkBank();
  }

  async function importAdviceFiles(files){
    const list=[...files].filter(Boolean);
    for(let i=0;i<list.length;i++)await importSource({files:[list[i]]},'advice',i===list.length-1);
  }

  function renderStatusCards(sets){
    const total=list=>money(C.sum(list.map(item=>item.bank.amount)));
    const toConfirm=sets.success.filter(item=>!state.reviews[item.key]).length;
    const cards=[
      ['success','Matched',toConfirm?`${total(sets.success)} · ${toConfirm} to confirm`:total(sets.success)],
      ['fail','Needs Review',sets.fail.length?`${total(sets.fail)} to check`:'All reviews complete'],
      ['ignored','Ignored',sets.ignored.length?`${total(sets.ignored)} · not exported`:'Nothing ignored']
    ];
    const counts={success:sets.success.length,fail:sets.fail.length,ignored:sets.ignored.length};
    const changed=key=>lastCounts&&lastCounts[key]!==counts[key];
    const html=cards.map(([key,label,note])=>`<button type="button" class="status-card status-${key}" data-result="${key}" aria-pressed="${key===resultView}"><span class="status-label"><span class="status-dot" aria-hidden="true"></span>${label}</span><strong class="status-count ${changed(key)?(counts[key]>lastCounts[key]?'bump-up':'bump-down'):''}">${sets[key].length.toLocaleString('en-MY')}</strong><small class="status-note">${escape(note)}</small></button>`).join('');
    lastCounts=counts;
    return html;
  }

  function statementLabel(){
    const dates=state.bank.map(row=>row.date).sort();
    const period=dates.length?dates[0]===dates.at(-1)?receiptDate(dates[0]):`${receiptDate(dates[0])} to ${receiptDate(dates.at(-1))}`:'';
    return [state.uploads.bank,period,countLabel(results.length,'receipt')].filter(Boolean).join(' · ');
  }

  function renderResults(){
    const sets=resultSets();
    const issueCounts=new Map();
    for(const item of sets.fail){const key=item.category;issueCounts.set(key,(issueCounts.get(key)??0)+1);}
    if(!issueCounts.has(issueFilter))issueFilter='';
    return `<section class="panel results-panel" aria-labelledby="results-title"><div class="review-heading"><h2 id="results-title">Transactions</h2><span class="muted">${escape(statementLabel())}</span></div>
      <div class="status-cards" role="group" aria-label="Receipt status">${renderStatusCards(sets)}</div>
      <div class="transaction-toolbar">
      <div class="result-tools"><input type="search" id="receipt-search" aria-label="Search receipts" placeholder="Search" value="${escape(receiptQuery)}">${resultView==='fail'?`<select id="issue-filter" aria-label="Review reason"><option value="">All reasons</option>${[...new Set([...issueOrder,...issueCounts.keys()])].filter(key=>issueCounts.has(key)).map(key=>`<option value="${key}" ${issueFilter===key?'selected':''}>${escape(statuses[key]?.[0]??key)} (${issueCounts.get(key)})</option>`).join('')}</select>`:''}</div></div>
      <div id="bulk-bar" class="bulk-bar" hidden></div>
      <div id="receipt-list" class="${listMotion?'list-enter':''}">${renderReceiptList(sets[resultView])}</div></section>`;
  }

  function payerLabel(item,debtors){
    const code=item.payerCodes?.[0]??(item.category==='possible-cash-bill'?null:item.allocations[0]?.key.split('|')[1]);
    const description=item.bank.memo.replace(/^.*?\bNO:\s*\d{6}/i,'').replace(/^IMEPS\d+\s+\d{5}/i,'').replace(/^X+\d{4}\s*/i,'').replace(/^TRANSFER FROM\s+/i,'').trim();
    if(item.payerCodes?.length>1){const names=item.payerCodes.map(code=>debtors.get(code)?.replace(/\s*\([^)]*\)\s*$/,'').trim());if(names[0]&&names.every(name=>name===names[0]))return names[0];return description;}
    if(item.category==='group')return description||'Group payment';
    return debtors.get(code)??(description||'Unidentified payer');
  }

  function receiptComparison(item){
    const review=state.reviews[item.key];
    if(review?.status==='approved')return C.sum(review.allocations.map(a=>a.cash));
    const allocations=item.allocations;
    return item.compared??(allocations.length?C.sum(allocations.map(a=>a.cash)):null);
  }

  function visibleReceipts(items=resultSets()[resultView]){
    const debtors=new Map(state.debtors.map(item=>[item.code,item.name]));
    const query=receiptQuery.trim().toLowerCase().replaceAll(',','');
    return items.filter(item=>(resultView!=='fail'||!issueFilter||item.category===issueFilter)&&(!query||[payerLabel(item,debtors),item.bank.memo,item.reason,explain(item),amount(item.bank.amount),...(state.reviews[item.key]?.allocations??item.allocations).map(a=>a.key),...(item.candidates??[]).map(doc=>doc.number)].some(value=>value.toLowerCase().replaceAll(',','').includes(query))));
  }

  function renderReceiptList(items=resultSets()[resultView]){
    const debtors=new Map(state.debtors.map(item=>[item.code,item.name]));
    const rows=visibleReceipts(items);
    const selectable=rows.filter(canSelect);
    for(const key of [...selected])if(!selectable.some(item=>item.key===key))selected.delete(key);
    const allSelected=selectable.length>0&&selectable.every(item=>selected.has(item.key));
    queueMicrotask(updateBulkBar);
    if(!rows.length)return `<div class="empty">${resultView==='fail'&&!items.length?'All reviews complete.':'No matching receipts.'}</div>`;
    return `<div class="result-list transaction-list"><table class="ledger transactions"><thead><tr><th scope="col">Date</th><th scope="col" class="payer-head"><span class="payer-cell">${selectable.length?`<input type="checkbox" class="row-select" data-select-all aria-label="Select all ${selectable.length} shown" ${allSelected?"checked":""}>`:""}<span>Payer</span></span></th><th scope="col" class="money">Received</th><th scope="col" class="money">Difference</th><th scope="col">Status</th><th scope="col"><span class="sr-only">Details</span></th></tr></thead><tbody>${rows.map(item=>{
      const review=state.reviews[item.key];
      const brief={'likely-or':'Likely OR','invoice-missing':'Customer found · no open invoice','amount-mismatch':'Amount differs','payer-unverified':'Payer unverified','outlet-advice':'Need payment advice','suggested-split':'Suggested split','suggested-credit':'Suggested CN','possible-cash-bill':'Amount only','split-options':'Choose a split',advice:'Allocation unclear',unmatched:'Unknown payer'};
      const status=item.category==='ignored'?`<span class="chip">${escape(item.reason.replace(' payout skipped.',''))}</span>`:review?chip(review.status):success(item)?`<span class="chip info">${item.category==='deduction'?'CN knock-off':item.category==='similar-payer'?'Check name':'To confirm'}</span>`:brief[item.category]?`<span class="chip ${statuses[item.category][1]}">${escape(brief[item.category])}</span>`:chip(item.category);
      const label=payerLabel(item,debtors);
      const compared=receiptComparison(item);
      const difference=compared==null?'—':money(item.bank.amount-compared);
      return `<tr data-receipt="${item.key}" ${active?.key===item.key?'class="is-active" aria-current="true"':''}><td class="date">${displayDate(item.bank.date)}</td><td class="payer"><span class="payer-cell">${canSelect(item)?`<input type="checkbox" class="row-select" data-select="${item.key}" aria-label="Select ${escape(label)}" ${selected.has(item.key)?"checked":""}>`:'<span class="row-select-gap"></span>'}<button type="button" data-receipt="${item.key}" aria-label="View receipt for ${escape(label)}" title="${escape(label)}">${escape(label)}</button></span></td><td class="money">${money(item.bank.amount)}</td><td class="money ${compared!=null&&compared!==item.bank.amount?'variance':''}">${difference}</td><td>${status}</td><td class="row-arrow" aria-hidden="true">›</td></tr>`;
    }).join('')}</tbody></table></div>`;
  }

  function blockers(item,review) {
    if(item.category==='ignored')return 'This payment channel is ignored.';
    if(!review || review.status!=='approved')return 'Review is required.';
    if(state.batches.some(batch=>batch.keys.includes(item.key)))return 'This receipt belongs to an existing test batch.';
    if(new Set(review.allocations.map(a=>a.key.split('|')[1])).size!==1)return 'Multiple DebtorCodes require the confirmed accounting treatment.';
    if(review.allocations.some(a=>a.deduction>0))return 'Credit-note handling requires an AutoCount test.';
    if(review.allocations.some(a=>a.key.split('|')[1].length>12 || a.key.split('|')[3].length>20))return 'Debtor code or document number exceeds the template length.';
    return C.approvalIssue(item,review.allocations,state,accepted.filter(a=>a.key!==item.key));
  }

  function exportable(){return results.filter(item=>!blockers(item,state.reviews[item.key]));}

  function renderORExport(ready=exportable()){
    const generated=new Set(state.batches.flatMap(batch=>batch.keys));
    const debtors=new Map(state.debtors.map(item=>[item.code,item.name]));
    const held=results.filter(item=>state.reviews[item.key]?.status==='approved'&&!generated.has(item.key)).flatMap(item=>{
      const reason=blockers(item,state.reviews[item.key]);
      return reason?[`<li><strong>${escape(payerLabel(item,debtors))}</strong><small>${escape(reason)}</small></li>`]:[];
    });
    return `<section id="or-export" class="panel or-export" aria-label="AutoCount OR export">
      <div class="or-export-head"><div><h2 tabindex="-1">Bulk OR Export</h2><p class="export-total">${money(C.sum(ready.map(item=>item.bank.amount)))}</p><span class="muted">${countLabel(ready.length,'receipt')} ready</span></div>
      <button type="button" class="button secondary" data-export-toggle aria-expanded="${exportOpen&&ready.length>0}" ${ready.length?'':'disabled'}>Export Test XLS</button></div>
      ${held.length?`<details class="export-held" ${exportOpen?'open':''}><summary>${countLabel(held.length,'confirmed receipt')} on hold</summary><ul>${held.join('')}</ul></details>`:!ready.length&&!state.batches.length?'<p class="muted export-hint">Confirm receipts to unlock export.</p>':''}
      ${exportOpen&&ready.length?`<form class="export-form" id="export-form"><label class="field">AutoCount Payment Method<input name="method" maxlength="20" placeholder="Code from AutoCount" value="${escape(savedMethod())}" required></label><button class="button primary" value="copy">Copy for AutoCount</button><button class="button secondary" value="download">Download XLS</button></form>`:''}</section>`;
  }

  function renderExports(){
    return `${reviewLocked()?'<div class="actions"><button type="button" class="button secondary small" data-review-csv>Download Review CSV</button></div>':''}
      ${state.batches.length?`<div class="actions"><button class="button secondary small" data-clear-batches>Clear export history</button><button class="button secondary small" data-batch-csv>Download Test Batch Log</button>${state.batches.map(batch=>`<button class="button secondary small" data-copy-batch="${escape(batch.id)}">Copy ${escape(batch.id)} again</button><button class="button secondary small" data-batch="${escape(batch.id)}">Download ${escape(batch.id)} Again</button>`).join('')}</div>`:''}`;
  }

  function openReceipt(key){
    const dialog=$('#receipt-dialog');
    const receipt=results.find(item=>item.key===key);
    if(!receipt)return;
    if(closeTimer){clearTimeout(closeTimer);closeTimer=0;dialog.classList.remove('closing');dialog.close();}
    if(dialog.open&&active&&active.key!==key){const from=reviewQueue.indexOf(active.key),to=reviewQueue.indexOf(key);panelMotion=to<from?'swap-back':'swap-next';}
    if(!dialog.open)reviewQueue=[...new Set(visibleReceipts().map(item=>item.key))];
    active=receipt;
    const recorded=state.reviews[key];
    currentBatch=state.batches.find(batch=>batch.keys.includes(key))?.id??'';
    partialOffer=recorded||currentBatch?null:findPartialOffer(receipt);
    const saved=drafts.get(key)??state.deferred?.[key];
    const draft=!recorded&&!currentBatch&&Array.isArray(saved?.lines)&&!(saved.choice==='partial'&&!partialOffer)?saved:null;
    receiptChoice=draft?.choice??(partialOffer?'partial':'allocation');
    editorOpen=Boolean(draft?.open)&&receiptChoice!=='partial';
    draftNote=draft?.note??recorded?.reason??'';
    const allocations=recorded?.allocations??active.allocations;
    working=draft?.lines??(partialOffer?[partialOffer.allocation]:allocations).map(a=>({
      input:a.key.split('|').slice(1).join(' · '),cash:amount(a.cash),credit:a.credit??'',deduction:a.deduction?amount(a.deduction):''
    }));
    renderReceipt();
    if(!dialog.open)dialog.show();
    document.body.classList.add('reviewing');
    for(const row of document.querySelectorAll('tr[data-receipt]')){const on=row.dataset.receipt===key;row.classList.toggle('is-active',on);on?row.setAttribute('aria-current','true'):row.removeAttribute('aria-current');}
    document.querySelector(`tr[data-receipt="${key}"]`)?.scrollIntoView({block:'nearest'});
    dialog.querySelector('#receipt-title').focus({preventScroll:true});
  }

  const invoiceLabel=item=>[item.code,item.kind,item.number.toUpperCase()].join(' · ');

  function findPartialOffer(receipt){
    const [invoice]=receipt.candidates??[];
    if(!receipt.referenceMatched||receipt.allocations.length||receipt.candidates?.length!==1||invoice.kind!=='IN'||receipt.bank.amount<=0)return null;
    const key=C.invoiceKey(invoice);
    const applied=C.sum(accepted.flatMap(review=>review.allocations).filter(line=>line.key===key).map(line=>line.cash+line.deduction));
    const balance=invoice.outstanding-applied;
    const allocation={key,cash:receipt.bank.amount,credit:'',deduction:0};
    return balance>receipt.bank.amount&&!C.approvalIssue(receipt,[allocation],state,accepted)?{invoice,balance,allocation}:null;
  }

  function choicesForReceipt(){
    return new Map(state.invoices.filter(row=>row.currency==='MYR' && row.outstanding>0).map(item=>[invoiceLabel(item),item]));
  }

  function renderReceipt(){
    const review=state.reviews[active.key];
    const debtors=new Map(state.debtors.map(item=>[item.code,item.name]));
    const editable=!currentBatch&&!review;
    const hasNext=reviewQueue.slice(reviewQueue.indexOf(active.key)+1).some(key=>!state.reviews[key]);
    const reason=review?.reason||explain(active);
    const position=reviewQueue.indexOf(active.key);
    const queueRows=visibleReceipts().map(item=>item.key);
    const firstRow=queueRows.indexOf(active.key)+1,lastRow=queueRows.lastIndexOf(active.key)+1;
    const positionLabel=firstRow===lastRow?firstRow:`${firstRow}–${lastRow}`;
    const [headline,tone]=receiptHeadline(review);
    const nav=`<div class="drawer-nav"><button type="button" class="icon-button" data-receipt-step="-1" aria-label="Previous receipt" ${position<=0?'disabled':''}>‹</button><span class="review-position">${positionLabel} of ${queueRows.length}</span><button type="button" class="icon-button" data-receipt-step="1" aria-label="Next receipt" ${position>=reviewQueue.length-1?'disabled':''}>›</button><button type="button" class="icon-button" data-close aria-label="Close">×</button></div>`;
    const heading=`<div class="review-topline"><h2 id="receipt-title" class="verdict ${tone}" tabindex="-1">${escape(headline)}</h2>${nav}</div>`;
    const notice='<div id="receipt-notice" class="callout warn" role="status" hidden></div>';
    const why=`<details class="bank-memo"><summary>Details</summary><p>${escape(reason)}</p><p>${escape(active.bank.account)} · ${escape(active.bank.memo)}</p></details>`;
    const deciding=editable&&active.category!=='duplicate'&&!isIgnored(active);
    const partial=deciding&&receiptChoice==='partial'&&partialOffer;
    const candidates=deciding&&!partial&&!active.allocations.length?active.candidates??[]:[];
    const exportIssue=review?.status==='approved'&&!currentBatch?blockers(active,review):'';
    let actions='';
    if(deciding){
      const confirm=partial?'Confirm partial payment':hasNext?'Confirm & next':'Confirm';
      const ready=partial||candidates.length||working.some(line=>line.input)||editorOpen;
      actions=`${ready?`<button class="button primary" id="confirm-match">${confirm}</button>`:''}
        ${partial?'<button type="button" class="button secondary" data-find-invoice>Find another invoice</button>':`<button type="button" class="button ${ready?'secondary':'primary'}" data-edit aria-expanded="${editorOpen}">${editorOpen?'Done editing':working.some(line=>line.input)?'Edit':'Find invoice'}</button>`}
        ${partialOffer&&!partial?'<button type="button" class="button secondary" data-partial-choice>Partial payment</button>':''}`;
    }
    if(editable&&!isIgnored(active))actions+='<button type="button" class="button secondary" data-review-later>Later</button><button type="button" class="button secondary" data-ignore>Ignore</button>';
    else if(!currentBatch&&active.category!=='ignored')actions='<button type="button" class="button secondary" data-reopen>Reopen</button>';
    const body=`${renderChecks(candidates,debtors,deciding)}
      ${deciding?'<p id="balance-message" class="compare-result" aria-live="polite" hidden></p>':''}
      ${currentBatch?`<p class="muted">Exported in ${escape(currentBatch)}</p>`:exportIssue?`<p class="muted">Not in OR export: ${escape(exportIssue)}</p>`:''}
      <div class="actions compare-actions">${actions}</div>`;
    const motion=reducedMotion()?'':panelMotion;panelMotion='';
    $('#receipt-form').innerHTML=`<div class="review-main ${motion}">${heading}${notice}${body}${why}</div>`;
    updateDraftBalance();
  }

  function receiptHeadline(review){
    if(review?.status==='approved')return ['Confirmed','good'];
    if(isIgnored(active))return ['Ignored',''];
    if(partialOffer)return ['Invoice found, paid less','warn'];
    const several=active.allocations.length>1;
    return {
      matched:['Invoice found','good'],multiple:['Invoices found','good'],group:['Invoices found','good'],
      deduction:['Invoice found, with credit note','good'],'suggested-credit':['Check: invoice with credit note','warn'],
      'similar-payer':['Invoice found. Same customer?','warn'],'suggested-split':[several?'Check these invoices':'Check this invoice','warn'],
      'split-options':['Which invoices were paid?','warn'],advice:['Which invoice was paid?','warn'],ambiguous:['Which invoice was paid?','warn'],
      'possible-cash-bill':['Same amount, different name','warn'],'payer-unverified':['Invoice found. Same customer?','warn'],
      'amount-mismatch':[active.referenceMatched?'Invoice found, amount is different':'No invoice with this amount','warn'],
      'likely-or':['Invoice not in the list','bad'],'invoice-missing':['No open invoice','bad'],unmatched:['Customer not found','bad'],
      'invoice-date':['Invoice is dated after the payment','warn'],'outlet-advice':['Need details from the customer','warn'],
      'non-ar':['Not a customer payment',''],duplicate:['This payment appears twice','bad']
    }[active.category]??[statuses[active.category]?.[0]??'Check this payment','warn'];
  }

  const bankSays=memo=>memo.replace(/^.*?\bNO:\s*\d{6}/i,'').replace(/^IMEPS\d+\s+\d{5}/i,'').replace(/^X+\d{4}\s*/i,'').trim()||memo;

  // The bank text names an invoice by its last six digits, or by three digits after another invoice: "088514,823".
  function bankNames(memo,number){
    const digits=number.replace(/\D/g,''), tail=digits.slice(-6);
    return digits.length>=6&&(new RegExp(`(?<!\\d)(?:\\d{2})?${tail}(?!\\d)`).test(memo)||new RegExp(`${tail.slice(0,3)}\\d{3}(?:\\s*[,/&]\\s*\\d{3})*\\s*[,/&]\\s*${tail.slice(3)}(?!\\d)`).test(memo));
  }

  function renderChecks(candidates,debtors,deciding){
    const memo=bankSays(active.bank.memo), editing=deciding&&editorOpen;
    const ledger=new Map(state.invoices.map(item=>[invoiceLabel(item),item]));
    const lines=working.filter(line=>line.input);
    const chosen=[...new Set(lines.map(line=>line.input))].map(input=>({input,item:ledger.get(input)}));
    const listed=candidates.length?candidates:chosen.map(({item})=>item).filter(Boolean);
    const name=code=>escape(debtors.get(code)??code);
    const none=isIgnored(active)||active.category==='non-ar';
    const advised=adviceMatched.includes(active.reason);
    const known=active.payerCodes??[];
    const codes=[...new Set(listed.map(item=>item.code))];
    const customers=codes.length?codes:known;
    // Wider groups come from whole-period matches, so their first names already agree with the payer.
    const group=['suggested-split','split-options'].includes(active.category);
    const nameOk=!none&&(advised||known.length>0&&!active.similarPayer&&(group||customers.every(code=>known.includes(code))));
    const customerText=!known.length&&customers.length>1?'<span class="missing">Not in Debtor List</span><small class="block">Same amount on these invoices:</small>':customers.length?`${name(customers[0])}${customers.length>1?` <small>+${countLabel(customers.length-1,"outlet")}</small>`:''}`:`<span class="missing">${none?'—':active.category==='duplicate'?'Not checked':'Not in Debtor List'}</span>`;

    const named=listed.filter(item=>bankNames(memo,item.number)).map(item=>item.number);
    const absent=['likely-or','unmatched'].includes(active.category)?[...new Set(active.reason.match(/TME-\d{2}-\d{6}/g)??[])]:[];
    const order=/\bDO[\s-]*\d{3,}/i.exec(memo)?.[0];
    const bankNumber=advised?'On payment advice':[...named,...absent].join(', ')||order||'Not written';
    // Until something is ticked, compare with the invoices the payer named, so the row that differs stands out.
    const shown=chosen.length?chosen:active.referenceMatched?listed.filter(item=>named.includes(item.number)).map(item=>({item})):[];
    const numberOk=shown.length>0&&(advised||shown.every(({item})=>item&&bankNames(memo,item.number)));

    let credit=0, readable=true;
    try{credit=C.sum(lines.map(line=>line.deduction?C.cents(line.deduction):0));}catch{readable=false;}
    const due=C.sum(shown.map(({item})=>item?.outstanding??0))-credit;
    const amountOk=readable&&shown.length>0&&due===active.bank.amount;

    const invoiceRow=(item,index)=>{
      const text=`<span><strong>${escape(item.number)}</strong><small>${codes.length>1?`${name(item.code)} · `:''}${item.date?escape(receiptDate(item.date)):''}</small></span><strong class="money">${money(item.outstanding)}</strong>`;
      return candidates.length?`<label class="invoice-option"><input type="checkbox" data-candidate="${index}" aria-label="Select ${escape(item.number)}" ${working.some(line=>line.input===invoiceLabel(item))?'checked':''}>${text}</label>`:`<div class="invoice-option">${text}</div>`;
    };
    const extra=candidates.length?chosen.map(({item})=>item).filter(item=>item&&!candidates.includes(item)):[];
    const single=listed.length===1&&!candidates.length;
    const hint=active.category==='outlet-advice'?active.hint||'Upload their payment advice in Outlet details':active.category==='duplicate'?'Not checked':active.reason.includes('dated after')?'Only newer invoices':absent.length?'Not in list':'None found';
    const numberText=single?`<strong>${escape(listed[0].number)}</strong>${listed[0].date?`<small class="block">${escape(receiptDate(listed[0].date))}</small>`:''}`:
      listed.length?`${active.hint?`<p class="compare-hint">${escape(active.hint)}</p>`:''}${candidates.length&&active.splitOptions?.length?renderSplitOptions(active,debtors):''}<div class="invoice-list">${listed.map(invoiceRow).join('')}${extra.map(item=>`<div class="invoice-option"><span><strong>${escape(item.number)}</strong></span><strong class="money">${money(item.outstanding)}</strong></div>`).join('')}</div>`:
      `<span class="missing">${none?'—':escape(hint)}</span>`;
    const credits=lines.filter(line=>line.credit).map(line=>`<small class="block">Less credit note ${escape(line.credit)}: RM ${escape(line.deduction)}</small>`).join('');
    const amountText=shown.length?`<strong class="figure">${readable?money(due):'—'}</strong>${credits}`:`<span class="missing">${none?'—':candidates.length?'Tick an invoice':'—'}</span>`;

    const row=(label,bank,invoice,ok)=>`<tr class="${ok||none?'':'unmatched'}"><th scope="row">${label}</th><td>${bank}</td><td>${invoice}</td><td class="tick">${ok?'<span class="tick-on" role="img" aria-label="Matches">✓</span>':`<span class="tick-off" role="img" aria-label="${none?'Not needed':'Does not match'}"></span>`}</td></tr>`;
    return `<table class="checks"><thead><tr><td></td><th scope="col">Bank statement</th><th scope="col">Invoice</th><td></td></tr></thead><tbody>
      ${row('Name',`<strong>${escape(memo)}</strong><small class="block">${escape(receiptDate(active.bank.date))}</small>`,customerText,nameOk)}
      ${row('Invoice no.',escape(bankNumber),editing?'<span class="missing">Choose below</span>':numberText,!editing&&numberOk)}
      ${row('Amount',`<strong class="figure">${money(active.bank.amount)}</strong>`,editing?'<span class="missing">Choose below</span>':amountText,!editing&&amountOk)}
    </tbody></table>${editing?`<div class="check-editor">${renderAllocationEditor()}</div>`:''}`;
  }

  function renderSplitOptions(receipt,debtors){
    const chosen=new Set(working.map(line=>line.input));
    return `<div class="split-options" role="group" aria-label="Possible splits">${receipt.splitOptions.map((items,index)=>{
      const on=items.length===chosen.size&&items.every(item=>chosen.has(invoiceLabel(item)));
      const accounts=new Set(items.map(item=>item.code));
      const names=[...accounts].map(code=>debtors.get(code)??code);
      const label=receipt.splitLabels?.[index];
      return `<button type="button" class="split-option" data-split-option="${index}" aria-pressed="${on}"><span class="split-title">Option ${index+1}${label?` · ${escape(label)}`:''}</span><small>${countLabel(items.length,'invoice')} · ${countLabel(accounts.size,'account')} · ${escape(names.slice(0,2).join(', '))}${names.length>2?` +${names.length-2}`:''}</small></button>`;
    }).join('')}</div>`;
  }

  function renderAllocationEditor(){
    const options=choicesForReceipt();
    return `<datalist id="invoice-options">${[...options.keys()].map(label=>`<option value="${escape(label)}"></option>`).join('')}</datalist><div class="allocations">${working.map((line,index)=>`<div class="allocation"><label class="field">Invoice<input list="invoice-options" name="input" value="${escape(line.input)}" placeholder="Find by number or debtor"></label><label class="field">Cash (RM)<input name="cash" inputmode="decimal" value="${escape(line.cash)}"></label><label class="field">CN No.<input name="credit" value="${escape(line.credit)}"></label><label class="field">CN amount<input name="deduction" inputmode="decimal" value="${escape(line.deduction)}"></label><button class="button secondary small" type="button" data-remove="${index}">Remove</button></div>`).join('')}</div><button class="button secondary small editor-toggle" type="button" data-add>Add invoice</button><label class="field">Review note<input id="review-note" maxlength="240" value="${escape(draftNote)}"></label>`;
  }

  function readWorking(){
    if(!editorOpen||receiptChoice==='partial')return working;
    return [...document.querySelectorAll('.allocation')].map(el=>Object.fromEntries(['input','cash','credit','deduction'].map(name=>[name,el.querySelector(`[name="${name}"]`).value.trim()])));
  }

  function updateDraftBalance(){
    const result=$('#balance-message'), button=$('#confirm-match');
    if(!result)return;
    const lines=readWorking().filter(line=>line.input||line.credit||line.deduction);
    let cash=0, credit=0, valid=true;
    try{cash=C.sum(lines.map(line=>line.cash?C.cents(line.cash):0));credit=C.sum(lines.map(line=>line.deduction?C.cents(line.deduction):0));}catch{valid=false;}
    const remaining=active.bank.amount-cash;
    const ready=valid&&lines.length>0&&remaining===0&&lines.every(line=>line.input);
    if(button)button.disabled=!ready;
    const ledger=choicesForReceipt();
    const left=C.sum([...new Set(lines.map(line=>line.input))].map(input=>ledger.get(input)?.outstanding??0))-cash-credit;
    const [text,tone]=!valid?['Check the amounts','warn']:!lines.some(line=>line.input)?['','']:
      remaining>0?[`${money(remaining)} left to match`,'warn']:remaining<0?[`Invoice is ${money(-remaining)} more than the payment`,'warn']:
      left>0?[`Paid ${money(left)} less. It stays on the invoice.`,'warn']:editorOpen?['✓ Amount matches','good']:['',''];
    result.hidden=!text;
    result.textContent=text;
    result.className=`compare-result ${tone}`;
  }

  function saveDraft(){working=readWorking();draftNote=$('#review-note')?.value??draftNote;}

  function rememberReceipt(){
    saveDraft();
    const draft={lines:working,note:draftNote,open:editorOpen,choice:receiptChoice};
    drafts.set(active.key,draft);
    return draft;
  }

  function leaveReceipt(){
    if(active&&!state.reviews[active.key]&&!isIgnored(active))rememberReceipt();
    closePanel();
    active=null;
  }

  function receiptDecision(status){
    if(!active||currentBatch||active.category==='ignored')return;
    if(status!=='open'&&state.reviews[active.key])return;
    saveDraft();
    const index=reviewQueue.indexOf(active.key);
    const reviews={...state.reviews};
    if(status==='open')delete reviews[active.key];
    else {
      const reason=draftNote.trim();
      let allocations=[];
      if(status==='approved') {
        const invoices=choicesForReceipt();
        allocations=working.filter(line=>line.input||line.credit||line.deduction).map(line=>{
          const invoice=invoices.get(line.input);
          if(!invoice)throw new Error('Select an invoice from the list for every allocation.');
          return {key:C.invoiceKey(invoice),cash:line.cash?C.cents(line.cash):0,credit:line.credit,deduction:line.deduction?C.cents(line.deduction):0};
        });
        const error=C.approvalIssue(active,allocations,state,accepted.filter(a=>a.key!==active.key));
        if(error)throw new Error(error);
      }
      reviews[active.key]={status,allocations,reason,at:stamp()};
    }
    const deferred={...state.deferred};
    delete deferred[active.key];
    save({...state,reviews,deferred});
    drafts.delete(active.key);
    const message=status==='open'?'Receipt reopened.':status==='excluded'?'Receipt ignored.':'Match confirmed.';
    const visible=new Set(visibleReceipts().map(item=>item.key));
    const next=status!=='open'?reviewQueue.slice(index+1).find(key=>visible.has(key)&&!state.reviews[key]):null;
    const listOffset=$('.transaction-list')?.scrollTop??0;
    reviewQueue=reviewQueue.filter(key=>visible.has(key));
    const leaving=reducedMotion()?null:document.querySelector(`tr[data-receipt="${active.key}"]`);
    const refreshList=()=>{
      const before=rowPositions();
      render();
      if($('.transaction-list'))$('.transaction-list').scrollTop=listOffset;
      slideRows(before);
      if(!next){$('[data-result][aria-pressed="true"]')?.focus({preventScroll:true});notify(message);}
    };
    if(next){
      openReceipt(next);
      const notice=$('#receipt-notice');
      if(notice){notice.classList.remove('warn');notice.textContent=message;notice.hidden=false;}
    }else{
      closePanel();
      active=null;
    }
    if(leaving){leaving.classList.add('leaving');setTimeout(refreshList,230);}
    else refreshList();
  }

  function rowPositions(){
    return new Map([...document.querySelectorAll('.transaction-list tr[data-receipt]')].map(row=>[row.dataset.receipt,row.getBoundingClientRect().top]));
  }

  function slideRows(before){
    if(reducedMotion()||!before.size)return;
    for(const row of document.querySelectorAll('.transaction-list tr[data-receipt]')){
      const top=before.get(row.dataset.receipt);
      if(top===undefined)continue;
      const shift=top-row.getBoundingClientRect().top;
      if(Math.abs(shift)>1)row.animate([{transform:`translateY(${shift}px)`},{transform:'none'}],{duration:280,easing:'cubic-bezier(.2,.8,.2,1)'});
    }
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

  const savedMethod=()=>{try{return localStorage.getItem('tme-ar-payment-method')||'BANK:PBB';}catch{return 'BANK:PBB';}};

  async function copyRows(rows){
    if(!navigator.clipboard?.writeText)throw new Error('This browser cannot copy here. Use Download XLS instead.');
    await navigator.clipboard.writeText(W.clipboardText(rows));
  }

  async function createBatch(form,copy){
    const method=form.elements.method.value.trim();
    if(!method || method.length>20 || /[\u0000-\u001f]/.test(method))throw new Error('Enter a valid AutoCount PaymentMethod code.');
    const items=exportable();
    if(!items.length)throw new Error('No eligible approved receipts.');
    const at=stamp(), keys=items.map(item=>item.key), id=`TME-TEST-${at.slice(0,10)}-${state.batches.length+1}`;
    try{localStorage.setItem('tme-ar-payment-method',method);}catch{}
    const rows=buildPaymentRows(items,method);
    if(copy)await copyRows(rows);
    const file=copy?null:W.makeXls(rows);
    save({...state,batches:[{id,at,keys,total:C.sum(items.map(item=>item.bank.amount)),rows},...state.batches]});
    if(file)download(`${id}.xls`,file,'application/vnd.ms-excel');
    exportOpen=false;render();
    notify(copy?`Copied ${countLabel(rows.length,'row')}. In AutoCount open Import AR Payment and click Paste from Clipboard. Check the rows before you click Import.`:'Workbook created and stored in batch history.');
  }

  function reviewCsv(){
    const headings=['TransactionId','Date','BankReference','DebtorCode','DocumentNo','CashApplied','CreditNote','Status','ReviewedAt','Reason','CreditDeduction'];
    const data=results.flatMap(item=>{
      if(item.category==='ignored')return [];
      const review=state.reviews[item.key];
      if(!review)return [];
      const lines=review.allocations.length?review.allocations:[{}];
      return lines.map(line=>[item.key,item.bank.date,item.bank.reference??'',line.key?.split('|')[1],line.key?.split('|')[3],line.cash!==undefined?line.cash/100:'',line.credit,review.status,review.at,review.reason,line.deduction!==undefined?line.deduction/100:'']);
    });
    if(!data.length)throw new Error('Review a receipt before exporting a review record.');
    download('TME-Matching-Review.csv',C.csv([headings,...data]),'text/csv');
  }

  const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));

  function showProgress(percent,label){
    progress=percent;
    progressLabel=label;
    $('#progress-label').textContent=label;
    $('#progress-value').textContent=`${percent}%`;
    $('#progress-bar').style.width=`${percent}%`;
    $('#progress [role=progressbar]').setAttribute('aria-valuenow',String(percent));
  }

  async function checkBank(file){
    if(busy)return;
    if(!ready())throw new Error('Upload valid Debtor List and Outstanding Invoice List files first.');
    if(file&&reviewLocked())throw new Error('This batch has reviewed receipts. Start a new batch to upload another statement.');
    const wasComplete=completed;
    busy='bank';completed=false;progress=0;progressLabel='Preparing check…';
    notify('');render();
    try {
      await pause(80);
      showProgress(12,'Reading the bank statement…');
      await pause(310);
      const bank=file?await I.readFile('bank',file,p=>showProgress(12+Math.floor(p*38),'Reading and reconciling the bank statement…')):state.bank;
      if(!bank.length)throw new Error('No MYR bank credits were found in the file.');
      showProgress(57,'Checking invoices and outlet references…');
      await pause(360);
      const next={...state,bank,checked:true,deferred:file?{}:state.deferred,uploads:{...state.uploads,bank:file?.name??state.uploads.bank??'Previously loaded bank statement'}};
      showProgress(78,'Matching bank receipts and checking totals…');
      await pause(400);
      const computed=C.matches(next);
      save(next,computed);
      drafts.clear();
      showProgress(100,'Check complete');
      await pause(420);
      resultView=initialResultView();
      completed=true;
      filesOpen=false;
      revealResults=true;
    } catch (error) {
      completed=wasComplete;
      progressLabel=wasComplete?'Check complete':'';
      notify(error.message,true);
    } finally {
      busy='';render();
    }
  }

  async function importSource(input,kind,recheckAfter=true){
    const file=input.files[0];
    if(!file||busy)return;
    if(kind==='bank'){await checkBank(file);return;}
    if(kind!=='advice'&&state.uploads[kind]&&reviewLocked())throw new Error('This batch has reviewed receipts. Start a new batch to replace the accounting files.');
    busy=kind;notify('');render();
    let recheck=false;
    try {
      const rows=await I.readFile(kind,file);
      if(['debtors','invoices','advice'].includes(kind)&&Array.isArray(rows)&&!rows.length)throw new Error(`The ${sourceLabels[kind]} file has no valid records.`);
      const next={...state,checked:false,uploads:{...state.uploads,[kind]:file.name},source:state.source||'Uploaded sources'};
      if(kind==='advice'&&!Array.isArray(rows)){
        next.collections=[...state.collections.filter(doc=>doc.id!==rows.id),{...rows,name:file.name}];
      }else if(kind==='advice'){
        const references=new Set(rows.map(row=>row.reference.toUpperCase()));
        next.advice=[...state.advice.filter(row=>!references.has(row.reference.toUpperCase())),...rows];
      }else{
        next[kind]=rows;
        next.deferred={};
      }
      const duplicates=C.validate({...next,invoices:kind==='invoices'?rows:[],credits:kind==='credits'?rows:[]}).filter(issue=>issue.startsWith('Duplicate'));
      if(duplicates.length)throw new Error(`Duplicate records found.\n${duplicates.slice(0,4).join('\n')}`);
      const complete=required.every(key=>next.uploads[key]);
      const issues=complete?C.validate(next):[];
      if(issues.length)throw new Error(`Check the debtor codes and duplicate records in the accounting files.\n${issues.slice(0,5).join('\n')}`);
      save(next);drafts.clear();completed=false;progressLabel='';
      recheck=recheckAfter&&['advice','credits'].includes(kind)&&state.bank.length>0&&ready();
    } finally {
      busy='';render();
    }
    if(recheck)await checkBank();
  }

  function beginReview(view){
    if(resultView!==view)issueFilter='';
    resultView=view;
    $('#results').innerHTML=renderResults();
    const first=visibleReceipts().find(item=>!state.reviews[item.key]);
    if(first)openReceipt(first.key);
    else $('#receipt-search')?.focus();
  }

  function openExport(){
    const panel=$('#or-export');
    if(!panel)return;
    exportOpen=true;
    const eligible=exportable();
    panel.outerHTML=renderORExport(eligible);
    $('#batch-rail').innerHTML=renderBatchRail('export',eligible.length);
    const target=$('#export-form input')??$('#or-export h2');
    target.focus();
    target.scrollIntoView({block:'nearest'});
  }

  document.addEventListener('click',event=>{
    if(event.target.closest('.row-select'))return;
    const button=event.target.closest('button, tr[data-receipt]');
    if(!button)return;
    const data=button.dataset;
    const handleReceiptError=error=>{const note=$('#receipt-notice');if(!note)return;note.classList.add('warn');note.textContent=error.message;note.hidden=false;};
    try{
      if(data.outletTemplate!==undefined){outletTemplate();return;}
      if(data.removeAdvice){removeAdvice(data.removeAdvice).catch(error=>notify(error.message,true));return;}
      if(data.splitOption!==undefined&&active?.splitOptions){
        const items=active.splitOptions[Number(data.splitOption)]??[];
        working=items.map(item=>({input:invoiceLabel(item),cash:amount(item.outstanding),credit:'',deduction:''}));
        panelMotion='choice';renderReceipt();
        $(`[data-split-option="${data.splitOption}"]`)?.focus();
        return;
      }
      if(data.bulk){bulkDecision(data.bulk);return;}
      if(data.bulkClear!==undefined){selected.clear();$('#receipt-list').innerHTML=renderReceiptList();return;}
      if(data.bulkUndo!==undefined){undoBulk();return;}
      if(data.bulkDismiss!==undefined){lastBulk=null;updateBulkBar();return;}
      if(data.sheetLink!==undefined){configureFinanceSheet();return;}
      if(data.rail){
        if(data.rail==='outlets'){
          if(active)leaveReceipt();
          page='outlets';exportOpen=false;render();$('#outlet-title')?.focus();return;
        }
        if(page==='outlets'){page='main';render();}
        if(data.rail==='review'){
          if(active)$('#receipt-title').focus();
          else beginReview(initialResultView());
          return;
        }
        if(active)leaveReceipt();
        if(data.rail==='files'){
          const files=$('#batch-files');
          files.open=true;
          files.querySelector('summary').focus();
        }else if(data.rail==='export')openExport();
        else $('[data-result][aria-pressed="true"]')?.focus();
        return;
      }
      if(data.nextStep){
        if(data.nextStep==='files'){
          const files=$('#batch-files');
          files.open=true;
          const input=data.fileKind?files.querySelector(`[data-import="${data.fileKind}"]:enabled`):null;
          (input??files.querySelector('summary')).focus();
          input?.click();
        }else if(data.nextStep==='check'){
          checkBank().catch(error=>notify(error.message,true));
        }else if(data.nextStep==='export'){
          openExport();
        }else{
          beginReview(data.nextStep);
        }
        return;
      }
      if(data.result){resultView=data.result;issueFilter='';listMotion=!reducedMotion();$('#results').innerHTML=renderResults();listMotion=false;$('#batch-rail').innerHTML=renderBatchRail('review',exportable().length);$('#results').querySelector(`[data-result="${resultView}"]`).focus();return;}
      if(data.runExisting!==undefined){checkBank().catch(error=>notify(error.message,true));return;}
      if(data.adviceTemplate!==undefined){download('TME-Payment-Advice-Template.csv',C.csv([C.columns.advice]),'text/csv');return;}
      if(data.receipt){
        if(page==='outlets'){
          const item=results.find(row=>row.key===data.receipt);
          page='main';issueFilter='';receiptQuery='';
          if(item)resultView=isIgnored(item)?'ignored':success(item)?'success':'fail';
          render();
        }
        openReceipt(data.receipt);return;
      }
      if(data.receiptStep!==undefined&&active){
        const next=reviewQueue[reviewQueue.indexOf(active.key)+Number(data.receiptStep)];
        if(next){if(!state.reviews[active.key]&&!isIgnored(active))rememberReceipt();openReceipt(next);}
        return;
      }
      if(data.close!==undefined){leaveReceipt();return;}
      if(data.reviewLater!==undefined&&active){
        const next=reviewQueue.slice(reviewQueue.indexOf(active.key)+1).find(key=>!state.reviews[key]);
        const draft=rememberReceipt();
        save({...state,deferred:{...state.deferred,[active.key]:draft}},results);
        if(next)openReceipt(next);
        else{leaveReceipt();notify('Draft saved for review.');}
        return;
      }
      if(data.partialChoice!==undefined&&partialOffer){
        receiptChoice='partial';
        editorOpen=false;
        working=[{input:invoiceLabel(partialOffer.invoice),cash:amount(partialOffer.allocation.cash),credit:'',deduction:''}];
        panelMotion='choice';
        renderReceipt();
        $('#confirm-match').focus();
        return;
      }
      if(data.findInvoice!==undefined&&active){
        saveDraft();
        const usingSuggestion=receiptChoice==='partial'&&working[0]?.cash===amount(partialOffer.allocation.cash);
        if(usingSuggestion)working=[];
        if(!working.some(line=>!line.input))working.push({input:'',cash:'',credit:'',deduction:''});
        receiptChoice='allocation';
        editorOpen=true;
        panelMotion='choice';
        renderReceipt();
        $('#receipt-form .allocation:last-child input')?.focus();
        return;
      }
      if(data.edit!==undefined){
        saveDraft();
        editorOpen=!editorOpen;
        if(editorOpen&&!working.length)working=[{input:'',cash:'',credit:'',deduction:''}];
        renderReceipt();
        (editorOpen&&$('#receipt-form .allocation input')||$('#receipt-form [data-edit]')).focus();
        return;
      }
      if(data.remove!==undefined || data.add!==undefined){saveDraft();if(data.add!==undefined)working.push({input:'',cash:'',credit:'',deduction:''});else working.splice(Number(data.remove),1);renderReceipt();if(data.add!==undefined)$('#receipt-form .allocation:last-child input')?.focus();return;}
      if(data.ignore!==undefined){receiptDecision('excluded');return;}
      if(data.reopen!==undefined){receiptDecision('open');return;}
      if(data.exportToggle!==undefined){
        if(!exportOpen)openExport();
        else{exportOpen=false;$('#or-export').outerHTML=renderORExport();$('#batch-rail').innerHTML=renderBatchRail('review',exportable().length);$('[data-export-toggle]')?.focus();}
        return;
      }
      if(button.id==='backup'){download(`TME-workspace-${stamp().slice(0,10)}.json`,JSON.stringify(state),'application/json');return;}
      if(data.newBatch!==undefined){
        exportOpen=false;
        if(!window.confirm('Start a new batch? The current files and reviews will download as a backup.'))return;
        download(`TME-workspace-${stamp().slice(0,10)}.json`,JSON.stringify(state),'application/json');
        save({...current(),batches:state.batches});drafts.clear();completed=false;progressLabel='';extrasOpen=false;filesOpen=false;issueFilter='';receiptQuery='';resultView='success';$('#advanced').open=false;notify('');render();return;
      }
      if(data.reviewCsv!==undefined){reviewCsv();return;}
      if(data.batchCsv!==undefined){download('TME-Export-Log.csv',C.csv([['BatchId','CreatedAt','TransactionCount','Amount','Status','ImportedAt'],...state.batches.map(batch=>[batch.id,batch.at,batch.keys.length,batch.total/100,'Test',''])]),'text/csv');return;}
      if(data.clearBatches!==undefined){
        if(!window.confirm('Clear the export history? Confirmed payments stay confirmed and can be exported again. Only do this if nothing was imported into AutoCount.'))return;
        exportOpen=false;save({...state,batches:[]});render();notify('Export history cleared. You can export again.');return;
      }
      if(data.copyBatch){
        const batch=state.batches.find(item=>item.id===data.copyBatch);
        const current=batch.rows.find(row=>row[11])?.[11]??'';
        const entered=window.prompt('AutoCount Payment Method code for these rows',savedMethod()||current);
        if(entered===null)return;
        const method=entered.trim();
        if(!method||method.length>20||/[\u0000-\u001f]/.test(method))throw new Error('Enter a valid AutoCount PaymentMethod code.');
        try{localStorage.setItem('tme-ar-payment-method',method);}catch{}
        const rows=batch.rows.map(row=>row[11]?Object.assign([...row],{11:method}):row);
        if(method!==current)save({...state,batches:state.batches.map(item=>item===batch?{...item,rows}:item)});
        copyRows(rows).then(()=>notify(`Copied ${batch.id} again. Paste it in AutoCount with Paste from Clipboard.`)).catch(error=>notify(error.message,true));return;}
      if(data.batch){const batch=state.batches.find(item=>item.id===data.batch);download(`${batch.id}.xls`,W.makeXls(batch.rows),'application/vnd.ms-excel');}
    }catch(error){if(active&&$('#receipt-dialog').open)handleReceiptError(error);else notify(error.message,true);}
  });

  document.addEventListener('change',async event=>{
    const input=event.target;
    if(input.dataset.candidate!==undefined&&active){
      const item=active.candidates[Number(input.dataset.candidate)];
      if(!item)return;
      saveDraft();
      const label=invoiceLabel(item);
      working=working.filter(line=>line.input!==label);
      if(input.checked)working.push({input:label,cash:amount(item.outstanding),credit:'',deduction:''});
      const offset=$('.checks .invoice-list')?.scrollTop??0;renderReceipt();if($('.checks .invoice-list'))$('.checks .invoice-list').scrollTop=offset;$(`[data-candidate="${input.dataset.candidate}"]`)?.focus({preventScroll:true});
      return;
    }
    if(input.dataset.select!==undefined){input.checked?selected.add(input.dataset.select):selected.delete(input.dataset.select);lastBulk=null;const all=$('[data-select-all]');if(all){const boxes=[...document.querySelectorAll('[data-select]')];all.checked=boxes.length>0&&boxes.every(box=>box.checked);all.indeterminate=!all.checked&&boxes.some(box=>box.checked);}updateBulkBar();return;}
    if(input.dataset.selectAll!==undefined){for(const box of document.querySelectorAll('[data-select]')){box.checked=input.checked;input.checked?selected.add(box.dataset.select):selected.delete(box.dataset.select);}lastBulk=null;updateBulkBar();return;}
    if(input.id==='issue-filter'){issueFilter=input.value;$('#receipt-list').innerHTML=renderReceiptList();return;}
    if(!input.dataset.import&&input.id!=='restore')return;
    try {
      if(input.dataset.import==='advice'&&input.multiple){await importAdviceFiles(input.files);return;}
      if(input.dataset.import){await importSource(input,input.dataset.import);return;}
      if(!input.files[0])return;
      if(input.files[0].size>20_000_000)throw new Error('The backup file is too large.');
      if(sheets.some(kind=>state[kind].length))throw new Error('This batch already has data. Start a new batch before restoring a backup.');
      const next=decode(JSON.parse(await input.files[0].text()));
      const issues=C.validate(next);
      if(issues.length)throw new Error(issues.slice(0,5).join('\n'));
      save(next);drafts.clear();completed=Boolean(next.checked&&ready());resultView=initialResultView();render();notify('Backup restored.');
    }catch(error){notify(error.message,true);}
    finally{input.value='';}
  });
  document.addEventListener('input',event=>{
    if(event.target.id==='receipt-search'){receiptQuery=event.target.value;$('#receipt-list').innerHTML=renderReceiptList();}
    if(event.target.closest('.allocation'))updateDraftBalance();
  });
  $('#receipt-dialog').addEventListener('cancel',event=>{event.preventDefault();leaveReceipt();});
  $('#receipt-dialog').addEventListener('close',event=>{if(!event.target.open){active=null;document.body.classList.remove('reviewing');for(const row of document.querySelectorAll('tr.is-active')){row.classList.remove('is-active');row.removeAttribute('aria-current');}}});
  document.addEventListener('keydown',event=>{if(event.key==='Escape'&&$('#receipt-dialog').open&&!event.defaultPrevented){event.preventDefault();leaveReceipt();}});
  document.addEventListener('submit',event=>{
    if(!['receipt-form','export-form'].includes(event.target.id))return;
    event.preventDefault();
    try{if(event.target.id==='receipt-form')receiptDecision('approved');else createBatch(event.target,event.submitter?.value!=='download').catch(error=>notify(error.message,true));}
    catch(error){if(event.target.id==='receipt-form'){const notice=$('#receipt-notice');notice.classList.add('warn');notice.hidden=false;notice.textContent=error.message;}else notify(error.message,true);}
  });
  document.addEventListener('dragover',event=>{
    const zone=event.target.closest?.('#outlet-drop');
    if(!zone||busy)return;
    event.preventDefault();zone.classList.add('dragging');
  });
  document.addEventListener('dragleave',event=>{event.target.closest?.('#outlet-drop')?.classList.remove('dragging');});
  document.addEventListener('drop',event=>{
    const zone=event.target.closest?.('#outlet-drop');
    if(!zone)return;
    event.preventDefault();zone.classList.remove('dragging');
    if(busy)return;
    importAdviceFiles(event.dataTransfer.files).catch(error=>notify(error.message,true));
  });
  document.addEventListener('toggle',event=>{
    const detail=event.target;
    if(!detail.isConnected)return;
    if(detail.id==='advanced')extrasOpen=detail.open;
    if(detail.classList.contains('outlet-row'))detail.open?outletOpen.add(detail.dataset.outlet):outletOpen.delete(detail.dataset.outlet);
    if(detail.id==='batch-files'&&completed&&busy!=='bank')filesOpen=detail.open;
  },true);
  window.addEventListener('storage',event=>{if(event.key===storageKey()){persistError='This batch changed in another tab. Reload this page.';notify(persistError,true);}});
  recalculate();
  completed=Boolean(state.checked&&ready());
  resultView=initialResultView();
  render();
})();
