'use strict';
// Presentation labels only. Raw report headings, KPI keys, and copy formats are separate.
const ELEVATE_KPI_LABELS=Object.freeze({
 VGA:'VGA',UP:'Upgrades',CRU:'CRU',FN:'FirstNet',INT:'Internet',OPPS:'OPPS',
 EVENTS:'Event Sales',GP:'Gross Profit',HTP:'HTP',APO:'APO',CSAT:'CSAT'
});
function kpiDisplayLabel(key){
 return Object.hasOwn(ELEVATE_KPI_LABELS,key)?ELEVATE_KPI_LABELS[key]:key;
}
if(typeof module==='object'&&module.exports)module.exports={kpiDisplayLabel};
