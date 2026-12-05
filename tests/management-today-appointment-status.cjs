const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const html=fs.readFileSync(path.resolve(__dirname,'../admin.html'),'utf8');
const source=html.slice(html.indexOf('let todayAppointmentsRequest='),html.indexOf('function renderWorkflowCard('));
const list={rows:[],replaceChildren(...rows){this.rows=rows;}},section={hidden:true},status={textContent:''};
const today={open:true},home={classList:{contains:()=>true}};
const admin={active:true,role:'admin',user_id:'manager'};
let day='2026-12-05',rpc,calls=0;
const env=vm.createContext({me:admin,document:{hidden:false},storeDay:()=>day,db:{rpc:()=>{calls++;return rpc();}},
 importNode:(tag,text)=>[tag,text],$:id=>({managementToday:today,home,managementTodayAppointments:section,
 managementTodayAppointmentRows:list,managementTodayAppointmentStatus:status})[id]});
vm.runInContext(source,env);
const fixture={time:'1:30 PM',customer_name:'Example Customer',rep:'Example Rep'};
const saved=()=>({data:[fixture],error:null});
const checkEmpty=()=>{assert.equal(section.hidden,true);assert.equal(list.rows.length,0);};
const empty=()=>{checkEmpty();assert.equal(status.textContent,'');};
(async()=>{
 rpc=async()=>saved();await env.refreshTodayAppointments();
 assert.equal(section.hidden,false);
 assert.match(list.rows[0][1],/1:30 PM ET · Example Customer · Example Rep/);
 for(const fail of [async()=>({data:null,error:Error('fixture')}),async()=>{throw Error('fixture');},async()=>({data:[null]})]){
  rpc=fail;await env.refreshTodayAppointments();checkEmpty();assert.match(status.textContent,/Couldn’t check today’s appointments/);
  rpc=async()=>saved();await env.refreshTodayAppointments();assert.equal(status.textContent,'');assert.equal(section.hidden,false);
 }
 rpc=async()=>({data:[]});await env.refreshTodayAppointments();empty();
 let finish;
 rpc=()=>new Promise(resolve=>{finish=resolve;});
 const afterClose=env.refreshTodayAppointments();
 today.open=false;env.clearTodayAppointments();finish(saved());await afterClose;empty();
 const beforeClosed=calls;await env.refreshTodayAppointments();assert.equal(calls,beforeClosed);
 today.open=true;const afterMidnight=env.refreshTodayAppointments();
 day='2026-12-06';finish(saved());await afterMidnight;empty();
 const afterRole=env.refreshTodayAppointments();
 env.me={...admin,role:'employee'};finish(saved());await afterRole;empty();
 console.log('Management Today separates empty, failed, and recovered appointment reads; old responses remain hidden.');
})().catch(e=>{console.error(e);process.exitCode=1;});
