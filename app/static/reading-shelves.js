'use strict';
(() => {
 const get=id=>document.getElementById(id);
 const translate=(key,values)=>window.KindleI18n.t(key,values);
 const pageSize=48;
 const booksPerShelf=5;
 const select=get('shelves-select'), search=get('shelves-search');
 const rack=get('reading-list'), caseTemplate=get('bookcase-template'), volumeTemplate=get('shelf-volume-template');
 const handleTemplate=get('shelf-handle-template');
 const detailDialog=get('shelf-title-dialog'), detailContent=get('shelf-title-content');
 const arrangeToggle=get('shelves-arrange'), arrangeHelp=get('shelves-arrange-help');
 const editDialog=get('shelves-edit-dialog'), editForm=get('shelves-edit-form');
 const bookDialog=get('shelves-book-dialog'), bookForm=get('shelves-book-form');
 const importDialog=get('shelves-import-dialog'), importForm=get('shelves-import-form');
 const csvInput=get('shelves-csv'), summary=get('shelves-import-summary');
 const confirmImport=get('shelves-import-confirm');
 let data, status='all', limit=pageSize, selection='', editId='', bookId='', bookFileId='', pendingCsv='';
 let lastOptions='', lastBookcases='', detailId='', lastDetails='';
 let arranging=false,reordering=false,dragging=null,rowDragging=null,dropTarget=null,scrollFrame=0,heldClick=null,openedShelfId='';
 const shelfResize=new ResizeObserver(entries=>entries.forEach(({target})=>renderHandles(target)));

 function error(form,message=''){
  const line=form.querySelector('.error-text');
  line.textContent=message;
  line.hidden=!message;
 }

 function applyStatus(next) {
  status=next;
  limit=pageSize;
  document.querySelectorAll('[data-shelf-status]').forEach(button=>{
   const active=button.dataset.shelfStatus===status;
   button.classList.toggle('active',active);
   button.setAttribute('aria-pressed',String(active));
  });
 }

 function render() {
  if(data)renderReadingList();
 }

 function str(value) {
  return value.toLocaleLowerCase(window.KindleI18n.locale).normalize('NFD').replace(/\p{M}/gu,'');
 }

 function updatePicker(shelves) {
  const signature=JSON.stringify([shelves.map(({id,name})=>[id,name]),window.KindleI18n.language]);
  if(signature===lastOptions)return;
  const all=new Option(translate('Tutte le librerie'),'');
  const options=shelves.map(shelf=>new Option(shelf.name,shelf.id));
  for(const option of options)option.dataset.untranslated='';
  select.replaceChildren(all,...options);
  lastOptions=signature;
 }

 function groupVolumes(model,shelves,books,chosen,filtering){
  const indexed=new Map(books.map(book=>['book:'+book.id,{book}]));
  const members=(caseKey,name)=>{
   const objects=filtering?[]:model.library_objects[caseKey]||[];
   const objectIndex=new Map(objects.map(item=>['object:'+item.id,{object:item}]));
   const matches=(model.library_layouts[caseKey]||[]).flatMap(key=>{
    const item=indexed.get(key)||objectIndex.get(key);
    if(item)return [item];
    if(filtering)return [];
    if(key.startsWith('shelf:'))return [{shelf:key}];
    if(key.startsWith('decor:'))return [{decoration:key}];
    return [];
   });
   let shown=0;
   const end=matches.findIndex(item=>!item.shelf&&!item.decoration&&++shown>limit);
   return {key:caseKey,name,count:matches.filter(item=>item.book).length,
    more:end>=0,items:end>=0?matches.slice(0,end):matches};
  };
  const named=(chosen?[chosen]:shelves).map(shelf=>members(shelf.id,shelf.name));
  if(chosen)return named;
  const unsorted=members('',translate('Senza libreria'));
  if(unsorted.items.length||!shelves.length)named.push(unsorted);
  return named.filter(group=>group.items.length||!filtering);
 }

 function makeVolume(book, caseKey) {
  const tile=volumeTemplate.content.firstElementChild.cloneNode(true);
  const button=tile.querySelector('button');
  button.dataset.shelfVolume=book.id;
  button.dataset.shelfItem='book:'+book.id;
  button.dataset.caseKey=caseKey;
  const author=book.author?' · '+book.author:'';
  const marking=book.is_read&&Number.isFinite(book.personal_rating)
   ?translate('Voto personale {value} su 5',{value:book.personal_rating.toLocaleString(window.KindleI18n.locale)})
   :translate(book.is_read?'Letto':'Da leggere');
  button.title=book.title+author+' · '+marking;
  button.querySelector('.sr-only').textContent=book.title+author+' · '+marking;
  const cover=tile.querySelector('.shelf-volume-cover');
  const color=[...book.title].reduce((hash,letter)=>Math.imul(hash,31)+letter.codePointAt(0),0);
  cover.dataset.binding=String((color>>>0)%6);
  cover.querySelector('.shelf-volume-title').textContent=book.title;
  const displayed=book.spine?.active?{src:book.spine.url}:book.cover;
  if(book.spine?.active){
   tile.dataset.facing='spine';
   tile.dataset.height=String(book.spine.height);
   tile.dataset.width=String(book.spine.width);
  }
  const mark=tile.querySelector('.shelf-volume-mark');
  mark.hidden=!book.is_read;
  mark.dataset.shelfUnread=book.id;
  mark.dataset.caseKey=caseKey;
  mark.title=translate('Segna come da leggere');
  mark.setAttribute('aria-label',mark.title+' · '+book.title);
  if(displayed.src){
   const image=cover.querySelector('img');
   if(displayed.fallback)image.dataset.coverFallback=displayed.fallback;
   image.src=displayed.src;
   image.hidden=false;
  }
  return tile;
 }

 function makeCase(group, filtering) {
  const node=caseTemplate.content.firstElementChild.cloneNode(true);
  node.dataset.bookcase=group.key;
  const heading=node.querySelector('h2');
  heading.id='bookcase-'+(group.key||'unassigned');
  heading.textContent=group.name;
  node.setAttribute('aria-labelledby',heading.id);
  node.querySelector('.bookcase-count').textContent=group.count===1
   ?translate('1 libro'):translate('{count} libri',{count:group.count});
  const add=node.querySelector('.bookcase-add');
  add.dataset.addToBookcase=group.key;
  add.setAttribute('aria-label',translate('Aggiungi libro')+' · '+group.name);
  add.title=translate('Aggiungi libro');
  const shelves=node.querySelector('ul');
  const objects=node.querySelector('.bookcase-object');
  objects.dataset.objectsFor=group.key;
  objects.setAttribute('aria-label',translate('Oggetti')+' · '+group.name);
  const addShelf=node.querySelector('.bookcase-add-shelf');
  addShelf.dataset.addShelf=group.key;
  addShelf.hidden=filtering;
  addShelf.setAttribute('aria-label',translate('Aggiungi ripiano')+' · '+group.name);

  function startLine(){
   if(!shelves.children.length)return;
   const breakLine=document.createElement('li');
   breakLine.className='bookcase-break';
   breakLine.setAttribute('aria-hidden','true');
   shelves.append(breakLine);
  }
  const segments=[{anchor:'',items:[]}];
  for(const item of group.items){
   if(item.shelf)segments.push({anchor:item.shelf,items:[]});
   else if(item.decoration)segments.at(-1).decoration=item.decoration;
   else segments.at(-1).items.push(item);
  }
  function markStart(tile,segment){
   if(segment.anchor)tile.dataset.shelfAnchor=segment.anchor;
   if(segment.decoration)tile.dataset.shelfDecor=segment.decoration;
  }
  for(const [index,segment] of segments.entries()){
   if(index)startLine();
   if(!segment.items.length){
    const row=document.createElement('li');
    row.className='bookcase-empty-row';
    row.dataset.dropShelf=segment.decoration||segment.anchor||segments[1]?.anchor||'';
    row.dataset.dropAfter=String(Boolean(segment.decoration||segment.anchor));
    const message=document.createElement('span');
    message.className='bookcase-empty';
    message.textContent=translate(filtering?'Nessun libro trovato':segments.length>1?'Ripiano vuoto':'Questa libreria è vuota.');
    row.append(message);
    markStart(row,segment);
    shelves.append(row);
    continue;
   }
   let books=0;
   for(const [position,item] of segment.items.entries()){
    if(item.book&&books===booksPerShelf){
     startLine();
     books=0;
    }
    const tile=item.book?makeVolume(item.book,group.key):window.KindleShelfObjects.make(item.object,group.key);
    if(!position)markStart(tile,segment);
    if(item.book)books++;
    shelves.append(tile);
   }
  }
  return node;
 }

 function renderDetails(model) {
  if(!detailId)return;
  const entry=model.library_books.find(book=>book.id===detailId);
  if(!entry){detailDialog.close();get('reading-list-heading').focus({preventScroll:true});return;}
  const file=model.files.find(file=>file.id===entry.file_id);
  const details=entry;
  const spine=model.library_spines[entry.id], inQueue=model.reading_list.some(book=>book.id===entry.id);
  const signature=JSON.stringify([details,file,spine,inQueue,model.mail_ready,window.KindleI18n.language]);
  if(signature!==lastDetails){
   const previous=detailContent.contains(document.activeElement)?document.activeElement:null;
   const key=previous?.dataset.readingListRead;
   get('shelf-title-heading').textContent=entry.title;
   detailContent.innerHTML=window.KindleI18n.html(savedBookDetails(entry,file,spine,inQueue));
   lastDetails=signature;
   if(key)detailContent.querySelector('[data-reading-list-read]')?.focus({preventScroll:true});
  }
  syncReadingMarks(detailContent);
 }

 function renderBookcases(model) {
  data=model;
  const shelves=model.reading_shelves||[];
  updatePicker(shelves);
  const chosen=shelves.find(item=>item.id===selection);
  selection=chosen?.id||'';
  select.value=selection;
  get('shelves-edit').hidden=!chosen;

  const words=str(search.value.trim()).split(/\s+/).filter(Boolean);
  const filtering=words.length>0||status!=='all';
  const files=new Map(model.files.map(file=>[file.id,file]));
  const activeIds=chosen?new Set(chosen.books):null;
  const volumes=model.library_books.filter(book=>{
   if(activeIds&&!activeIds.has(book.id))return false;
   if(status!=='all'&&book.is_read!==(status==='read'))return false;
   if(!words.length)return true;
   const haystack=str(book.title+' '+book.author);
   return words.every(word=>haystack.includes(word));
  }).map(book=>({id:book.id,title:book.title,author:book.author,is_read:book.is_read,
   personal_rating:book.personal_rating, cover:savedBookCover(book,files.get(book.file_id)),spine:model.library_spines[book.id]}));
  const groups=groupVolumes(model,shelves,volumes,chosen,filtering);
  get('shelves-more').hidden=!groups.some(group=>group.more);
  const signature=JSON.stringify([groups,filtering,window.KindleI18n.language]);
  if(signature!==lastBookcases){
   const previous=rack.contains(document.activeElement)?document.activeElement:null;
   const nodes=groups.map(group=>makeCase(group,filtering));
   if(!nodes.length){
    const empty=document.createElement('p');
    empty.className='empty';
    empty.textContent=translate('Nessun libro trovato');
    nodes.push(empty);
   }
   if(dragging)resetDrag();
   if(rowDragging)resetRowDrag();
   shelfResize.disconnect();
   rack.replaceChildren(...nodes);
   for(const list of rack.querySelectorAll('.bookcase-levels')){
    shelfResize.observe(list);
    renderHandles(list);
   }
   lastBookcases=signature;
   if(previous?.dataset.shelfItem){
    const {shelfItem:id,caseKey}=previous.dataset;
    const replacement=[...rack.querySelectorAll('[data-shelf-item]')].find(button=>
     button.dataset.shelfItem===id&&button.dataset.caseKey===caseKey);
    (replacement||document.querySelector('[data-shelf-status][aria-pressed="true"]'))?.focus({preventScroll:true});
   }else if(previous?.hasAttribute('data-add-to-bookcase')){
    [...rack.querySelectorAll('[data-add-to-bookcase]')].find(button=>
     button.dataset.addToBookcase===previous.dataset.addToBookcase)?.focus({preventScroll:true});
   }else if(previous?.hasAttribute('data-add-shelf')){
    [...rack.querySelectorAll('[data-add-shelf]')].find(button=>
     button.dataset.addShelf===previous.dataset.addShelf)?.focus({preventScroll:true});
   }
  }
  renderDetails(model);
 }

 function showDetails(id) {
  if(!data?.library_books.some(book=>book.id===id))return;
  detailId=id;
  lastDetails='';
  renderDetails(data);
  detailDialog.showModal();
 }

 function openVolume(id){
  const entry=data?.library_books.find(item=>item.id===id);
  const linked=entry?.file_id&&data.files.find(file=>file.id===entry.file_id&&file.available);
  if(linked){openedShelfId=id;location.hash='read='+linked.id;}
  else showDetails(id);
 }
 function hasFile(fileId){return Boolean(data?.library_files[fileId]);}
 function showFile(fileId){
  const entry=data?.library_books.find(item=>item.id===openedShelfId&&item.file_id===fileId);
  const identifier=entry?.id||data?.library_files[fileId];
  if(identifier)showDetails(identifier);
 }

 function showShelf(shelf) {
  editId=shelf?.id||'';
  const input=editForm.elements.name;
  input.value=shelf?.name||'';
  error(editForm);
  get('shelves-edit-title').textContent=translate(shelf?'Modifica libreria':'Nuova libreria');
  get('shelves-remove').hidden=!shelf;
  editDialog.showModal();
 }

 function showBook(id, caseKey=selection, file=null) {
  const book=id&&(data?.library_books.find(item=>item.id===id)||data?.reading_list.find(item=>item.id===id));
  if(id&&!book)return;
  bookId=id||'';
  bookFileId=file?.id||'';
  const existing=Boolean(book||file);
  bookForm.reset();
  error(bookForm);
  get('shelves-book-title').textContent=translate(existing?'Scegli librerie':'Aggiungi libro');
  get('shelves-book-fields').hidden=existing;
  bookForm.elements.title.required=!existing;
  for(const field of bookForm.querySelectorAll('#shelves-book-fields input,#shelves-book-fields select'))field.disabled=existing;
  const name=get('shelves-book-name');
  name.hidden=!existing;
  name.textContent=book?.title||file?.name||'';
  const options=get('shelves-book-options');
  options.replaceChildren();
  const hint=get('shelves-book-unassigned');
  hint.hidden=!file;
  for(const shelf of data?.reading_shelves||[]){
   const label=document.createElement('label');
   label.className='check-line';
   const input=document.createElement('input');
   input.type='checkbox';
   input.name='shelves';
   input.value=shelf.id;
   input.checked=book?shelf.books.includes(book.id):shelf.id===caseKey;
   const text=document.createElement('span');
   text.dataset.untranslated='';
   text.textContent=shelf.name;
   label.append(input,text);
   options.append(label);
  }
  if(!options.childElementCount&&!file)options.textContent=translate('Crea una libreria per assegnarle i libri.');
  bookDialog.showModal();
  if(existing)options.querySelector('input')?.focus();
  else bookForm.elements.title.focus();
 }

 async function submit(form,dialog,action) {
  const button=form.querySelector('[type="submit"]');
  if(button.disabled)return;
  button.disabled=true;
  error(form);
  const epoch=window.KindleAccounts.epoch;
  try{
   if(refreshTask?.epoch===epoch)await refreshTask.promise;
   if(epoch!==window.KindleAccounts.epoch)return;
   if(await action()===false)return;
   if(epoch!==window.KindleAccounts.epoch)return;
   dialog.close();
   await refresh();
  }catch(cause){
   if(epoch===window.KindleAccounts.epoch&&cause.name!=='AbortError')error(form,cause.message);
  }finally{button.disabled=false;}
 }

 async function editLibrary(target,path,body,done){
  if(target.disabled)return;
  const epoch=window.KindleAccounts.epoch;
  target.disabled=true;
  try{
   await api(path,body);
   if(refreshTask?.epoch===epoch)await refreshTask.promise;
   if(epoch!==window.KindleAccounts.epoch)return;
   await refresh();
   if(epoch===window.KindleAccounts.epoch)done?.();
  }catch(cause){
   if(cause.name!=='AbortError'&&epoch===window.KindleAccounts.epoch)toast(cause.message);
  }finally{target.disabled=false;}
 }

 function setArrange(active){
  arranging=active;
  arrangeToggle.setAttribute('aria-pressed',String(active));
  arrangeToggle.textContent=translate(active?'Fine spostamento':'Sposta libri e ripiani');
  arrangeHelp.hidden=!active;
  rack.classList.toggle('bookcases-arranging',active);
  if(!active){resetDrag();resetRowDrag();}
  if(active&&(status!=='all'||search.value.trim())){
   search.value='';
   applyStatus('all');
   render();
  }
  for(const list of rack.querySelectorAll('.bookcase-levels'))renderHandles(list);
 }

 function physicalRows(list){
  const top=list.parentElement.getBoundingClientRect().top;
  const rows=[];
  for(const tile of list.children){
   if(!tile.matches('.shelf-volume,.bookcase-empty-row'))continue;
   const rect=tile.getBoundingClientRect();
   const y=rect.top-top;
   if(rows.at(-1)?.y!==y)rows.push({y,height:rect.height,items:[]});
   const items=rows.at(-1).items;
   if(tile.dataset.shelfAnchor)items.push(tile.dataset.shelfAnchor);
   if(tile.dataset.shelfDecor){
    items.push(tile.dataset.shelfDecor);
    rows.at(-1).decoration=tile.dataset.shelfDecor.split(':')[1];
   }
   const key=tile.querySelector('[data-shelf-item]')?.dataset.shelfItem;
   if(key)items.push(key);
  }
  return rows;
 }

 function rowsForDecoration(caseKey){
  if(status!=='all'||search.value.trim()){
   search.value='';
   applyStatus('all');
   render();
  }
  const group=[...rack.querySelectorAll('.bookcase')].find(node=>node.dataset.bookcase===caseKey);
  return group?physicalRows(group.querySelector('.bookcase-levels')):[];
 }

 function renderDecorations(list,rows){
  const layer=list.parentElement.lastElementChild;
  const decorated=rows.filter(row=>row.decoration);
  const signature=JSON.stringify(decorated.map(row=>[row.y,row.decoration]));
  if(signature===layer.dataset.signature)return;
  layer.dataset.signature=signature;
  layer.replaceChildren(...decorated.map(row=>{
   const effect=document.createElement('div');
   effect.className='shelf-decoration';
   effect.dataset.shelfDecoration=row.decoration;
   effect.style.top=(row.y+1)+'px';
   return effect;
  }));
 }

 function renderHandles(list){
  const controls=list.nextElementSibling;
  const visible=list.offsetWidth?physicalRows(list):[];
  renderDecorations(list,visible);
  const rows=arranging&&status==='all'&&!search.value.trim()?visible:[];
  controls.hidden=rows.length<2;
  const signature=JSON.stringify([rows.map(row=>row.y),window.KindleI18n.language]);
  if(signature===controls.dataset.signature)return;
  controls.dataset.signature=signature;
  if(controls.hidden){controls.replaceChildren();return;}
  const focus=controls.contains(document.activeElement)?document.activeElement.dataset.rowIndex:null;
  const buttons=rows.map(({y},index)=>{
   const handle=handleTemplate.content.firstElementChild.cloneNode(true);
   handle.dataset.rowIndex=String(index);
   handle.style.top=(y+1)+'px';
   handle.setAttribute('aria-label',translate('Sposta ripiano {number}',{number:index+1}));
   handle.setAttribute('aria-describedby','shelves-arrange-help');
   return handle;
  });
  const indicator=document.createElement('div');
  indicator.className='bookcase-row-indicator';
  indicator.hidden=true;
  controls.replaceChildren(indicator,...buttons);
  if(focus!==null)buttons[Math.min(Number(focus),buttons.length-1)]?.focus({preventScroll:true});
 }

 async function moveRow(handle,target){
  const source=Number(handle.dataset.rowIndex);
  const frame=handle.closest('.bookcase-frame');
  const rows=physicalRows(frame.querySelector('.bookcase-levels'));
  const caseKey=frame.closest('.bookcase').dataset.bookcase;
  if(reordering||source===target||!rows[target]||!rows[source])return;
  reordering=true;
  await editLibrary(handle,'/api/reading-shelves',{
   operation:'move-shelf',case_id:caseKey,rows:rows.map(row=>row.items),from:source,to:target
  },()=>{
   const group=[...rack.querySelectorAll('.bookcase')].find(node=>node.dataset.bookcase===caseKey);
   group?.querySelector('[data-row-index="'+target+'"]')?.focus({preventScroll:true});
  });
  reordering=false;
 }

 function aimRowDrop(){
  const {handle,y}=rowDragging;
  const frame=handle.closest('.bookcase-frame');
  const frameTop=frame.getBoundingClientRect().top;
  const rows=physicalRows(frame.querySelector('.bookcase-levels'));
  let nearest=0;
  rows.forEach((row,index)=>{
   const middle=row.y+row.height/2;
   const best=rows[nearest].y+rows[nearest].height/2;
   if(Math.abs(y-frameTop-middle)<Math.abs(y-frameTop-best))nearest=index;
  });
  rowDragging.target=nearest;
  const controls=handle.parentElement;
  const source=Number(handle.dataset.rowIndex);
  const indicator=controls.querySelector('.bookcase-row-indicator');
  indicator.hidden=nearest===source;
  indicator.style.top=(rows[nearest].y+(nearest>source?rows[nearest].height:0))+'px';
  for(const button of controls.querySelectorAll('[data-row-index]')){
   button.toggleAttribute('data-row-target',button!==handle&&Number(button.dataset.rowIndex)===nearest);
  }
 }

 function resetRowDrag(){
  if(!rowDragging)return;
  if(scrollFrame)cancelAnimationFrame(scrollFrame);
  scrollFrame=0;
  const {handle}=rowDragging;
  delete handle.dataset.rowDragging;
  handle.parentElement?.querySelector('[data-row-target]')?.removeAttribute('data-row-target');
  const indicator=handle.parentElement?.querySelector('.bookcase-row-indicator');
  if(indicator)indicator.hidden=true;
  rowDragging=null;
 }

 function clearDrop(){
  if(dropTarget?.slot)delete dropTarget.slot.dataset.drop;
  if(dropTarget?.empty)delete dropTarget.empty.dataset.emptyDrop;
 }

 function resetDrag(){
  if(scrollFrame)cancelAnimationFrame(scrollFrame);
  scrollFrame=0;
  if(dragging?.timer)clearTimeout(dragging.timer);
  if(dragging?.slot)delete dragging.slot.dataset.dragging;
  clearDrop();
  dragging=dropTarget=null;
 }

 function aimDrop(){
  const live=dragging;
  if(!live?.active)return;
  const point=document.elementFromPoint(live.x,live.y);
  const section=point?.closest('.bookcase');
  const empty=point?.closest('[data-drop-shelf]');
  clearDrop();
  if(empty){
   empty.dataset.emptyDrop='true';
   dropTarget={section,empty,adjacent:empty.dataset.dropShelf,after:empty.dataset.dropAfter==='true'};
   return;
  }
  const nearest=section?[...section.querySelectorAll('.shelf-volume')].filter(item=>item!==live.slot)
   .reduce((best,item)=>{
    const rect=item.getBoundingClientRect();
    const distance=Math.hypot(live.x-rect.x-rect.width/2,live.y-rect.y-rect.height/2);
    return !best||distance<best.distance?{slot:item,rect,distance}:best;
   },null):null;
  if(nearest){
   const after=live.x>nearest.rect.x+nearest.rect.width/2;
   nearest.slot.dataset.drop=after?'after':'before';
   dropTarget={section,slot:nearest.slot,after};
  }else dropTarget=null;
 }

 function dragScroll(){
  const live=dragging?.active?dragging:rowDragging;
  if(!live){scrollFrame=0;return;}
  const y=live.y, edge=75;
  const offset=y<edge?-.18*(edge-y):y>innerHeight-edge?.18*(y-innerHeight+edge):0;
  if(offset){window.scrollBy(0,offset);if(rowDragging)aimRowDrop();else aimDrop();}
  scrollFrame=requestAnimationFrame(dragScroll);
 }

 async function moveItem(button,adjacent,after,target=button.dataset.caseKey){
  if(reordering||button===adjacent)return;
  reordering=true;
  await editLibrary(button,'/api/reading-shelves',{
   operation:'move-slot',case_id:button.dataset.caseKey,item:button.dataset.shelfItem,
   target_case:target,adjacent:(typeof adjacent==='string'?adjacent:adjacent?.dataset.shelfItem)||null,after
  },()=>{
   const fresh=[...rack.querySelectorAll('[data-shelf-item]')].find(item=>
    item.dataset.shelfItem===button.dataset.shelfItem&&item.dataset.caseKey===target);
   fresh?.focus({preventScroll:true});
  });
  reordering=false;
 }

 function armHold(button,pointer,x,y,capture=false){
  if(reordering||dragging||rowDragging||!button)return;
  const slot=button.closest('.shelf-volume');
  dragging={button,slot,section:slot.closest('.bookcase'),pointer,startX:x,startY:y,x,y,active:false};
  const activate=()=>{
   if(!dragging)return;
   dragging.active=true;
   dragging.slot.dataset.dragging='';
   if(capture)rack.setPointerCapture(pointer);
   scrollFrame=requestAnimationFrame(dragScroll);
  };
  if(arranging)activate();
  else dragging.timer=setTimeout(activate,390);
 }

 function moveHold(x,y){
  if(!dragging)return false;
  dragging.x=x;
  dragging.y=y;
  if(!dragging.active&&Math.hypot(x-dragging.startX,y-dragging.startY)>9)resetDrag();
  if(dragging?.active)aimDrop();
  return Boolean(dragging?.active);
 }

 function releaseHold(){
  if(!dragging)return false;
  const {button,active,startX,startY,x,y}=dragging;
  const target=dropTarget;
  resetDrag();
  if(!active)return false;
  heldClick=button;
  if(target&&Math.hypot(x-startX,y-startY)>6){
   moveItem(button,target.adjacent||target.slot?.querySelector('[data-shelf-item]'),target.after,target.section.dataset.bookcase);
  }
  return true;
 }

 arrangeToggle.addEventListener('click',()=>setArrange(!arranging));
 rack.addEventListener('pointerdown',event=>{
  const handle=event.target.closest('[data-row-index]');
  if(handle&&arranging&&!reordering&&!dragging&&!rowDragging&&event.isPrimary&&event.button===0){
   rowDragging={handle,pointer:event.pointerId,startY:event.clientY,y:event.clientY,target:Number(handle.dataset.rowIndex)};
   handle.setPointerCapture(event.pointerId);
   return;
  }
  if(event.pointerType==='touch'||!event.isPrimary||event.button!==0)return;
  heldClick=null;
  armHold(event.target.closest('[data-shelf-item]'),event.pointerId,event.clientX,event.clientY,true);
 });
 window.addEventListener('pointermove',event=>{
  if(rowDragging?.pointer===event.pointerId){
   rowDragging.y=event.clientY;
   if(Math.abs(rowDragging.y-rowDragging.startY)>6&&!rowDragging.handle.hasAttribute('data-row-dragging')){
    rowDragging.handle.dataset.rowDragging='';
    scrollFrame=requestAnimationFrame(dragScroll);
   }
   if(rowDragging.handle.hasAttribute('data-row-dragging'))aimRowDrop();
   return;
  }
  if(event.pointerType!=='touch'&&dragging?.pointer===event.pointerId&&moveHold(event.clientX,event.clientY))
   event.preventDefault();
 });
 window.addEventListener('pointerup',event=>{
  if(rowDragging?.pointer===event.pointerId){
   const {handle,target}=rowDragging;
   resetRowDrag();
   moveRow(handle,target);
   return;
  }
  if(event.pointerType!=='touch'&&dragging?.pointer===event.pointerId)releaseHold();
 });
 rack.addEventListener('touchstart',event=>{
  heldClick=null;
  if(event.touches.length!==1){resetDrag();return;}
  const touch=event.touches[0];
  armHold(event.target.closest('[data-shelf-item]'),'touch:'+touch.identifier,touch.clientX,touch.clientY);
 },{passive:true});
 rack.addEventListener('touchmove',event=>{
  const touch=[...event.changedTouches].find(item=>dragging?.pointer==='touch:'+item.identifier);
  if(touch&&moveHold(touch.clientX,touch.clientY)&&event.cancelable)event.preventDefault();
 },{passive:false});
 rack.addEventListener('touchend',event=>{
  if([...event.changedTouches].some(item=>dragging?.pointer==='touch:'+item.identifier)&&releaseHold()&&event.cancelable)
   event.preventDefault();
 },{passive:false});
 for(const name of ['pointercancel','lostpointercapture','touchcancel']){
  rack.addEventListener(name,event=>{
   if(rowDragging?.pointer===event.pointerId)resetRowDrag();
   if(event.type==='touchcancel'||event.pointerType!=='touch')resetDrag();
  });
 }
 rack.addEventListener('contextmenu',event=>{if(event.target.closest('[data-shelf-item]'))event.preventDefault();});
 rack.addEventListener('keydown',event=>{
  const handle=event.target.closest('[data-row-index]');
  if(handle&&['ArrowUp','ArrowDown'].includes(event.key)){
   event.preventDefault();
   moveRow(handle,Number(handle.dataset.rowIndex)+(event.key==='ArrowDown'?1:-1));
   return;
  }
  const current=event.target.closest('[data-shelf-item]');
  const key=event.key;
  if(!arranging&&current?.dataset.shelfVolume&&key.toLowerCase()==='i'){showDetails(current.dataset.shelfVolume);return;}
  if(!arranging||!current||!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(key))return;
  event.preventDefault();
  const peers=[...current.closest('.bookcase').querySelectorAll('[data-shelf-item]')];
  const after=key==='ArrowRight'||key==='ArrowDown';
  let adjacent;
  if(key==='ArrowLeft'||key==='ArrowRight'){
   adjacent=peers[peers.indexOf(current)+(after?1:-1)];
  }else{
   const here=current.closest('.shelf-volume').getBoundingClientRect();
   const empty=[...current.closest('.bookcase').querySelectorAll('[data-drop-shelf]')];
   const available=[...peers,...empty].map(button=>({button,rect:(button.closest('.shelf-volume')||button).getBoundingClientRect()}))
     .filter(({rect})=>after?rect.top-here.top>1:here.top-rect.top>1);
   available.sort((a,b)=>Math.abs(a.rect.top-here.top)-Math.abs(b.rect.top-here.top)||
                         Math.abs(a.rect.left-here.left)-Math.abs(b.rect.left-here.left));
   adjacent=available[0]?.button;
  }
  if(adjacent?.hasAttribute('data-drop-shelf')){
   moveItem(current,adjacent.dataset.dropShelf,adjacent.dataset.dropAfter==='true');
   return;
  }
  if(adjacent)moveItem(current,adjacent,after);
 });

 document.querySelectorAll('.shelves-close').forEach(button=>button.addEventListener('click',()=>button.closest('dialog').close()));
 document.querySelectorAll('[data-shelf-status]').forEach(button=>button.addEventListener('click',()=>{
  applyStatus(button.dataset.shelfStatus);
  render();
 }));
 select.addEventListener('change',()=>{selection=select.value; limit=pageSize; render();});
 search.addEventListener('input',()=>{limit=pageSize; render();});
 get('shelves-more').addEventListener('click',()=>{
  const known=new Set([...rack.querySelectorAll('[data-shelf-volume]')].map(button=>button.dataset.shelfVolume));
  limit+=pageSize;
  render();
  [...rack.querySelectorAll('[data-shelf-volume]')].find(button=>!known.has(button.dataset.shelfVolume))?.focus();
 });
 get('shelves-add').addEventListener('click',()=>showShelf());
 get('shelves-edit').addEventListener('click',()=>showShelf(data?.reading_shelves.find(shelf=>shelf.id===selection)));
 get('shelves-add-book').addEventListener('click',()=>showBook());
 rack.addEventListener('click',event=>{
  const volume=event.target.closest('[data-shelf-volume]');
  const add=event.target.closest('[data-add-to-bookcase]');
  const addShelf=event.target.closest('[data-add-shelf]');
  const objects=event.target.closest('[data-objects-for]');
  const item=event.target.closest('[data-shelf-item]');
  if(item&&item===heldClick&&event.detail){heldClick=null;return;}
  const mark=event.target.closest('[data-shelf-unread]');
  if(volume&&!arranging)openVolume(volume.dataset.shelfVolume);
  if(add)showBook('',add.dataset.addToBookcase);
  if(addShelf){
   const caseKey=addShelf.dataset.addShelf;
   limit=Math.max(limit,data.library_layouts[caseKey]?.length||0);
   editLibrary(addShelf,'/api/reading-shelves',{operation:'add-shelf',case_id:caseKey},()=>{
    const updated=[...rack.querySelectorAll('[data-add-shelf]')].find(button=>button.dataset.addShelf===caseKey);
    updated?.scrollIntoView({block:'nearest'});
    toast('Ripiano aggiunto.');
   });
  }
  if(objects)window.KindleShelfObjects.show(objects.dataset.objectsFor);
  if(item?.dataset.shelfItem.startsWith('object:')&&!arranging){
   const id=item.dataset.shelfItem.slice(7);
   window.KindleShelfObjects.showDetails(data.library_objects[item.dataset.caseKey]?.find(object=>object.id===id));
  }
  if(mark&&!arranging){
   const id=mark.dataset.shelfUnread;
   editLibrary(mark,'/api/reading-list/'+encodeURIComponent(id)+'/read',{is_read:false},()=>{
    const replacement=[...rack.querySelectorAll('[data-shelf-volume]')].find(button=>button.dataset.shelfVolume===id&&button.dataset.caseKey===mark.dataset.caseKey);
    (replacement||document.querySelector('[data-shelf-status][aria-pressed="true"]'))?.focus({preventScroll:true});
   });
  }
 });
 detailDialog.addEventListener('click',async event=>{
  if(event.target.closest('[data-place-book],[data-read],[data-saved-download],[data-go],[data-configure-mail]'))detailDialog.close();
  const style=event.target.closest('[data-spine-display]');
  const photo=event.target.closest('[data-spine-photo]');
  const add=event.target.closest('[data-library-queue]');
  const remove=event.target.closest('[data-library-remove]');
  const rate=event.target.closest('[data-edit-personal-rating]');
  if(rate){
   const entry=data.library_books.find(book=>book.id===rate.dataset.editPersonalRating);
   const answer=await askBookRating(entry);
   if(answer?.value!=null&&entry)editLibrary(rate,'/api/reading-list/'+encodeURIComponent(entry.id)+'/read',
    {is_read:true,personal_rating:answer.value});
  }
  if(style||photo){
   const id=style?.dataset.spineDisplay||photo.dataset.spinePhoto;
   const spine=data.library_spines[id];
   if(photo||!spine){detailDialog.close();window.KindleSpineCrop.show(id);}
   else editLibrary(style,'/api/reading-shelves/'+encodeURIComponent(id)+'/spine',{active:!spine.active});
  }
  if(add)editLibrary(add,'/api/reading-shelves',{operation:'queue-book',id:add.dataset.libraryQueue});
  if(remove&&await confirmAction('Rimuovere il libro dalla libreria?',
    'Il libro verrà tolto dai ripiani della libreria.','Rimuovi dalla libreria')){
   editLibrary(remove,'/api/reading-shelves',{operation:'remove-book',id:remove.dataset.libraryRemove});
  }
 });
 detailDialog.addEventListener('close',()=>{
  if(!detailDialog.open){detailId='';lastDetails='';}
 });
 window.addEventListener('kindle:page',event=>{
  if(event.detail.page==='bookcases')return;
  if(detailDialog.open)detailDialog.close();
  setArrange(false);
 });
 document.addEventListener('click',event=>{
  const control=event.target.closest('[data-place-book]');
  const fromFile=event.target.closest('[data-library-file]');
  if(control)showBook(control.dataset.placeBook);
  if(fromFile){
   const id=fromFile.dataset.libraryFile;
   const file=data?.files.find(item=>item.id===id&&item.available);
   if(file)showBook(data.library_files[id]||data.reading_list_files[id]||'', '', file);
  }
 });
 editForm.addEventListener('submit',event=>{
  event.preventDefault();
  const body={operation:editId?'rename':'create',id:editId,name:editForm.elements.name.value};
  submit(editForm,editDialog,async()=>{
   const result=await api('/api/reading-shelves',body);
   selection=result.id;
   limit=pageSize;
  });
 });
 get('shelves-remove').addEventListener('click',async()=>{
  if(!await confirmAction('Eliminare questa libreria?','I libri restano tra i tuoi titoli e nelle altre librerie.','Elimina libreria'))return;
  submit(editForm,editDialog,async()=>{
   await api('/api/reading-shelves',{operation:'delete',id:editId});
   selection='';
  });
 });
 bookForm.addEventListener('submit',event=>{
  event.preventDefault();
  const values=new FormData(bookForm);
  const body={operation:bookFileId?'file-book':bookId?'place-book':'add-book',id:bookFileId||bookId,shelves:values.getAll('shelves')};
  if(body.operation==='add-book')Object.assign(body,{title:values.get('title'),author:values.get('author'),is_read:values.get('status')==='read'});
  submit(bookForm,bookDialog,async()=>{
   if(body.is_read){
    const answer=await askBookRating({title:body.title});
    if(!answer)return false;
    body.personal_rating=answer.value;
   }
   await api('/api/reading-shelves',body);
   if(body.operation==='add-book'){search.value='';applyStatus('all');}
   if(body.operation==='file-book')toast('Salvato nella libreria.');
  });
 });
 get('shelves-import').addEventListener('click',()=>{
  importForm.reset();
  pendingCsv='';
  error(importForm);
  summary.hidden=true;
  confirmImport.disabled=true;
  importDialog.showModal();
 });

 function importText(result) {
  return translate('{added} nuovi · {updated} già presenti · {shelves} nuovi scaffali',result)+
   (result.skipped?' · '+(result.skipped===1?translate('1 riga senza titolo ignorata'):
    translate('{count} righe senza titolo ignorate',{count:result.skipped})):'');
 }

 csvInput.addEventListener('change',async()=>{
  const file=csvInput.files[0];
  const epoch=window.KindleAccounts.epoch;
  summary.hidden=true;
  pendingCsv='';
  confirmImport.disabled=true;
  error(importForm);
  if(!file)return;
  try{
   if(file.size>8*1024*1024)throw new Error(translate('Scegli un CSV Goodreads di massimo 8 MB.'));
   const csv=await file.text();
   const result=await api('/api/reading-shelves/goodreads',{csv,preview:true});
   if(epoch!==window.KindleAccounts.epoch||csvInput.files[0]!==file||!importDialog.open)return;
   pendingCsv=csv;
   summary.textContent=importText(result);
   summary.hidden=false;
   confirmImport.disabled=false;
  }catch(cause){
   if(cause.name!=='AbortError'&&csvInput.files[0]===file&&importDialog.open)error(importForm,cause.message);
  }
 });
 importForm.addEventListener('submit',event=>{
  event.preventDefault();
  const csv=pendingCsv;
  if(!csv)return;
  submit(importForm,importDialog,async()=>{
   const result=await api('/api/reading-shelves/goodreads',{csv});
   selection='';
   search.value='';
   applyStatus('all');
   toast(importText(result));
  });
 });
 window.addEventListener('kindle:account',()=>{
  shelfResize.disconnect();
  data=undefined;
  openedShelfId='';
  selection='';
  search.value='';
  pendingCsv='';
  applyStatus('all');
  lastBookcases='';
  setArrange(false);
  detailId='';
  lastDetails='';
  for(const dialog of [editDialog,bookDialog,importDialog,detailDialog])if(dialog.open)dialog.close();
 });
 window.KindleShelves={render:renderBookcases,hasFile,showFile,rowsForDecoration};
})();
