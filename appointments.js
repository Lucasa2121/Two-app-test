'use strict';
(() => {
 function mountAppointments(root,{rpc,getOwner}){
  if(!root)return null;
  const doc=root.ownerDocument,$=id=>doc.getElementById(id);
  const list=$('appointmentList'),older=$('pastAppointmentList'),olderBox=$('pastAppointments');
  const notice=$('appointmentStatus'),dialog=$('appointmentEditor'),form=$('appointmentForm'),save=$('appointmentSave');
  const warning=$('appointmentConfirm'),warningForm=$('appointmentConfirmForm'),confirm=$('appointmentConfirmAction');
  const feedback=$('appointmentFeedback'),warningFeedback=$('appointmentConfirmFeedback');
  const cancelEditor=$('appointmentEditorCancel');
  const fields=['appointmentName','appointmentPhone','appointmentDate','appointmentTime'].map($);
  const checkNote='A save was not confirmed. Check the shared list before entering it again. If it may still be saving, check again in a moment.';
  let generation=0,request=0,signature='',editing=null,mutation=null,draftId=null,lastTrigger=null;
  let retryCreate=null,checkList=false;
  function resetCreate(){
   retryCreate=null;save.textContent='Save appointment';cancelEditor.textContent='Cancel';
   fields.forEach(field=>{field.readOnly=false;});
  }
  const node=(tag,label,cls)=>{const el=doc.createElement(tag);if(label)el.textContent=label;if(cls)el.className=cls;return el;};
  const errorText=(e,backup)=>['22023','40001','42501'].includes(e?.code)&&typeof e?.message==='string'?e.message:backup;
  const addButton=(host,label,action)=>{
   const button=node('button',label);button.type='button';button.addEventListener('click',()=>action(button));host.append(button);
  };
  const dateLabel=day=>new Date(day+'T12:00:00Z').toLocaleDateString('en-US',{weekday:'short',month:'short',day:'numeric',year:'numeric',timeZone:'UTC'});
  const timeLabel=time=>{const [h,m]=time.split(':').map(Number);return (h%12||12)+':'+String(m).padStart(2,'0')+(h<12?' AM':' PM');};
  const presentPhone=value=>/^\d{10}$/.test(value)?'('+value.slice(0,3)+') '+value.slice(3,6)+'-'+value.slice(6):value;
  function edit(row,trigger){
   if(!getOwner()||dialog.open||warning.open)return;
   lastTrigger=trigger;editing=row||null;draftId=null;resetCreate();form.reset();feedback.textContent='';
   $('appointmentEditorTitle').textContent=row?'Edit appointment time':'New appointment';
   $('appointmentContactFields').hidden=Boolean(row);
   $('appointmentName').required=!row;$('appointmentPhone').required=!row;
   $('appointmentDate').min=storeDay();
   if(row){$('appointmentDate').value=row.day;$('appointmentTime').value=row.time;}
   dialog.showModal();
   $(row?'appointmentDate':'appointmentName').focus();
  }
  function ask(action,row,trigger){
   if(!getOwner()||dialog.open||warning.open)return;
   lastTrigger=trigger;mutation={action,row};warningFeedback.textContent='';
   $('appointmentConfirmTitle').textContent=action==='delete'?'Delete appointment?':'Close out appointment?';
   $('appointmentConfirmText').textContent=action==='delete'?'This permanently removes the appointment from the store list.':'This removes it from the active list and clears the customer name and phone number.';
   confirm.textContent=action==='delete'?'Delete appointment':'Close out';
   warning.showModal();
   $('appointmentConfirmCancel').focus();
  }
  function render(rows){
   const key=JSON.stringify(rows);
   if(key===signature)return;
   signature=key;
   const open=new Set([...root.querySelectorAll('.appointment-row[open]')].map(el=>el.dataset.id));
   const active=doc.activeElement,focusRow=active?.closest?.('.appointment-row')?.dataset.id;
   const restore=active?.tagName==='SUMMARY';
   list.replaceChildren();older.replaceChildren();
   let activeCount=0,pastCount=0;
   for(const row of rows){
    if(row.past_due)pastCount++;else activeCount++;
    const card=node('details',null,'appointment-row');card.dataset.id=row.id;card.open=open.has(row.id);
    const summary=node('summary'),title=node('strong',row.customer_name),sub=node('span',dateLabel(row.day)+' · '+timeLabel(row.time)+' ET · '+row.rep,'muted');
    summary.append(title,sub);
    const body=node('div',null,'appointment-row-body');
    const phone=node('p','Phone: '+presentPhone(row.phone));body.append(phone);
    if(row.can_manage){
     const controls=node('div',null,'appointment-actions');
     addButton(controls,'Edit date or time',trigger=>edit(row,trigger));
     addButton(controls,'Close out',trigger=>ask('close',row,trigger));
     addButton(controls,'Delete',trigger=>ask('delete',row,trigger));
     body.append(controls);
    }
    card.append(summary,body);
    (row.past_due?older:list).append(card);
    if(restore&&focusRow===row.id)summary.focus({preventScroll:true});
   }
   olderBox.hidden=pastCount===0;
   if(!activeCount)list.append(node('p','No upcoming appointments.','muted'));
  }
  function clear(){
   generation++;request++;signature='';editing=null;mutation=null;draftId=null;lastTrigger=null;
   resetCreate();checkList=false;save.disabled=false;confirm.disabled=false;
   if(dialog.open)dialog.close();if(warning.open)warning.close();
   form.reset();feedback.textContent='';warningFeedback.textContent='';
   list.replaceChildren();older.replaceChildren();olderBox.hidden=true;notice.textContent='';
  }
  async function load(){
   const owner=getOwner();
   if(!owner||!root.open||doc.hidden)return;
   const time=++request;
   const valid=()=>time===request&&root.open&&getOwner()===owner;
   try{
    const {data,error}=await rpc({p_action:'list'});
    if(!valid())return;
    if(error||!Array.isArray(data))throw error||Error('response');
    render(data);notice.textContent=checkList?checkNote:'';
   }catch(e){
    if(!valid())return;
    if(e?.code==='42501'){clear();notice.textContent='Appointments are unavailable. Sign in to an active store account.';}
    else {signature='';list.replaceChildren();older.replaceChildren();olderBox.hidden=true;notice.textContent='Could not refresh appointments. Use Refresh appointments to try again.'+(checkList?' '+checkNote:'');}
   }
  }
  async function submit(payload,button,message,modal){
   const owner=getOwner(),scope=generation;
   if(!owner||button.disabled)return;
   button.disabled=true;message.textContent='Saving…';
   const creating=payload.p_action==='create';
   if(creating)fields.forEach(field=>{field.readOnly=true;});
   const valid=()=>scope===generation&&getOwner()===owner;
   try{
    const {data,error}=await rpc(payload);
    if(!valid())return;
    if(error||!['saved','closed','deleted'].includes(data?.status))throw error||Error('response');
    if(creating){resetCreate();checkList=false;}
    modal.close();
    await load();
    if(valid()&&!notice.textContent)notice.textContent=data.status==='closed'?'Appointment closed out.':data.status==='deleted'?'Appointment deleted.':'Appointment saved.';
   }catch(e){
    if(valid()){
     if(creating&&e?.code!=='42501'&&(retryCreate||e?.code!=='22023')){
      retryCreate=payload;
      save.textContent='Retry save';cancelEditor.textContent='Close and check list';
      message.textContent=errorText(e,'Could not confirm the appointment was saved.')+
       ' Retry save here, or close and check the shared list before entering a new appointment.';
     }else{
      if(creating)resetCreate();
      message.textContent=errorText(e,'Could not confirm the change. Check your connection and try again.');
     }
     if(!creating&&e?.code==='40001')void load();
    }
   }finally{if(valid())button.disabled=false;}
  }
  form.addEventListener('submit',e=>{
   e.preventDefault();if(save.disabled)return;
   if(retryCreate){void submit(retryCreate,save,feedback,dialog);return;}
   const day=$('appointmentDate').value,time=$('appointmentTime').value;
   if(editing){
    void submit({p_action:'reschedule',p_id:editing.id,p_version:editing.version,p_day:day,p_time:time},save,feedback,dialog);
   }else{
    const name=$('appointmentName').value.trim(),phone=$('appointmentPhone').value.trim();
    const signature=JSON.stringify([name,phone,day,time]);
    if(draftId?.signature!==signature)draftId={signature,id:crypto.randomUUID()};
    void submit({p_action:'create',p_id:draftId.id,p_name:name,p_phone:phone,p_day:day,p_time:time},save,feedback,dialog);
   }
  });
  warningForm.addEventListener('submit',e=>{
   e.preventDefault();
   if(mutation)void submit({p_action:mutation.action,p_id:mutation.row.id,p_version:mutation.row.version},confirm,warningFeedback,warning);
  });
  $('appointmentEditorCancel').onclick=()=>{if(!save.disabled)dialog.close();};
  $('appointmentConfirmCancel').onclick=()=>{if(!confirm.disabled)warning.close();};
  dialog.addEventListener('cancel',e=>{if(save.disabled)e.preventDefault();});
  warning.addEventListener('cancel',e=>{if(confirm.disabled)e.preventDefault();});
  for(const modal of [dialog,warning])modal.addEventListener('close',()=>{
   if(modal===dialog){
    if(retryCreate&&getOwner()){checkList=true;notice.textContent=checkNote;void load();}
    resetCreate();form.reset();editing=null;draftId=null;
   }else mutation=null;
   if(lastTrigger?.isConnected)lastTrigger.focus({preventScroll:true});
   else if(root.open&&getOwner())$('appointmentNew').focus({preventScroll:true});
   lastTrigger=null;
  });
  $('appointmentNew').onclick=e=>edit(null,e.currentTarget);
  $('appointmentRefresh').onclick=()=>void load();
  root.addEventListener('toggle',()=>{if(root.open)void load();else clear();});
  doc.addEventListener('visibilitychange',()=>{if(!doc.hidden)void load();});
  const timer=setInterval(()=>{if(!dialog.open&&!warning.open)void load();},15000);
  window.addEventListener('pagehide',clear);
  window.addEventListener('pageshow',e=>{if(e.persisted)void load();});
  return {clear};
 }
 window.ElevateAppointments={mount:mountAppointments};
})();
