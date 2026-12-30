// Report readers return review candidates. Only selected store fields leave this page.
async function textPages(file) {
  if (!window.pdfjsLib) throw Error('PDF reader unavailable.');
  const pdf = await pdfjsLib.getDocument({data:await file.arrayBuffer()}).promise;
  const pages = [];
  try {
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const {items} = await page.getTextContent();
      pages.push(items.filter(x => x.str.trim()).map(x => ({text:x.str.trim(),x:x.transform[4],y:x.transform[5]})));
      page.cleanup();
    }
  } finally { await pdf.destroy(); }
  return pages;
}

function periodIn(text) {
  const match = text.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})\s*[-–]\s*(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (!match) return [];
  function iso(month,day,year) {
    const value = year+'-'+month.padStart(2,'0')+'-'+day.padStart(2,'0');
    const date = new Date(value+'T12:00:00Z');
    if (!Number.isFinite(+date) || date.toISOString().slice(0,10) !== value) throw Error('Invalid report date');
    return value;
  }
  return [iso(...match.slice(1,4)),iso(...match.slice(4,7))];
}

function salesMetrics(pages) {
  if (pages.length !== 5) throw Error('Expected five Sales Performance Report pages.');
  const identities = pdfRows(pages[0]).filter(row => row.cells.some(c => /^[A-Z]{2}\d{3}[A-Z0-9]+$/i.test(c.text)));
  if (!identities.length || identities.some(row => !/Cherrydale Point/i.test(row.cells.map(c=>c.text).join(' '))))
    throw Error('The report must identify Cherrydale Point on every employee row.');
  const opp = reportTable(pages[2],identities.length,8,['cru voice acts','pstpd opps']);
  const gp = reportTable(pages[3],identities.length,8,['accy gp','hometech','apo']);
  if (opp.reason || gp.reason || [...opp.rows,...gp.rows].some(row=>row.length!==8))
    throw Error('Accessory GP or postpaid opportunity columns could not be verified.');
  return {
    accessory_gp: Math.round(gp.rows.reduce((sum,row)=>sum+reportNumber(row[6].text),0)*100)/100,
    postpaid_opportunities: opp.rows.reduce((sum,row)=>sum+reportNumber(row[2].text),0),
    employee_count: identities.length
  };
}

function commissionTotals(pages) {
  const totals = [];
  const locations=pages.flat().filter(c=>/^Location:/i.test(c.text));
  if(!locations.length||locations.some(c=>!/^Location:\s*Cherrydale Point\s*$/i.test(c.text)))throw Error('Commission file contains an unverified store location.');
  for (const page of pages) {
    for (const row of pdfRows(page)) {
      const cells = row.cells.map(c=>c.text);
      const label = cells.findIndex(c=>/^Employee Totals:/i.test(c));
      if (label < 0) continue;
      const name = cells[label].replace(/^Employee Totals:\s*/i,'').trim();
      const values = cells.slice(label+1);
      if (!name || values.length !== 4 || !/^-?\$[\d,]+\.\d\d$/.test(values[3]))
        throw Error('Unrecognized employee subtotal. Review the original commission report.');
      if (totals.some(r=>r.name.toLowerCase()===name.toLowerCase())) throw Error('Repeated employee subtotal.');
      totals.push({name,amount:Number(values[3].replace(/[$,]/g,''))});
    }
  }
  if (!totals.length) throw Error('Employee commission subtotals were not found.');
  return totals;
}

async function reportFileMetadata(file,type) {
  const pages = await textPages(file);
  const dates = periodIn(pages[0].map(c=>c.text).join(' '));
  return {detected_dates:dates,review_required:true,
    ...(type==='sales' ? {store:salesMetrics(pages)} : {commissions:commissionTotals(pages)})};
}

