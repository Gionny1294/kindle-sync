'use strict';
(() => {
 const get=id=>document.getElementById(id);
 const t=key=>window.KindleI18n.t(key);
 const names={plant:'Pianta',bricks:'Costruzione in mattoncini',bookend:'Fermalibri',
  globe:'Mappamondo',hourglass:'Clessidra',lamp:'Lampada da lettura',
  'brick-reader':'Vasetto lettore','brick-daisies':'Vasetto lilla con margherite',
  'brick-blue':'Vasetto azzurro','brick-yellow':'Vasetto giallo',
  'candle-stone':'Candela su pietra chiara','candle-kronsangare':'Candela KRONSÅNGARE',
  'candle-ceramic':'Lumino in ceramica','candle-brass':'Portacandele doppio in ottone',photo:'Foto su stand'};
 const picker=get('shelf-object-dialog'), form=get('shelf-object-form'), file=get('shelf-photo-file');
 const detail=get('shelf-object-details'), remove=get('object-details-remove');
 const sizeForm=get('object-size-form'), size=get('object-size'), saveSize=get('object-size-save');
 const decorationControls=get('shelf-decoration-controls'), decorationRow=get('shelf-decoration-row');
 const decorationKind=get('shelf-decoration-kind'), saveDecoration=get('shelf-decoration-save');
 const template=get('shelf-object-template');
 let activeCase='', activeObject, busy=false, detailBusy=false, decorationRows=[];

 function label(object){return object.name||t(names[object.kind]);}
 function error(message=''){
  const box=form.querySelector('.error-text');
  box.textContent=message;
  box.hidden=!message;
 }
 function controls(){
  form.querySelectorAll('[data-object-kind]').forEach(button=>button.disabled=busy);
  form.querySelector('[type="submit"]').disabled=busy||!file.files.length;
  file.disabled=busy;
  decorationRow.disabled=busy||!decorationRows.length;
  decorationKind.disabled=decorationRow.disabled;
  saveDecoration.disabled=decorationRow.disabled||decorationRows[Number(decorationRow.value)]?.decoration===decorationKind.value;
 }
 function show(caseId){
  if(busy)return;
  activeCase=caseId;
  decorationRows=[];
  decorationControls.open=false;
  form.reset();
  controls();
  error();
  picker.showModal();
 }
 function previewDecoration(){
  get('shelf-decoration-controls').querySelector('.shelf-decoration').dataset.shelfDecoration=decorationKind.value;
  controls();
 }
 function chooseDecorationRow(){
  decorationKind.value=decorationRows[Number(decorationRow.value)]?.decoration||'';
  previewDecoration();
 }
 decorationControls.addEventListener('toggle',()=>{
  if(!decorationControls.open||!picker.open)return;
  decorationRows=window.KindleShelves.rowsForDecoration(activeCase).map(row=>({...row,decoration:row.decoration||''}));
  decorationRow.replaceChildren(...decorationRows.map((row,index)=>
   new Option(window.KindleI18n.t('Ripiano {number}',{number:index+1}),String(index))));
  chooseDecorationRow();
 });
 decorationRow.addEventListener('change',chooseDecorationRow);
 decorationKind.addEventListener('change',previewDecoration);
 saveDecoration.addEventListener('click',async()=>{
  if(saveDecoration.disabled)return;
  const epoch=window.KindleAccounts.epoch;
  const body={operation:'decorate-shelf',case_id:activeCase,index:Number(decorationRow.value),
   decoration:decorationKind.value,rows:decorationRows.map(row=>row.items)};
  busy=true;
  error();
  controls();
  try{
   await api('/api/reading-shelves',body);
   if(epoch!==window.KindleAccounts.epoch)return;
   picker.close();
   await reload(epoch);
  }catch(cause){
   if(cause.name!=='AbortError'&&epoch===window.KindleAccounts.epoch)error(cause.message);
  }finally{busy=false;controls();}
 });
 function make(object,caseId){
  const tile=template.content.firstElementChild.cloneNode(true);
  tile.dataset.objectKind=object.kind;
  tile.style.setProperty('--shelf-object-scale',(object.size||100)/100);
  const button=tile.querySelector('button');
  button.dataset.shelfItem='object:'+object.id;
  button.dataset.caseKey=caseId;
  button.title=label(object);
  button.querySelector('.sr-only').textContent=label(object);
  const image=tile.querySelector('img');
  if(object.kind==='photo')image.addEventListener('load',()=>{
   tile.style.setProperty('--photo-ratio',image.naturalWidth/image.naturalHeight);
   window.KindleShelves?.positionChanged(tile);
  },{once:true});
  image.src=object.url;
  return tile;
 }
 function showDetails(object){
  if(!object||detailBusy)return;
  activeObject=object;
  get('object-details-heading').textContent=label(object);
  const photo=get('object-details-image');
  photo.src=object.url;
  photo.dataset.kind=object.kind;
  photo.alt=label(object);
  size.value=object.size||100;
  sizeError();
  previewSize();
  detail.showModal();
 }
 function sizeError(message=''){
  const target=get('object-size-error');
  target.textContent=message;
  target.hidden=!message;
 }
 function previewSize(){
  const scale=Number(size.value)/100;
  get('object-size-value').textContent=new Intl.NumberFormat(window.KindleI18n.locale,{style:'percent'}).format(scale);
  get('object-size-preview').style.setProperty('--object-preview-scale',scale);
  saveSize.disabled=detailBusy||!activeObject||Number(size.value)===(activeObject.size||100);
  size.disabled=detailBusy;
  remove.disabled=detailBusy;
 }
 async function reload(epoch){
  if(refreshTask?.epoch===epoch)await refreshTask.promise;
  if(epoch===window.KindleAccounts.epoch)await refresh();
 }
 async function add(kind,chosenFile){
  if(busy)return;
  const epoch=window.KindleAccounts.epoch;
  const caseId=activeCase;
  busy=true;
  error();
  controls();
  try{
   const body={operation:'add',kind,case_id:caseId};
   if(chosenFile){
    if(chosenFile.size>22*1024*1024)throw new Error(t('Scegli una foto più piccola.'));
    const url=URL.createObjectURL(chosenFile);
    try{
     const image=new Image();
     image.src=url;
     await image.decode();
     const scale=Math.min(1,760/image.naturalWidth,760/image.naturalHeight);
     const canvas=document.createElement('canvas');
     canvas.width=Math.max(1,Math.round(image.naturalWidth*scale));
     canvas.height=Math.max(1,Math.round(image.naturalHeight*scale));
     const ctx=canvas.getContext('2d',{alpha:false});
     ctx.fillStyle='#fff';
     ctx.fillRect(0,0,canvas.width,canvas.height);
     ctx.drawImage(image,0,0,canvas.width,canvas.height);
     body.photo=canvas.toDataURL('image/webp',.88).split(',')[1];
     body.name=chosenFile.name.replace(/\.[^.]+$/,'').slice(0,100);
    }catch{throw new Error(t('Impossibile aprire la foto.'));}
    finally{URL.revokeObjectURL(url);}
   }
   if(epoch!==window.KindleAccounts.epoch||!picker.open)return;
   await api('/api/shelf-objects',body);
   if(epoch!==window.KindleAccounts.epoch)return;
   picker.close();
   await reload(epoch);
  }catch(cause){
   if(cause.name!=='AbortError'&&epoch===window.KindleAccounts.epoch)error(cause.message);
  }finally{busy=false;controls();}
 }
 file.addEventListener('change',controls);
 form.addEventListener('click',event=>{
  const button=event.target.closest('[data-object-kind]');
  if(button)add(button.dataset.objectKind);
 });
 form.addEventListener('submit',event=>{
  event.preventDefault();
  if(file.files[0])add('photo',file.files[0]);
 });
 size.addEventListener('input',previewSize);
 sizeForm.addEventListener('submit',async event=>{
  event.preventDefault();
  if(!activeObject||saveSize.disabled)return;
  const epoch=window.KindleAccounts.epoch;
  detailBusy=true;
  sizeError();
  previewSize();
  try{
   await api('/api/shelf-objects',{operation:'resize',id:activeObject.id,size:Number(size.value)});
   if(epoch!==window.KindleAccounts.epoch)return;
   detail.close();
   await reload(epoch);
  }catch(cause){
   if(cause.name!=='AbortError'&&epoch===window.KindleAccounts.epoch)sizeError(cause.message);
  }finally{detailBusy=false;previewSize();}
 });
 remove.addEventListener('click',async()=>{
  if(!activeObject||remove.disabled)return;
  const epoch=window.KindleAccounts.epoch;
  detailBusy=true;
  previewSize();
  try{
   await api('/api/shelf-objects',{operation:'delete',id:activeObject.id});
   if(epoch!==window.KindleAccounts.epoch)return;
   detail.close();
   await reload(epoch);
  }catch(cause){
   if(cause.name!=='AbortError')toast(cause.message);
  }finally{detailBusy=false;previewSize();}
 });
 window.addEventListener('kindle:account',()=>{
  for(const dialog of [picker,detail])if(dialog.open)dialog.close();
  activeObject=null;
 });
 window.KindleShelfObjects={show,make,showDetails};
})();
