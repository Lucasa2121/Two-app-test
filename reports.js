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
    const sheet=sheets.find(s=>s.getAttribute('name')===name);
    const rel=relationships.find(r=>r.getAttribute('Id')===sheet?.getAttribute('r:id'));
    const path=rel?.getAttribute('Target')||'';
    if(!/^(?:\/xl\/)?worksheets\/sheet\d+\.xml$/.test(path)) throw Error('Worksheet unavailable: '+name);
    return Array.from(xml(path.startsWith('/')?path.slice(1):'xl/'+path).getElementsByTagName('row'),row=>{
      const values={};
      for(const cell of row.getElementsByTagName('c')) {
        const raw=cell.querySelector('v')?.textContent;
        values[cell.getAttribute('r').replace(/\d/g,'')]=cell.getAttribute('t')==='s'?strings[Number(raw)]:raw;
      }
      return values;
    });
  }
  const spr=rows('SPR Data');
  const dates=periodIn(Object.values(spr[0]||{}).join(' '));
  const ranking=rows('CW Rep Ranking');
  const header=ranking.findIndex(row=>Object.values(row).includes('ATT UID')&&Object.values(row).includes('Location Name'));
  if(header<0)throw Error('Ranker identity headings unavailable.');
  const columns=Object.fromEntries(Object.entries(ranking[header]).map(([col,label])=>[label,col]));
  const get=(row,label)=>row[columns[label]];
  const store=ranking.slice(header+1).filter(r=>/#306\b.*Cherrydale/i.test(get(r,'Location Name')||''));
  if(!store.length)throw Error('No Cherrydale #306 rows found.');
  const metrics=ranking[0];
  const fields=Object.entries(metrics).filter(([,label])=>['PSTPD Voice Acts','FirstNet GA','APO','CRU Voice Pstpd GA CT','Premium Out of Store Event Sales - PPV/Fiber/AIA'].includes(label));
  return {detected_dates:dates,review_required:true,ranker_rows:store.map(r=>({
    uid:get(r,'ATT UID'),name:get(r,'Employee Name'),tier:get(r,'Location Tier'),
    metrics:Object.fromEntries(fields.filter(([col])=>r[col]!=null&&Number.isFinite(Number(r[col]))).map(([col,label])=>[label,Number(r[col])]))
  }))};
}