// Exact Ranker labels, never inferred from an ADT metric or a projected count.
function rankerSameHomeStore(home,report){
 const normalize=s=>String(s??'').trim().replace(/^#306\b\s*/i,'').replace(/\s+/g,' ').toLowerCase();
 return normalize(home)==='cherrydale point store'&&normalize(report)==='cherrydale point store';
}
const RANKER_BONUS_HEADERS=Object.freeze({Apo:'Acc Profit Per Opp',Voice:'PSTPD Voice Acts',Internet:'Internet Sales Cnt',
 Opp:'Opp Pstpd Cnt',Cru:'CRU Voice Pstpd GA CT',Events:'Premium Out of Store Event Sales - PPV/Fiber/AIA',Fn:'FirstNet GA'});
const normalizedRankerHeading=x=>String(x??'').trim().replace(/\s+/g,' ').toLowerCase();
const rankerNumber=k=>typeof k==='number'?k:typeof k==='string'&&/^-?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(k.trim())?Number(k):null;
function rankerBonusActuals(headers,row,rates){
 const inputs={};
 for(const [key,label] of Object.entries(RANKER_BONUS_HEADERS)){
  const cols=Object.keys(headers).filter(col=>normalizedRankerHeading(headers[col])===normalizedRankerHeading(label));
  if(cols.length!==1)continue;
  const v=rankerNumber(row[cols[0]]);
  if(Number.isFinite(v)&&(key==='Apo'||Number.isSafeInteger(v)&&v>=0))inputs[key]=v;
 }
 // Optional January 2027 qualification input; older workbooks remain usable.
 const tvColumns=Object.keys(headers).filter(col=>normalizedRankerHeading(headers[col])===normalizedRankerHeading('Prem TV Sales Cnt'));
 if(tvColumns.length===1){const tv=rankerNumber(row[tvColumns[0]]);if(Number.isSafeInteger(tv)&&tv>=0)inputs.Tv=tv;}
 for(const [key,source] of [['Protection','protAdv'],['Next','nextUp'],['Htp','htpAr']]){
  const v=rates?.[source];
  if(Number.isFinite(v)&&v>=0)inputs[key]=v*100; // Official rules use percentage points.
 }
 return inputs;
}

async function inspectRankerWorkbook(file) {
  if (!window.fflate) throw Error('Workbook reader unavailable.');
  const data = new Uint8Array(await file.arrayBuffer());
  let size = 0;
  const parts = fflate.unzipSync(data,{filter:entry=>{
    if (!/^xl\/(?:workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|worksheets\/sheet\d+\.xml)$/.test(entry.name)) return false;
    size += entry.originalSize;
    if(size > 48*1024*1024) throw Error('Workbook exceeds the supported size.');
    return true;
  }});
  function xml(path) {
    if(!parts[path]) throw Error('Missing workbook component.');
    const doc = new DOMParser().parseFromString(fflate.strFromU8(parts[path]),'application/xml');
    if(doc.querySelector('parsererror'))throw Error('Invalid workbook XML.');
    return doc;
  }
  const sheets = Array.from(xml('xl/workbook.xml').getElementsByTagName('sheet'));
  const relationships = Array.from(xml('xl/_rels/workbook.xml.rels').getElementsByTagName('Relationship'));
  const strings = parts['xl/sharedStrings.xml'] ? Array.from(xml('xl/sharedStrings.xml').getElementsByTagName('si'),node=>node.textContent) : [];
  function rows(name) {
    const list=sheets.filter(s=>s.getAttribute('name')===name),sheet=list[0];
    const rels=relationships.filter(r=>r.getAttribute('Id')===sheet?.getAttribute('r:id')),rel=rels[0];
    if(list.length!==1||rels.length!==1)throw Error('Worksheet missing or ambiguous: '+name);
    const path=rel?.getAttribute('Target')||'';
    if(!/^(?:\/xl\/)?worksheets\/sheet\d+\.xml$/.test(path)) throw Error('Worksheet unavailable: '+name);
    return Array.from(xml(path.startsWith('/')?path.slice(1):'xl/'+path).getElementsByTagName('row'),row=>{
      const values={};
      for(const cell of row.getElementsByTagName('c')) {
        const raw=cell.querySelector('v')?.textContent,col=cell.getAttribute('r')?.match(/^([A-Z]+)\d+$/)?.[1];
        if(!col||Object.hasOwn(values,col))throw Error('Invalid or repeated cell address in '+name);
        const type=cell.getAttribute('t');
        values[col]=type==='s'?strings[Number(raw)]:type==='inlineStr'?cell.querySelector('is')?.textContent:type==='e'?undefined:raw;
      }
      return values;
    });
  }
  const spr=rows('SPR Data');
  const firstRow=Object.values(spr[0]||{}).join(' ');
  const periods=[...new Set(Array.from(firstRow.matchAll(/\d{1,2}\/\d{1,2}\/\d{4}\s*[-–]\s*\d{1,2}\/\d{1,2}\/\d{4}/g),m=>periodIn(m[0]).join('|')))];
  const dates=periods.length===1?periods[0].split('|'):[];
  const diagnostics=[];
  if(periods.length!==1)diagnostics.push(periods.length?'The SPR Data header contains conflicting report periods.':'The SPR Data header has no report period.');

  const ranking=rows('CW Rep Ranking');
  const headers=ranking.map((row,i)=>Object.values(row).includes('ATT UID')&&Object.values(row).includes('Location Name')?i:-1).filter(i=>i>=0);
  if(headers.length!==1)throw Error('Ranker identity headings are missing or ambiguous.');
  const [header]=headers;
  if(['ATT UID','Location Name','Employee Name','Roster Location Name'].some(label=>Object.values(ranking[header]).filter(x=>x===label).length!==1))
   diagnostics.push('Ranker store and rep identity headings are missing or ambiguous.');
  const columns=Object.fromEntries(Object.entries(ranking[header]).map(([col,label])=>[label,col]));
  const get=(row,label)=>row[columns[label]];
  const store=ranking.slice(header+1).filter(r=>/#306\b.*Cherrydale/i.test(get(r,'Location Name')||''));
  if(!store.length)throw Error('No Cherrydale #306 rows found.');
  const metrics=ranking[0];
  for(const label of Object.values(RANKER_BONUS_HEADERS)){
   if(Object.values(metrics).filter(x=>normalizedRankerHeading(x)===normalizedRankerHeading(label)).length!==1)
    diagnostics.push('Missing or ambiguous bonus column: '+label+'.');
  }
  const fields=Object.entries(metrics).filter(([,label])=>['PSTPD Voice Acts','FirstNet GA','APO','CRU Voice Pstpd GA CT','Premium Out of Store Event Sales - PPV/Fiber/AIA'].includes(label));
  const rateIds={'1674':'csat','3487':'protAdv','3491':'htpAr','3493':'nextUp'};
  const sources=Object.create(null), duplicates=new Set();
  const rowUids=store.map(row=>normalizeRankerUid(get(row,'ATT UID')));
  const storeUids=new Set(rowUids.filter(Boolean));
  if(storeUids.size!==store.length)diagnostics.push('The store ranking has a missing, invalid, or duplicate AT&T UID.');
  const sourceRows=sheets.some(s=>s.getAttribute('name')==='My Results Rep Data')?rows('My Results Rep Data'):[];
  const currentMonth=dates[0]?new Intl.DateTimeFormat('en-US',{month:'short',year:'numeric',timeZone:'UTC'}).format(new Date(dates[0]+'T12:00:00Z')):'';
  const sourceHeaders=sourceRows.map((r,i)=>r.G==='ATTUID'&&r.J==='KPI ID'&&r.K===currentMonth+' Actual'?i:-1).filter(i=>i>=0);
  const sourceHeader=sourceHeaders.length===1?sourceHeaders[0]:-1;
  if(sourceHeader<0)diagnostics.push('My Results Rep Data has no unique '+(currentMonth||'current-month')+' Actual column.');
  if(sourceHeader>=0){
   for(const row of sourceRows.slice(sourceHeader+1)){
    const uid=normalizeRankerUid(row.G),key=rateIds[row.J];
    if(!storeUids.has(uid)||!Object.hasOwn(rateIds,row.J))continue;
    const pair=uid+':'+key, rates=sources[uid]||=(Object.create(null));
    if(duplicates.has(pair))continue;
    if(Object.hasOwn(rates,key)){delete rates[key];duplicates.add(pair);continue;}
    const raw=String(row.K??'').trim();
    const value=rankerNumber(raw);
    if(raw&&(!Number.isFinite(value)||value<0))diagnostics.push('Invalid '+key+' value for AT&T UID '+uid+'.');
    rates[key]=Number.isFinite(value)&&value>=0?value:null;
   }
  }
  for(const pair of duplicates)diagnostics.push('Repeated rate for AT&T UID '+pair.split(':')[0]+': '+pair.split(':')[1]+'.');
  if(!Object.values(sources).some(r=>Object.values(r).some(Number.isFinite)))diagnostics.push('No usable current-month rate was found for this store.');
  // A missing source row is not the SUMIFS zero cached in the ranking worksheet.
  return {detected_dates:dates,ranker_diagnostics:[...new Set(diagnostics)],review_required:diagnostics.length>0,ranker_rate_version:sourceHeader>=0?1:0,bonus_actual_version:1,ranker_rows:store.map(r=>({
    uid:normalizeRankerUid(get(r,'ATT UID')),name:get(r,'Employee Name'),tier:get(r,'Location Tier'),
    rates:{...sources[normalizeRankerUid(get(r,'ATT UID'))]},
    bonus_actuals:rankerBonusActuals(metrics,r,sources[normalizeRankerUid(get(r,'ATT UID'))]),
    bonus_home_store_confirmed:rankerSameHomeStore(get(r,'Roster Location Name'),get(r,'Location Name')),
    metrics:Object.fromEntries(fields.filter(([col])=>r[col]!=null&&Number.isFinite(Number(r[col]))).map(([col,label])=>[label,Number(r[col])]))
  }))};
}

function verifiedRankerIntake(metadata,today){
 const [start,end]=metadata?.detected_dates||[];
 const diagnostics=[...(metadata?.ranker_diagnostics||[])];
 if(!start||!end||start!==today.slice(0,7)+'-01'||end<start||end>today)
  diagnostics.push('Use a current-month-to-date Ranker, starting on the 1st and ending no later than today (Eastern).');
 const rows=metadata?.ranker_rows||[];
 if(metadata?.ranker_rate_version!==1||!rows.length)diagnostics.push('Could not verify the current-month store rows and rate source.');
 if(diagnostics.length)return {diagnostics:[...new Set(diagnostics)]};
 const incomplete=rows.filter(row=>Object.keys(row.rates||{}).length<4||Object.values(row.rates||{}).some(v=>!Number.isFinite(v))
  ||['Apo','Voice','Internet','Opp','Cru','Events','Fn','Protection','Next','Htp'].some(k=>!Number.isFinite(row.bonus_actuals?.[k]))||!row.bonus_home_store_confirmed).length;
 return {start,end,rows,incomplete,diagnostics:[]};
}

function normalizeRankerUid(value){
 const uid=String(value??'').trim().toUpperCase();
 return /^[A-Z0-9]{4,20}$/.test(uid)?uid:'';
}
function formatRankerRate(value){
 if(typeof value!=='number'||!Number.isFinite(value)||value<0)return '—';
 return new Intl.NumberFormat('en-US',{style:'percent',maximumFractionDigits:2}).format(value);
}
