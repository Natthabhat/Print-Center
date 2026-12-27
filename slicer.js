/* Slice page: add models, map their colours to the printer's spools, slice with OrcaSlicer, preview and print. */
(()=>{
const LIMIT=200*1024*1024,ACCEPT='.stl,.obj,.step,.stp,.3mf';
const FEATURE_COLORS=['#ff7a33','#ffe14d','#1f3bff','#b03029','#9654cc','#f04040','#665cc7','#4d80ba','#ffffff','#00876e','#0a6b52','#00ff00','#008000','#b3e3ab','#ff8c69','#9aa0a6'];
const NEUTRAL='#9aa4b2',DRAFT='slicerDraft';
const $id=id=>document.getElementById(id);
let built=false,active=false,view=null,epoch=0,project=null,model=null,options=null,ui=null,busyJob=false,sliced='',meshSeq=0,previewSeq=0,preview=null,mode='model',laying=false,uploading=false;

const css=`
#slicerView{--gap:14px}
.slhead{display:flex;justify-content:space-between;align-items:center;gap:14px;margin:14px 0}.slhead h1{margin:2px 0 0;font-size:24px}
.sllayout{display:grid;grid-template-columns:minmax(0,1fr) 380px;gap:var(--gap);align-items:start}
.slmain{display:flex;flex-direction:column;gap:var(--gap);min-width:0}.slmain>.card:not(.slstage){display:block;padding:14px;flex:none}.slmain h2{font-size:15px;margin:0 0 10px}.slstage{padding:0;overflow:hidden;display:flex;flex-direction:column}
.slcanvas{position:relative;height:min(58vh,640px);min-height:340px;background:var(--c151515)}
.slcanvas canvas{position:absolute;inset:0;margin:0;width:100%;height:100%;touch-action:none;cursor:grab;display:block}.slcanvas canvas.laying{cursor:crosshair}
.slbar{display:flex;gap:8px;align-items:center;flex-wrap:wrap;padding:10px 12px;border-bottom:1px solid var(--edge)}.slbar .spacer{flex:1}
.slseg{display:inline-flex;border:1px solid var(--edge);border-radius:9px;overflow:hidden}.slseg button{border:0;border-radius:0;padding:7px 13px;font-size:13px}
.slseg button[aria-pressed=true]{background:var(--accent-fill);color:var(--on-accent)}
.sllayers{display:flex;align-items:center;gap:12px;padding:10px 14px;border-top:1px solid var(--edge);font-size:13px}.sllayers input{flex:1;min-width:0;accent-color:var(--accent);padding:0}.sllayers output{min-width:150px;text-align:right;color:var(--muted);font-variant-numeric:tabular-nums}
.sllegend{display:flex;flex-wrap:wrap;gap:4px 12px;padding:0 14px 10px;font-size:12px;color:var(--muted)}.sllegend span{display:inline-flex;align-items:center;gap:5px}
.sldot{width:12px;height:12px;border-radius:4px;border:1px solid var(--c555555);display:inline-block;flex:none}
.sldrop{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;text-align:center;padding:20px}.sldrop p{margin:0;color:var(--muted);font-size:13px;max-width:360px;line-height:1.5}
.slcanvas.over{outline:3px dashed var(--accent);outline-offset:-10px}
.slhint{position:absolute;left:12px;top:12px;right:12px;margin:0;font-size:12px;color:var(--muted);pointer-events:none}
.slside{display:flex;flex-direction:column;gap:var(--gap)}.slside .card{display:block;padding:14px;flex:none}.slside h2{font-size:15px;margin:0 0 10px}
#slicerView label.slfield{display:flex;flex-direction:column;gap:5px;font-size:12px;color:var(--muted);min-width:0}#slicerView select,#slicerView input:not([type=checkbox]):not([type=range]){padding:8px 9px;font-size:14px;width:100%;box-sizing:border-box;min-width:0}
.slgrid{display:grid;grid-template-columns:1fr 1fr;gap:10px}.slcheck{display:flex;align-items:center;gap:8px;font-size:13px;margin-top:10px}
.slobject{border:1px solid var(--edge);border-radius:11px;padding:10px;margin-bottom:8px}.slobject.off{opacity:.55}
.slobject header{display:flex;align-items:center;gap:8px;margin:0;padding:0;border:0;position:static;background:none;min-height:0}.slobject strong{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:14px;font-weight:550}
.slobject small{color:var(--muted);font-size:12px}.sltools{display:flex;gap:6px;margin-top:8px;align-items:end;flex-wrap:wrap}.sltools button{padding:7px 9px;font-size:12px}.sltools label{width:66px}.slobject .slremove{padding:3px 9px;font-size:14px;background:none;border-color:transparent;color:var(--muted)}
.slcolor{padding:9px 0;border-top:1px solid var(--edge)}.slcolor:first-of-type{border-top:0;padding-top:0}.slcolor>div:first-child{display:flex;align-items:center;gap:8px;font-size:13px;margin-bottom:7px;min-width:0}.slcolor>div:first-child span:last-child{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.slslots{display:flex;flex-wrap:wrap;gap:6px}.slslot{display:flex;align-items:center;gap:7px;padding:6px 9px;font-size:12px;border-radius:9px;line-height:1.2;text-align:left}.slslot small{color:var(--muted)}.slslot[aria-pressed=true]{outline:2px solid var(--accent);outline-offset:-1px;background:var(--accent-tint)}.slslot .sldot{width:18px;height:18px;border-radius:6px}
.slgo{width:100%;font-size:16px;padding:13px}.slprogress{margin-top:10px;font-size:13px;color:var(--muted)}.slprogress progress{width:100%;height:8px;accent-color:var(--accent);display:block;margin-bottom:6px}
.slerror{color:var(--bad);font-size:13px;line-height:1.45;margin:10px 0 0;overflow-wrap:anywhere}.slwarn{color:var(--yellow);font-size:12px;line-height:1.45;margin:8px 0 0;overflow-wrap:anywhere}
.slstats{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-bottom:10px}.slstats div{background:var(--c141414);border-radius:10px;padding:9px;font-size:12px;color:var(--muted)}.slstats b{display:block;color:var(--ink);font-size:16px;font-weight:600;margin-top:2px}
.slused{display:flex;justify-content:space-between;gap:8px;font-size:13px;padding:4px 0}.slused span:first-child{display:flex;gap:7px;align-items:center;min-width:0}
.slactions{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:12px}.slactions .primary{grid-column:1/-1}
#slicerPrint{width:min(440px,calc(100vw - 32px))}#slicerPrint .slused{border-top:1px solid var(--edge);padding:8px 0}
@media(max-width:980px){.sllayout{display:flex;flex-direction:column;align-items:stretch}.slmain{display:contents}.slside{order:1}.slmain>.card:not(.slstage){order:2}.slcanvas{height:52vh;min-height:280px}.slhead h1{font-size:21px}}
`;
const markup=`
<div class="slhead"><div><p class="eyebrow">ORCASLICER</p><h1>Slice a model</h1></div><button id="slNew" type="button" hidden>New project</button></div>
<div class="sllayout">
 <div class="slmain"><section class="card slstage" aria-label="Model preview">
  <div class="slbar"><div class="slseg" role="group" aria-label="View"><button type="button" id="slModel" aria-pressed="true">Model</button><button type="button" id="slLayers" aria-pressed="false" disabled>Layers</button></div>
   <div class="slseg" id="slColorBy" role="group" aria-label="Colour layers by" hidden><button type="button" data-by="tool" aria-pressed="true">Filament</button><button type="button" data-by="feature" aria-pressed="false">Line type</button></div>
   <span class="spacer"></span><button type="button" id="slReset">Reset view</button></div>
  <div class="slcanvas" id="slStage"><canvas id="slCanvas" aria-label="3D view. Drag to rotate, scroll or pinch to zoom."></canvas><p class="slhint" id="slHint"></p>
   <div class="sldrop" id="slDrop"><button type="button" class="primary" id="slChoose">＋ Add model</button><p>Drop a file here, or pick a model from your <a href="#library">Model library</a>. STL, OBJ, STEP and 3MF, up to 200 MB. Colours painted in OrcaSlicer, Bambu Studio or PrusaSlicer are kept.</p></div></div>
  <div class="sllayers" id="slLayerBar" hidden><input type="range" id="slLayer" min="1" max="1" value="1" aria-label="Show layers up to"><output id="slLayerText" for="slLayer"></output></div>
  <div class="sllegend" id="slLegend" hidden></div>
 </section>
  <section class="card" id="slGoCard" hidden><button type="button" class="primary slgo" id="slGo">Slice</button><div class="slprogress" id="slProgress" hidden role="status"><progress id="slBarValue" max="100" value="0"></progress><span id="slMessage"></span></div><p class="slerror" id="slError" role="alert" hidden></p></section>
  <section class="card" id="slResult" hidden aria-live="polite"><h2>Ready to print</h2><div class="slstats"><div>Print time<b id="slTime"></b></div><div>Filament<b id="slGrams"></b></div><div>Layers<b id="slCount"></b></div></div><div id="slUsed"></div><div id="slWarnings"></div>
   <label class="slfield" style="margin-top:10px"><span>File name</span><input id="slName" maxlength="120"></label>
   <div class="slactions"><button type="button" class="primary" id="slPrint">Print…</button><button type="button" id="slSend">Send to printer</button><button type="button" id="slDownload">Download</button><button type="button" id="slSave" style="grid-column:1/-1">Save to Model library</button></div></section>
 </div>
 <div class="slside">
  <section class="card"><h2>Printer</h2><label class="slfield"><span>Slice for</span><select id="slPrinter"></select></label><p class="slwarn" id="slPrinterNote" hidden></p></section>
  <section class="card" id="slModelsCard" hidden><h2>Models</h2><div id="slObjects"></div><button type="button" id="slAdd">＋ Add another model</button></section>
  <section class="card" id="slColorsCard" hidden><h2>Colours → filament</h2><div id="slColors"></div><div id="slProfiles"></div></section>
  <section class="card" id="slSettingsCard" hidden><h2>Print settings</h2>
   <label class="slfield"><span>Quality (0.4 mm nozzle)</span><select id="slProcess"></select></label>
   <div class="slgrid" style="margin-top:10px"><label class="slfield"><span>Infill %</span><input id="slInfill" type="number" min="0" max="100" step="1" inputmode="numeric"></label>
    <label class="slfield"><span>Infill pattern</span><select id="slPattern"></select></label>
    <label class="slfield"><span>Walls</span><input id="slWalls" type="number" min="1" max="20" step="1" inputmode="numeric"></label>
    <label class="slfield"><span>Supports</span><select id="slSupport"><option value="off">Off</option><option value="tree">Tree</option><option value="normal">Normal</option></select></label>
    <label class="slfield"><span>Brim</span><select id="slBrim"><option value="auto">Automatic</option><option value="outer">Always</option><option value="off">Off</option></select></label>
    <label class="slfield" id="slPlateField"><span>Build plate</span><select id="slPlate"></select></label></div>
   <label class="slcheck" id="slPlateOnlyField"><input type="checkbox" id="slPlateOnly">Supports from the build plate only</label></section>
 </div>
</div>
<input id="slFile" type="file" accept="${ACCEPT}" multiple hidden>
<dialog id="slicerPrint" aria-labelledby="slPrintTitle"><h2 id="slPrintTitle">Start print</h2><p id="slPrintInfo" class="notice"></p><div id="slPrintSlots"></div><label class="slcheck"><input type="checkbox" id="slPrintClear">The build plate is clean and empty</label><p class="slerror" id="slPrintError" hidden></p><div class="actions"><button type="button" id="slPrintCancel">Cancel</button><button type="button" class="primary" id="slPrintStart" disabled>Start print</button></div></dialog>`;

// ---- small helpers ----
const api=(path,data)=>libraryRequest(path,data);
const el=(tag,props={},...children)=>{const node=Object.assign(document.createElement(tag),props);node.append(...children);return node};
const dot=color=>{const d=el('span',{className:'sldot'});d.style.background=color||NEUTRAL;return d};
const rgb=hex=>{const m=/^#([0-9a-f]{6})/i.exec(hex||'')||/^#(.{6})/.exec(NEUTRAL);return [0,2,4].map(i=>parseInt(m[1].slice(i,i+2),16)/255)};
const distance=(a,b)=>{const x=rgb(a),y=rgb(b);return 2*(x[0]-y[0])**2+4*(x[1]-y[1])**2+3*(x[2]-y[2])**2};
const identity=()=>[[1,0,0],[0,1,0],[0,0,1]];
const multiply=(a,b)=>a.map(r=>[0,1,2].map(c=>r[0]*b[0][c]+r[1]*b[1][c]+r[2]*b[2][c]));
const duration=s=>{const h=Math.floor(s/3600),m=Math.round(s%3600/60);return h?h+'h '+m+'m':Math.max(1,m)+' min'};
const showError=message=>{$id('slError').hidden=!message;$id('slError').textContent=message||''};
const printer=()=>printerList.find(p=>p.id===ui.printer);
const slicable=()=>printerList.filter(p=>['qidi-q2','snapmaker-u1','bambu-x2d'].includes(p.profile));

// ---- state ----
function freshUi(){return{project:null,printer:'',objects:{},colors:{},filaments:{},process:'',settings:null,plate:'',sliced:''}}
function save(){try{localStorage.setItem(DRAFT,JSON.stringify({...ui,sliced}))}catch{}}
function request_(){
 const objects=model.objects.filter(o=>state(o).on).map(o=>({id:o.id,matrix:matrixOf(o),copies:state(o).copies}));
 const colors={},filaments={};for(const c of usedColors()){colors[c.id]=ui.colors[c.id];if(ui.colors[c.id]!=null)filaments[ui.colors[c.id]]=ui.filaments[ui.colors[c.id]]}
 return{project,printer:ui.printer,process:ui.process,plate:ui.plate,settings:ui.settings,objects,colors,filaments};
}
const signature=()=>model&&options?JSON.stringify([request_(),model.seq]):'';
const keyOf=o=>(projectState?.sources[o.source]?.file||o.source)+':'+model.objects.filter(x=>x.source===o.source).indexOf(o);
function state(o){const key=keyOf(o);if(!ui.objects[key]){const first=model.objects.find(x=>x.source===o.source).plate;ui.objects[key]={on:o.printable&&o.plate===first,copies:1,scale:100,turn:identity()}}return ui.objects[key]}
const matrixOf=o=>{const s=state(o);return s.turn.map(r=>r.map(v=>+(v*s.scale/100).toFixed(9)))};
function usedColors(){const ids=new Set();for(const o of model.objects)if(state(o).on)for(const p of o.parts)if(p.subtype==='normal_part'){for(const g of p.groups)ids.add(g[0])}return model.colors.filter(c=>ids.has(c.id))}
const slotOf=id=>options?.slots.find(s=>s.id===id);
function colorOf(id){const slot=slotOf(ui.colors[id]);return slot?.color||model.colors.find(c=>c.id===id)?.hex||NEUTRAL}
let projectState=null;

function autoMap(){
 const loaded=options.slots.filter(s=>s.loaded&&!s.external),pool=loaded.length?loaded:options.slots.filter(s=>s.loaded);if(!pool.length)return;
 model.colors.forEach((c,i)=>{const now=slotOf(ui.colors[c.id]);if(now?.loaded)return;
  if(c.hex)ui.colors[c.id]=[...pool].sort((a,b)=>distance(c.hex,a.color)-distance(c.hex,b.color))[0].id;
  else ui.colors[c.id]=(/^Filament \d+$/.test(c.name)?pool[i%pool.length]:pool[0]).id});
 for(const s of options.slots)if(!options.filaments.some(f=>f.id===ui.filaments[s.id]&&(!s.material||f.type.toUpperCase()===s.material.toUpperCase())))ui.filaments[s.id]=s.preset;
}
function applyProcess(id){const p=options.processes.find(x=>x.id===id)||options.processes.find(x=>x.id===options.default_process);ui.process=p.id;ui.settings={infill:p.infill,pattern:p.pattern,walls:p.walls,support:p.support,brim:'auto',plate_only:false}}

// ---- page ----
function build(){
 if(built)return;built=true;document.head.append(el('style',{textContent:css}));$id('slicerView').innerHTML=markup;
 view=createViewer($id('slCanvas'));
 const choose=()=>{if(!uploading)$id('slFile').click()};
 $id('slChoose').onclick=choose;$id('slAdd').onclick=choose;$id('slFile').onchange=()=>{const files=[...$id('slFile').files];$id('slFile').value='';addFiles(files)};
 const stage=$id('slStage');stage.addEventListener('dragover',e=>{e.preventDefault();stage.classList.add('over')});stage.addEventListener('dragleave',()=>stage.classList.remove('over'));stage.addEventListener('drop',e=>{e.preventDefault();stage.classList.remove('over');addFiles([...e.dataTransfer.files])});
 $id('slNew').onclick=()=>{++epoch;const keep=ui.printer;ui={...freshUi(),printer:keep};project=null;projectState=null;model=null;sliced='';meshSeq=previewSeq=0;preview=null;view.clear();save();if(location.hash==='#slice')render();else location.hash='slice'};
 $id('slPrinter').onchange=()=>{ui.printer=$id('slPrinter').value;ui.colors={};ui.filaments={};ui.process='';options=null;save();loadOptions()};
 $id('slModel').onclick=()=>setMode('model');$id('slLayers').onclick=()=>setMode('layers');$id('slReset').onclick=()=>view.reset();
 for(const b of $id('slColorBy').querySelectorAll('button'))b.onclick=()=>{for(const x of $id('slColorBy').querySelectorAll('button'))x.setAttribute('aria-pressed',String(x===b));view.colorBy=b.dataset.by;legend();view.draw()};
 $id('slLayer').oninput=()=>showLayer(+$id('slLayer').value);
 $id('slProcess').onchange=()=>{applyProcess($id('slProcess').value);changed()};
 const number=(id,key,low,high)=>{$id(id).onchange=()=>{const v=Math.round(Number($id(id).value));ui.settings[key]=Number.isFinite(v)&&$id(id).value!==''?Math.min(high,Math.max(low,v)):ui.settings[key];changed()}};
 number('slInfill','infill',0,100);number('slWalls','walls',1,20);
 for(const [id,key] of [['slPattern','pattern'],['slSupport','support'],['slBrim','brim']])$id(id).onchange=()=>{ui.settings[key]=$id(id).value;changed()};
 $id('slPlateOnly').onchange=()=>{ui.settings.plate_only=$id('slPlateOnly').checked;changed()};$id('slPlate').onchange=()=>{ui.plate=$id('slPlate').value;changed()};
 $id('slGo').onclick=startSlice;
 $id('slName').onchange=async()=>{try{projectState=await api('/api/slicer',{action:'rename',project,name:$id('slName').value})}catch(e){toast(e.message);$id('slName').value=projectState.name}};
 $id('slDownload').onclick=()=>{const a=el('a',{href:'/api/slicer/download?id='+project,download:''});document.body.append(a);a.click();a.remove()};
 $id('slSend').onclick=async()=>{const b=$id('slSend');b.disabled=true;try{const name=await send();toast('Sent '+name+' to '+printer().name)}catch(e){toast(e.message)}finally{b.disabled=false;b.textContent='Send to printer'}};
 $id('slSave').onclick=async()=>{const b=$id('slSave');b.disabled=true;try{await api('/api/slicer',{action:'library',project});toast('Saved to the Model library')}catch(e){toast(e.message)}finally{b.disabled=false}};
 $id('slPrint').onclick=openPrint;$id('slPrintCancel').onclick=()=>$id('slicerPrint').close();$id('slPrintClear').onchange=printReady;$id('slPrintStart').onclick=startPrint;
 new ResizeObserver(()=>view.draw()).observe(stage);
}

window.hideSlicer=()=>{if(!active)return;active=false;++epoch;++optionsRun;$id('slicerView').hidden=true;if($id('slicerPrint')?.open)$id('slicerPrint').close()};
window.showSlicer=async()=>{
 closeSidebar();homeActive=false;settingsActive=false;++homeEpoch;++pollGeneration;clearTimeout(homeTimer);releaseHomeCameras();if(statusStream)statusStream.close();statusStream=null;streamConnected=false;$id('video').removeAttribute('src');
 for(const id of ['homeView','detailView','settingsView','libraryView','error'])$id(id).hidden=true;$id('slicerView').hidden=false;text('connection','Slicer');
 for(const link of document.querySelectorAll('#sidebarNav a')){if(link.id==='sidebarSlicer')link.setAttribute('aria-current','page');else link.removeAttribute('aria-current')}
 const first=!active;active=true;build();if(first)window.scrollTo({top:0});
 if(!ui){ui=freshUi();try{const draft=JSON.parse(localStorage.getItem(DRAFT));if(draft?.objects){ui={...ui,...draft};sliced=draft.sliced||''}}catch{}}
 const id=/^#slice=([0-9a-f]{32})$/.exec(location.hash)?.[1]||null;
 if(id&&id!==ui.project){ui={...freshUi(),printer:ui.printer,project:id};sliced=''}
 if(!id&&ui.project){window.history.replaceState(null,'','#slice='+ui.project)}
 if(project!==ui.project){project=ui.project;model=null;projectState=null;meshSeq=previewSeq=0;preview=null;view.clear()}
 if(!printerList.some(p=>p.id===ui.printer&&slicable().includes(p)))ui.printer=(slicable().find(p=>p.id===selectedPrinter)||slicable()[0])?.id||'';
 render();loadOptions();if(project)follow();
};

let optionsRun=0;
async function loadOptions(){
 const run=++optionsRun,wanted=ui.printer;if(!wanted)return;
 try{const value=await api('/api/slicer/options?printer='+encodeURIComponent(wanted));if(run!==optionsRun||!active)return;options=value;if(optionsFailed){optionsFailed=false;showError('')}
  if(!options.processes.some(p=>p.id===ui.process)||!ui.settings)applyProcess(options.default_process);
  if(!options.plates.some(p=>p.id===ui.plate))ui.plate=options.plates[0].id;
  for(const [color,slot] of Object.entries(ui.colors))if(!slotOf(slot)?.loaded)delete ui.colors[color];
  if(model)autoMap();save();render();
 }catch(e){if(run!==optionsRun||!active)return;optionsFailed=true;showError('Could not read the printer’s filaments: '+e.message+' Retrying…');render();setTimeout(()=>{if(run===optionsRun&&active)loadOptions()},4000)}
}
let optionsFailed=false;

// Follow the current job until it ends, then load whatever it produced.
async function follow(){
 const run=++epoch,id=project;let wait=250;
 for(;;){
  let value;try{value=await api('/api/slicer/project?id='+id);showError('')}catch(e){if(run!==epoch)return;if(/expired/i.test(e.message)){project=ui.project=null;model=null;sliced='';view.clear();window.history.replaceState(null,'','#slice');save();render();toast(e.message);return}showError(e.message);await new Promise(r=>setTimeout(r,3000));if(run!==epoch)return;continue}
  if(run!==epoch)return;projectState=value;const job=value.job;busyJob=['queued','running'].includes(job.state);progress(job);
  if(!busyJob){
   if(job.state==='error'){showError(job.error);if(job.kind==='inspect'&&value.sources.length>1){const bad=value.sources.at(-1);toast('Removed '+bad.name+': '+job.error);await api('/api/slicer',{action:'remove',project:id,file:bad.file});if(run!==epoch)return;continue}}
   if(!(job.kind==='inspect'&&job.state!=='done'))await loadModel(run);if(run!==epoch)return;
   if(job.kind==='slice'&&job.state==='done')await loadPreview(run);if(run===epoch)render();return;
  }
  render();await new Promise(r=>setTimeout(r,wait));wait=Math.min(1200,wait*1.2);if(run!==epoch)return;
 }
}
function progress(job){$id('slProgress').hidden=!busyJob;if(busyJob){$id('slBarValue').value=job.progress||0;$id('slMessage').textContent=(job.message||(job.kind==='inspect'?'Reading the model…':'Slicing…'))}}
const binary=async path=>{const r=await fetch(path);if(!r.ok)throw Error((await r.json().catch(()=>({}))).error||'Could not load the 3D view');return r.arrayBuffer()};
async function loadModel(run){
 if(model&&model.seq===meshSeq&&projectState.job.kind==='slice')return;
 try{const value=await api('/api/slicer/model?id='+project);if(run!==epoch)return;if(value.seq!==meshSeq){const data=await binary('/api/slicer/mesh?id='+project);if(run!==epoch)return;const before=model;model=value;meshSeq=value.seq;
   if(before)for(const c of before.colors){const now=model.colors.find(x=>x.id===c.id);if(!now||now.name!==c.name||now.hex!==c.hex)delete ui.colors[c.id]}
   view.load(model,data)}
  if(options)autoMap();save();
 }catch(e){if(run===epoch)showError(e.message)}
}
async function loadPreview(run){
 const seq=projectState.job.seq;if(previewSeq===seq||!projectState.job.result.preview)return;
 try{const data=await binary('/api/slicer/preview?id='+project);if(run!==epoch)return;previewSeq=seq;const size=new DataView(data).getUint32(0,true);preview=JSON.parse(new TextDecoder().decode(new Uint8Array(data,4,size)));
  view.loadPaths(new Uint16Array(data,4+size),preview,toolColors());$id('slLayer').max=preview.layers.length;$id('slLayer').value=preview.layers.length;showLayer(preview.layers.length);if(!sliced){sliced=signature();save()}if(fresh())setMode('layers');
 }catch(e){if(run===epoch)toast(e.message)}
}
const toolColors=()=>{const list=Array(32).fill(NEUTRAL);for(const s of projectState?.plan?.slots||[])list[s.tool]=s.color||NEUTRAL;return list};
const done=()=>projectState?.job.kind==='slice'&&projectState.job.state==='done';
const fresh=()=>done()&&!!model&&!!options&&sliced===signature();

function setMode(value){mode=value==='layers'&&preview&&fresh()?'layers':'model';laying=false;view.mode=mode;$id('slModel').setAttribute('aria-pressed',String(mode==='model'));$id('slLayers').setAttribute('aria-pressed',String(mode==='layers'));$id('slLayerBar').hidden=$id('slColorBy').hidden=mode!=='layers';legend();hint();view.draw()}
function legend(){const box=$id('slLegend');box.hidden=mode!=='layers'||view.colorBy!=='feature';box.replaceChildren();if(!box.hidden)preview.features.forEach((name,i)=>{if(view.features.has(i))box.append(el('span',{},dot(FEATURE_COLORS[i]),name))})}
function showLayer(n){const row=preview.layers[n-1];view.limit=n<preview.layers.length?preview.layers[n][1]:preview.count;$id('slLayerText').textContent='Layer '+n+' / '+preview.layers.length+' · '+row[0].toFixed(2)+' mm';view.draw()}
function hint(){const canvas=$id('slCanvas');canvas.classList.toggle('laying',laying);$id('slHint').textContent=!model?'':laying?'Click the face that should sit on the plate.':mode==='layers'?(preview?.reduced?'Large print: inner lines are hidden in this preview.':''):'The slicer arranges the models on the plate when you slice.'}
function changed(){save();render();if(mode==='layers'&&!fresh())setMode('model');else view.draw()}

function render(){
 if(!active)return;const hasModel=!!model,select=$id('slPrinter');
 select.replaceChildren(...slicable().map(p=>el('option',{value:p.id,textContent:p.name,selected:p.id===ui.printer})));
 $id('slDrop').hidden=hasModel||!!project||uploading;$id('slNew').hidden=!project;$id('slModelsCard').hidden=!hasModel;$id('slGoCard').hidden=!hasModel&&!busyJob&&!uploading&&!project&&!optionsFailed;
 for(const id of ['slColorsCard','slSettingsCard'])$id(id).hidden=!hasModel||!options;
 const note=$id('slPrinterNote');note.hidden=!!options&&!options.offline&&options.ready;note.textContent=!options?'Reading the printer’s filaments…':!options.ready?'The slicing service is not running on the server.':'This printer is offline, so its spools are unknown. You can still slice and download; pick each material below.';
 $id('slGo').hidden=!hasModel&&!busyJob;$id('slGo').textContent=busyJob?'Cancel':done()&&!fresh()?'Slice again':'Slice';
 if(hasModel&&options){view.colorOf=colorOf;renderObjects();renderColors();renderSettings();view.setObjects(model.objects.filter(o=>state(o).on).map(o=>({id:o.id,matrix:matrixOf(o),copies:state(o).copies})),options.bed);
  const missing=!usedColors().length||usedColors().some(c=>!slotOf(ui.colors[c.id])?.loaded);$id('slGo').disabled=!busyJob&&(missing||!options.ready||uploading||fresh())}
 else $id('slGo').disabled=!busyJob;
 renderResult();$id('slLayers').disabled=!(preview&&fresh());hint();
}
function renderObjects(){
 const box=$id('slObjects');if(box.contains(document.activeElement)&&document.activeElement.type==='number')document.activeElement.blur();
 box.replaceChildren(...model.objects.map(o=>{const s=state(o),size=view.size(o.id,matrixOf(o)),row=el('div',{className:'slobject'+(s.on?'':' off')}),check=el('input',{type:'checkbox',checked:s.on,title:'Include in this print'});check.setAttribute('aria-label','Include '+o.name);check.onchange=()=>{s.on=check.checked;changed()};
  const head=el('header',{},check,el('strong',{textContent:o.name,title:o.name}));const source=projectState?.sources[o.source];
  if(source&&model.objects.filter(x=>x.source===o.source)[0]===o){const remove=el('button',{type:'button',className:'slremove',textContent:'✕',title:'Remove '+source.name});remove.setAttribute('aria-label',remove.title);remove.disabled=busyJob;remove.onclick=()=>removeSource(source);head.append(remove)}
  row.append(head,el('small',{textContent:size.map(v=>v.toFixed(1)).join(' × ')+' mm'+(new Set(model.objects.map(x=>x.plate)).size>1?' · plate '+o.plate:'')}));
  const bed=options.bed;if(s.on&&(size[0]>bed.width||size[1]>bed.depth||size[2]>bed.height))row.append(el('p',{className:'slwarn',textContent:'Larger than the '+Math.round(bed.width)+' × '+Math.round(bed.depth)+' × '+Math.round(bed.height)+' mm print area.'}));
  if(s.on){const tools=el('div',{className:'sltools'});const field=(label,key,low,high)=>{const input=el('input',{type:'number',min:low,max:high,value:s[key]});input.onchange=()=>{const v=Number(input.value);if(Number.isFinite(v)&&input.value!=='')s[key]=Math.min(high,Math.max(low,key==='copies'?Math.round(v):v));changed()};return el('label',{className:'slfield'},el('span',{textContent:label}),input)};
   tools.append(field('Copies','copies',1,50),field('Scale %','scale',1,1000));
   const turns={X:[[1,0,0],[0,0,1],[0,-1,0]],Y:[[0,0,-1],[0,1,0],[1,0,0]],Z:[[0,1,0],[-1,0,0],[0,0,1]]};for(const [axis,m] of Object.entries(turns)){const b=el('button',{type:'button',textContent:'⟳ '+axis,title:'Turn 90° around '+axis});b.onclick=()=>{s.turn=multiply(s.turn,m);changed()};tools.append(b)}
   const lay=el('button',{type:'button',textContent:'Lay flat',title:'Pick the face that goes on the plate'});lay.onclick=()=>{setMode('model');laying=true;hint();$id('slStage').scrollIntoView({block:'nearest',behavior:'smooth'})};tools.append(lay);row.append(tools)}
  return row}));
}
function renderColors(){
 const used=usedColors();
 $id('slColors').replaceChildren(...used.map(c=>{const row=el('div',{className:'slcolor'}),slots=el('div',{className:'slslots'});slots.setAttribute('role','group');slots.setAttribute('aria-label','Filament for '+c.name);
  for(const s of options.slots){const b=el('button',{type:'button',className:'slslot',disabled:!s.loaded},dot(s.loaded?s.color:'transparent'),el('span',{},s.label+' ',el('small',{textContent:s.loaded?s.material||(s.external?'spool':'any'):'empty'})));b.setAttribute('aria-pressed',String(ui.colors[c.id]===s.id));b.title=s.external?'External spool':[s.label,s.vendor,s.name].filter(Boolean).join(' · ');b.onclick=()=>{ui.colors[c.id]=s.id;if(s.external||slotOf(ui.colors[used.find(x=>x!==c)?.id])?.external)for(const x of used)if(!!slotOf(ui.colors[x.id])?.external!==!!s.external)ui.colors[x.id]=s.id;changed()};slots.append(b)}
  row.append(el('div',{},dot(c.hex),el('span',{textContent:c.name,title:c.name})),slots);return row}));
 const ids=[...new Set(used.map(c=>ui.colors[c.id]))].filter(id=>slotOf(id)).sort((a,b)=>a-b);
 $id('slProfiles').replaceChildren(...ids.map(id=>{const s=slotOf(id),pick=el('select');for(const f of options.filaments)if(!s.material||f.type.toUpperCase()===s.material.toUpperCase())pick.append(el('option',{value:f.id,textContent:f.name,selected:f.id===ui.filaments[id]}));pick.onchange=()=>{ui.filaments[id]=pick.value;changed()};const label=el('label',{className:'slfield'},el('span',{textContent:s.label+' filament profile'}),pick);label.style.marginTop='10px';if(!pick.options.length)label.append(el('small',{textContent:'No profile for '+s.material+' on this printer.'}));return label}));
}
function renderSettings(){
 const fill=(id,rows,value)=>$id(id).replaceChildren(...rows.map(r=>el('option',{value:r.id,textContent:r.name,selected:r.id===value}))),s=ui.settings;
 fill('slProcess',options.processes,ui.process);fill('slPattern',options.patterns,s.pattern);fill('slPlate',options.plates,ui.plate);$id('slPlateField').hidden=options.plates.length<2;
 $id('slInfill').value=s.infill;$id('slWalls').value=s.walls;$id('slSupport').value=s.support;$id('slBrim').value=s.brim;$id('slPlateOnly').checked=s.plate_only;$id('slPlateOnlyField').hidden=s.support==='off';
}
const slotRow=(f,extra)=>{const s=projectState.plan.slots.find(x=>x.tool===f.slot);return el('div',{className:'slused'},el('span',{},dot(s?.color||f.color),(s?.label||'')+' · '+(s?.preset||f.type)),el('span',{textContent:extra}))};
function renderResult(){
 const box=$id('slResult');box.hidden=!fresh();if(box.hidden)return;const r=projectState.job.result;
 $id('slTime').textContent=duration(r.seconds);$id('slGrams').textContent=r.grams.toFixed(1)+' g';$id('slCount').textContent=r.layers||'—';
 $id('slUsed').replaceChildren(...r.filaments.map(f=>slotRow(f,f.grams.toFixed(1)+' g · '+f.meters.toFixed(2)+' m')));$id('slWarnings').replaceChildren(...r.warnings.map(w=>el('p',{className:'slwarn',textContent:'⚠ '+w})));
 if(document.activeElement!==$id('slName'))$id('slName').value=projectState.name;$id('slPrint').disabled=$id('slSend').disabled=!!options.offline;
}

// ---- actions ----
async function addFiles(files){
 files=files.filter(f=>/\.(stl|obj|step|stp|3mf)$/i.test(f.name)||(toast(f.name+' is not a 3D model. Use STL, OBJ, STEP or 3MF.'),false));if(!files.length||uploading)return;
 uploading=true;++epoch;showError('');render();
 try{for(const file of files){if(!file.size||file.size>LIMIT)throw Error(file.name+' must be between 1 byte and 200 MB');
   const label=()=>{$id('slProgress').hidden=false;$id('slMessage').textContent='Uploading '+file.name};label();$id('slBarValue').value=0;
   const job=await api('/api/upload/start',{slicer:true,project,filename:file.name,size:file.size});
   for(let offset=0;offset<file.size;){const size=Math.min(job.chunk,file.size-offset);for(let attempt=1;;attempt++){try{await uploadChunk(job.upload,file,offset,size,n=>{$id('slBarValue').value=Math.round((offset+n)/file.size*100)});break}catch(e){if(!e.retry||attempt>=5)throw e;await new Promise(r=>setTimeout(r,2000*2**(attempt-1)))}}offset+=size}
   let result=await api('/api/upload/finish',{upload:job.upload});while(result.state==='saving'){await new Promise(r=>setTimeout(r,300));result=await api('/api/upload/status?upload='+job.upload)}
   if(result.state!=='done')throw Error(result.error||'Could not read '+file.name);project=ui.project=result.result.project}
 }catch(e){showError(e.message);toast(e.message)}
 uploading=false;$id('slProgress').hidden=true;save();if(project){window.history.replaceState(null,'','#slice='+project);if(active)follow()}else render();
}
async function removeSource(source){try{const value=await api('/api/slicer',{action:'remove',project,file:source.file});if(value.project){sliced='';setMode('model');follow()}else $id('slNew').onclick()}catch(e){toast(e.message)}}
async function startSlice(){
 try{if(busyJob){await api('/api/slicer',{action:'cancel',project});return}
  showError('');setMode('model');const body=request_(),mark=signature();$id('slGo').disabled=true;projectState=await api('/api/slicer',{action:'slice',...body});sliced=mark;save();follow();
 }catch(e){showError(e.message);render()}
}
window.openInSlicer=async file=>{toast('Opening the model…');try{const value=await api('/api/slicer',{action:'open',file});ui={...freshUi(),printer:ui?.printer||'',project:value.project};sliced='';save();location.hash='slice='+value.project}catch(e){toast(e.message)}};
// Copies the sliced file to the printer once; later calls reuse the copy.
async function send(note=t=>{$id('slSend').textContent=t}){
 const seq=projectState.job.seq;let value=await api('/api/slicer/project?id='+project);
 if(!(value.send?.seq===seq&&['done','sending'].includes(value.send.state)))value=await api('/api/slicer',{action:'send',project});note('Sending…');
 while(value.send?.state==='sending'){await new Promise(r=>setTimeout(r,800));value=await api('/api/slicer/project?id='+project)}
 if(value.send?.state!=='done')throw Error(value.send?.error||'Could not send the file');if(value.send.seq!==seq)throw Error('This project was sliced again. Try once more.');return value.send.filename;
}
let printing=false,idle=false;
function printReady(){$id('slPrintStart').disabled=printing||!idle||!$id('slPrintClear').checked}
async function openPrint(){
 const target=printer(),r=projectState.job.result;idle=false;printing=false;$id('slPrintClear').checked=false;$id('slPrintError').hidden=true;$id('slPrintStart').textContent='Start print';
 $id('slPrintInfo').textContent=target.name+' · '+duration(r.seconds)+' · '+r.grams.toFixed(1)+' g. Checking the printer…';$id('slPrintSlots').replaceChildren(...r.filaments.map(f=>slotRow(f,f.grams.toFixed(1)+' g')));printReady();$id('slicerPrint').showModal();
 let message='';try{const live=await api('/api/status?printer='+encodeURIComponent(target.id)),now=live.status?.print_stats?.state;idle=['standby','complete','cancelled'].includes(now);if(!idle)message=live.error||target.name+' is '+(now||'not ready')+'. Use “Send to printer” now and start it later.'}catch(e){message=e.message}
 $id('slPrintInfo').textContent=target.name+' · '+duration(r.seconds)+' · '+r.grams.toFixed(1)+' g';$id('slPrintError').hidden=!message;$id('slPrintError').textContent=message;printReady();
}
async function startPrint(){
 const plan=projectState.plan,used=projectState.job.result.filaments.map(f=>plan.slots.find(s=>s.tool===f.slot)).filter(Boolean),target=printer();printing=true;printReady();$id('slPrintError').hidden=true;
 try{const filename=await send(t=>{$id('slPrintStart').textContent=t});$id('slPrintStart').textContent='Starting…';const body={action:'start',printer:target.id,filename,plate_confirmed:true};
  if(plan.profile==='qidi-q2')Object.assign(body,{timelapse:false,use_box:!plan.external,mapping:plan.external?{}:Object.fromEntries(used.map(s=>[s.tool,s.slot]))});
  else if(plan.profile==='snapmaker-u1')Object.assign(body,{timelapse:false,toolheads:used.map(s=>({slot:s.slot,material:s.material,color:s.color}))});
  else Object.assign(body,{plate:1,use_ams:true,ams_mapping:Object.fromEntries(used.map(s=>[s.tool+1,s.slot]))});
  await api('/api/control',body);$id('slicerPrint').close();toast('Print started on '+target.name);location.hash='printer='+encodeURIComponent(target.id);
 }catch(e){$id('slPrintError').hidden=false;$id('slPrintError').textContent=e.message}
 printing=false;$id('slPrintStart').textContent='Start print';printReady();
}

// ---- 3D view (WebGL 2, drawn only when something changes) ----
function createViewer(canvas){
 const gl=canvas.getContext('webgl2',{antialias:true,alpha:true,premultipliedAlpha:true});
 const api={mode:'model',colorBy:'tool',limit:0,features:new Set(),colorOf:()=>NEUTRAL,draw(){},clear(){},reset(){},load(m,data){meshes(m,data)},setObjects(){},loadPaths(){},size:sizeOf};
 let geometry=new Map(),placed=[],bed={x:0,y:0,width:270,depth:270,height:256,exclude:[]},paths=null,bedKey='',frame=0,moving=false,settle=0;
 const camera={yaw:-.6,pitch:.75,distance:480,target:[135,135,20]},sizes=new Map();
 function meshes(m,data){sizes.clear();for(const g of geometry.values())for(const p of g){gl?.deleteVertexArray(p.vao);gl?.deleteBuffer(p.vb);gl?.deleteBuffer(p.ib)}geometry=new Map();
  for(const o of m.objects)geometry.set(o.id,o.parts.filter(p=>p.subtype==='normal_part').map(p=>{const v=new Float32Array(data,p.vertices[0],p.vertices[1]*3),f=new Uint32Array(data,p.faces[0],p.faces[1]),part={v,f,groups:p.groups};
   if(gl){part.vao=gl.createVertexArray();gl.bindVertexArray(part.vao);part.vb=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,part.vb);gl.bufferData(gl.ARRAY_BUFFER,v,gl.STATIC_DRAW);gl.enableVertexAttribArray(0);gl.vertexAttribPointer(0,3,gl.FLOAT,false,0,0);part.ib=gl.createBuffer();gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,part.ib);gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,f,gl.STATIC_DRAW);gl.bindVertexArray(null)}return part}))}
 // Bounds after rotation and scale, kept per orientation.
 function bounds(id,m){const key=id+JSON.stringify(m);if(sizes.has(key))return sizes.get(key);const low=[1e9,1e9,1e9],high=[-1e9,-1e9,-1e9];for(const {v} of geometry.get(id)||[])for(let i=0;i<v.length;i+=3)for(let c=0;c<3;c++){const x=v[i]*m[0][c]+v[i+1]*m[1][c]+v[i+2]*m[2][c];if(x<low[c])low[c]=x;if(x>high[c])high[c]=x}const box={low,high};if(sizes.size>200)sizes.clear();sizes.set(key,box);return box}
 function sizeOf(id,m){const b=bounds(id,m);return b.high.map((x,i)=>Math.max(0,x-b.low[i]))}
 if(!gl){canvas.replaceWith(el('p',{className:'notice',textContent:'This browser cannot show the 3D view (WebGL 2 is unavailable). Slicing still works.'}));api.loadPaths=()=>{};return api}
 const program=(vs,fs)=>{const p=gl.createProgram();for(const [type,src] of [[gl.VERTEX_SHADER,vs],[gl.FRAGMENT_SHADER,fs]]){const s=gl.createShader(type);gl.shaderSource(s,'#version 300 es\nprecision highp float;\n'+src);gl.compileShader(s);if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(s));gl.attachShader(p,s)}gl.linkProgram(p);if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(p));const u={};for(let i=0;i<gl.getProgramParameter(p,gl.ACTIVE_UNIFORMS);i++){const name=gl.getActiveUniform(p,i).name.replace('[0]','');u[name]=gl.getUniformLocation(p,name)}return{p,u}};
 const shade='vec3 light(vec3 c,vec3 n,vec3 eye){float d=max(dot(n,normalize(vec3(-.35,-.5,.8))),0.)*.62+max(dot(n,normalize(vec3(.8,.3,.35))),0.)*.24;float rim=pow(1.-abs(dot(n,eye)),3.)*.12;return c*(.34+d)+vec3(.045+rim);}';
 const solid=program('layout(location=0) in vec3 a;uniform mat4 mvp;uniform mat3 turn;uniform vec3 offset;out vec3 w;void main(){w=turn*a+offset;gl_Position=mvp*vec4(w,1.);}','in vec3 w;uniform vec3 color,eye;out vec4 o;'+shade+'void main(){vec3 n=normalize(cross(dFdx(w),dFdy(w)));vec3 e=normalize(eye-w);if(dot(n,e)<0.)n=-n;o=vec4(light(color,n,e),1.);}');
 const lines=program('layout(location=0) in vec3 a;uniform mat4 mvp;void main(){gl_Position=mvp*vec4(a,1.);}','uniform vec4 color;out vec4 o;void main(){o=vec4(color.rgb*color.a,color.a);}');
 const beads=program('layout(location=0) in vec3 a;layout(location=1) in vec4 line;layout(location=2) in vec4 info;uniform mat4 mvp;uniform float shift;uniform vec3 table[32];uniform bool byFeature;flat out vec3 c;out vec3 n;out vec3 w;void main(){vec2 p=line.xy*.01-shift,q=line.zw*.01-shift,d=q-p;float len=length(d);d=len>1e-5?d/len:vec2(1,0);vec2 s=vec2(-d.y,d.x);float wide=info.y*.005,high=info.z*.01;vec2 at=mix(p,q,a.x)+d*(a.x*2.-1.)*wide*.5+s*a.y*wide;w=vec3(at,info.x*.01-high*(1.-a.z)*(1.-abs(a.y)*.0));int feature=int(info.w)&255,tool=int(info.w)>>8;c=table[byFeature?feature:tool];n=a.z>.5?vec3(s*a.y*.35,1.):vec3(s*a.y,.25);gl_Position=mvp*vec4(w,1.);}','flat in vec3 c;in vec3 n;in vec3 w;uniform vec3 eye;out vec4 o;'+shade+'void main(){o=vec4(light(c,normalize(n),normalize(eye-w)),1.);}');
 // One bead: a top strip and two sides. x = along the line, y = side, z = top or bottom.
 const bead=new Float32Array([[0,-1,1],[1,-1,1],[1,1,1],[0,-1,1],[1,1,1],[0,1,1],[0,-1,0],[1,-1,0],[1,-1,1],[0,-1,0],[1,-1,1],[0,-1,1],[1,1,0],[0,1,0],[0,1,1],[1,1,0],[0,1,1],[1,1,1]].flat());
 const beadBuffer=gl.createBuffer(),pathBuffer=gl.createBuffer(),pathArray=gl.createVertexArray(),bedArray=gl.createVertexArray(),bedBuffer=gl.createBuffer();let bedCount=[0,0,0];
 gl.bindVertexArray(pathArray);gl.bindBuffer(gl.ARRAY_BUFFER,beadBuffer);gl.bufferData(gl.ARRAY_BUFFER,bead,gl.STATIC_DRAW);gl.enableVertexAttribArray(0);gl.vertexAttribPointer(0,3,gl.FLOAT,false,0,0);for(const i of [1,2]){gl.enableVertexAttribArray(i);gl.vertexAttribDivisor(i,1)}
 gl.bindVertexArray(bedArray);gl.bindBuffer(gl.ARRAY_BUFFER,bedBuffer);gl.enableVertexAttribArray(0);gl.vertexAttribPointer(0,3,gl.FLOAT,false,0,0);gl.bindVertexArray(null);
 function makeBed(){const key=JSON.stringify(bed);if(key===bedKey)return;const first=!bedKey;bedKey=key;const {x,y,width:w,depth:d}=bed,thin=[],bold=[],face=[x,y,-.05,x+w,y,-.05,x+w,y+d,-.05,x,y,-.05,x+w,y+d,-.05,x,y+d,-.05];
  for(let i=0;i*10<=w+.01;i++)(i%5?thin:bold).push(x+i*10,y,0,x+i*10,y+d,0);for(let i=0;i*10<=d+.01;i++)(i%5?thin:bold).push(x,y+i*10,0,x+w,y+i*10,0);bold.push(x,y,0,x+w,y,0,x+w,y,0,x+w,y+d,0,x+w,y+d,0,x,y+d,0,x,y+d,0,x,y,0);
  bed.exclude.forEach((p,i,all)=>{const q=all[(i+1)%all.length];bold.push(...p,.1,...q,.1)});
  gl.bindBuffer(gl.ARRAY_BUFFER,bedBuffer);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([...face,...thin,...bold]),gl.STATIC_DRAW);bedCount=[6,thin.length/3,bold.length/3];if(first)api.reset()}
 const mat=(a,b)=>{const o=new Float32Array(16);for(let c=0;c<4;c++)for(let r=0;r<4;r++)o[c*4+r]=a[r]*b[c*4]+a[4+r]*b[c*4+1]+a[8+r]*b[c*4+2]+a[12+r]*b[c*4+3];return o};
 const sub=(a,b)=>a.map((v,i)=>v-b[i]),dotp=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2],cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]],unit=a=>{const l=Math.hypot(...a)||1;return a.map(v=>v/l)};
 function lens(){const c=Math.cos(camera.pitch),eye=[camera.target[0]+camera.distance*c*Math.sin(camera.yaw),camera.target[1]-camera.distance*c*Math.cos(camera.yaw),camera.target[2]+camera.distance*Math.sin(camera.pitch)],back=unit(sub(eye,camera.target)),right=unit(cross([0,0,1],back)),up=cross(back,right);
  const aspect=canvas.clientWidth/Math.max(1,canvas.clientHeight),f=1/Math.tan(.35)*Math.min(1,aspect*1.15),near=Math.max(1,camera.distance/60),far=camera.distance*4+1500;
  const look=new Float32Array([right[0],up[0],back[0],0,right[1],up[1],back[1],0,right[2],up[2],back[2],0,-dotp(right,eye),-dotp(up,eye),-dotp(back,eye),1]),lensing=new Float32Array([f/aspect,0,0,0,0,f,0,0,0,0,(far+near)/(near-far),-1,0,0,2*far*near/(near-far),0]);return{eye,right,up,back,f,aspect,mvp:mat(lensing,look)}}
 function paint(){frame=0;const ratio=Math.min(2,window.devicePixelRatio||1),w=Math.round(canvas.clientWidth*ratio),h=Math.round(canvas.clientHeight*ratio);if(!w||!h)return;if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h}
  const dark=document.documentElement.dataset.theme==='dark',{eye,mvp}=lens();gl.viewport(0,0,w,h);gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);gl.enable(gl.DEPTH_TEST);gl.enable(gl.BLEND);gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
  gl.useProgram(lines.p);gl.uniformMatrix4fv(lines.u.mvp,false,mvp);gl.bindVertexArray(bedArray);const tone=dark?[1,1,1]:[.1,.13,.2];gl.depthMask(false);gl.uniform4f(lines.u.color,...tone,dark?.05:.06);gl.drawArrays(gl.TRIANGLES,0,6);gl.uniform4f(lines.u.color,...tone,.1);gl.drawArrays(gl.LINES,6,bedCount[1]);gl.uniform4f(lines.u.color,...tone,.3);gl.drawArrays(gl.LINES,6+bedCount[1],bedCount[2]);gl.depthMask(true);
  if(api.mode==='layers'&&paths){gl.useProgram(beads.p);gl.uniformMatrix4fv(beads.u.mvp,false,mvp);gl.uniform3f(beads.u.eye,...eye);gl.uniform1f(beads.u.shift,paths.offset);const feature=api.colorBy==='feature';gl.uniform1i(beads.u.byFeature,feature?1:0);const table=(feature?[...FEATURE_COLORS,...Array(32).fill(NEUTRAL)].slice(0,32):paths.colors).flatMap(rgb);gl.uniform3fv(beads.u.table,table);
   const step=moving?Math.max(1,Math.ceil(api.limit/350000)):1;gl.bindVertexArray(pathArray);gl.bindBuffer(gl.ARRAY_BUFFER,pathBuffer);gl.vertexAttribPointer(1,4,gl.UNSIGNED_SHORT,false,16*step,0);gl.vertexAttribPointer(2,4,gl.UNSIGNED_SHORT,false,16*step,8);gl.drawArraysInstanced(gl.TRIANGLES,0,18,Math.floor(api.limit/step))}
  else if(placed.length){gl.useProgram(solid.p);gl.uniformMatrix4fv(solid.u.mvp,false,mvp);gl.uniform3f(solid.u.eye,...eye);for(const item of placed){gl.uniformMatrix3fv(solid.u.turn,false,item.matrix.flat());gl.uniform3f(solid.u.offset,...item.offset);for(const part of geometry.get(item.id)||[]){gl.bindVertexArray(part.vao);for(const [color,start,count] of part.groups){gl.uniform3f(solid.u.color,...rgb(api.colorOf(color)));gl.drawElements(gl.TRIANGLES,count,gl.UNSIGNED_INT,start*4)}}}}
  gl.bindVertexArray(null)}
 api.draw=()=>{if(!frame)frame=requestAnimationFrame(paint)};
 api.clear=()=>{geometry=new Map();placed=[];paths=null;api.mode='model';gl.bindBuffer(gl.ARRAY_BUFFER,pathBuffer);gl.bufferData(gl.ARRAY_BUFFER,1,gl.STATIC_DRAW);api.draw()};
 api.reset=()=>{let size=Math.max(bed.width,bed.depth)*.75,height=20;for(const p of placed)height=Math.max(height,p.height);if(placed.length){const x=placed.flatMap(p=>[p.box[0],p.box[2]]),y=placed.flatMap(p=>[p.box[1],p.box[3]]);size=Math.max(90,Math.max(...x)-Math.min(...x),Math.max(...y)-Math.min(...y),height)*1.25}Object.assign(camera,{yaw:-.6,pitch:.6,distance:size*2.1,target:[bed.x+bed.width/2,bed.y+bed.depth/2,placed.length?height*.4:0]});api.draw()};
 let shown='';
 // Simple rows around the centre of the plate; OrcaSlicer makes the real arrangement when slicing.
 api.setObjects=(objects,newBed)=>{bed=newBed;makeBed();const items=[];for(const o of objects){const b=bounds(o.id,o.matrix);for(let i=0;i<o.copies;i++)items.push({id:o.id,matrix:o.matrix,b,w:b.high[0]-b.low[0],d:b.high[1]-b.low[1],height:b.high[2]-b.low[2]})}
  items.sort((a,b)=>b.d-a.d);const rows=[];for(const item of items){const row=rows.at(-1);if(row&&row.w+item.w+6<=bed.width){row.items.push(item);row.w+=item.w+6}else rows.push({items:[item],w:item.w,d:item.d})}
  let y=bed.y+bed.depth/2-(rows.reduce((s,r)=>s+r.d,0)+6*(rows.length-1))/2;for(const row of rows){let x=bed.x+bed.width/2-row.w/2;for(const item of row.items){const top=y+(row.d-item.d)/2;item.offset=[x-item.b.low[0],top-item.b.low[1],-item.b.low[2]];item.box=[x,top,x+item.w,top+item.d];x+=item.w+6}y+=row.d+6}
  placed=items;const key=[...new Set(objects.map(o=>o.id))].join()+bedKey;if(key!==shown){shown=key;api.reset()}else api.draw()};
 api.loadPaths=(data,header,colors)=>{gl.bindBuffer(gl.ARRAY_BUFFER,pathBuffer);gl.bufferData(gl.ARRAY_BUFFER,data,gl.STATIC_DRAW);paths={offset:header.offset,colors};api.features=new Set();for(let i=7;i<data.length;i+=8)api.features.add(data[i]&255);api.draw()};
 function pick(e){const r=canvas.getBoundingClientRect(),l=lens(),sx=((e.clientX-r.left)/r.width*2-1)*l.aspect/l.f,sy=(1-(e.clientY-r.top)/r.height*2)/l.f,ray=unit([0,1,2].map(i=>l.right[i]*sx+l.up[i]*sy-l.back[i]));let best=null;
  for(const item of placed){const m=item.matrix,det=dotp(m[0],cross(m[1],m[2])),inv=[cross(m[1],m[2]),cross(m[2],m[0]),cross(m[0],m[1])].map(c=>c.map(v=>v/det)),back=p=>inv.map(row=>dotp(p,row)),origin=back(sub(l.eye,item.offset)),d=back(ray);
   for(const {v,f} of geometry.get(item.id)||[])for(let i=0;i<f.length;i+=3){const a=f[i]*3,b=f[i+1]*3,c=f[i+2]*3,ax=v[a],ay=v[a+1],az=v[a+2],e1x=v[b]-ax,e1y=v[b+1]-ay,e1z=v[b+2]-az,e2x=v[c]-ax,e2y=v[c+1]-ay,e2z=v[c+2]-az,px=d[1]*e2z-d[2]*e2y,py=d[2]*e2x-d[0]*e2z,pz=d[0]*e2y-d[1]*e2x,k=e1x*px+e1y*py+e1z*pz;if(Math.abs(k)<1e-12)continue;const tx=origin[0]-ax,ty=origin[1]-ay,tz=origin[2]-az,u=(tx*px+ty*py+tz*pz)/k;if(u<0||u>1)continue;const qx=ty*e1z-tz*e1y,qy=tz*e1x-tx*e1z,qz=tx*e1y-ty*e1x,w=(d[0]*qx+d[1]*qy+d[2]*qz)/k;if(w<0||u+w>1)continue;const t=(e2x*qx+e2y*qy+e2z*qz)/k;if(t>0&&(!best||t<best.t))best={t,id:item.id,normal:[e1y*e2z-e1z*e2y,e1z*e2x-e1x*e2z,e1x*e2y-e1y*e2x]}}}
  return best}
 function layFlat(e){const hit=pick(e);if(!hit)return;const o=model.objects.find(x=>x.id===hit.id),s=state(o),n=unit([0,1,2].map(c=>hit.normal[0]*s.turn[0][c]+hit.normal[1]*s.turn[1][c]+hit.normal[2]*s.turn[2][c]));
  const down=[0,0,-1],axis=cross(n,down),sin=Math.hypot(...axis),cos=dotp(n,down);if(sin>1e-6){const [x,y,z]=axis.map(v=>v/sin),k=1-cos;s.turn=multiply(s.turn,[[cos+x*x*k,y*x*k+z*sin,z*x*k-y*sin],[x*y*k-z*sin,cos+y*y*k,z*y*k+x*sin],[x*z*k+y*sin,y*z*k-x*sin,cos+z*z*k]])}else if(cos<0)s.turn=multiply(s.turn,[[1,0,0],[0,-1,0],[0,0,-1]]);
  laying=false;changed()}
 const pointers=new Map();let travelled=0;
 const move=()=>{moving=true;clearTimeout(settle);settle=setTimeout(()=>{moving=false;api.draw()},180);api.draw()};
 canvas.addEventListener('pointerdown',e=>{canvas.setPointerCapture(e.pointerId);pointers.set(e.pointerId,[e.clientX,e.clientY]);travelled=0});
 canvas.addEventListener('pointermove',e=>{const old=pointers.get(e.pointerId);if(!old)return;const dx=e.clientX-old[0],dy=e.clientY-old[1],before=[...pointers.values()].map(p=>[...p]);pointers.set(e.pointerId,[e.clientX,e.clientY]);travelled+=Math.abs(dx)+Math.abs(dy);
  const pan=(x,y)=>{const l=lens(),k=camera.distance/canvas.clientHeight*2/l.f;for(let i=0;i<3;i++)camera.target[i]+=(-l.right[i]*x+l.up[i]*y)*k;camera.target[2]=Math.min(bed.height,Math.max(-20,camera.target[2]))};
  if(pointers.size>1){const now=[...pointers.values()],gap=p=>Math.hypot(p[0][0]-p[1][0],p[0][1]-p[1][1]);camera.distance=Math.min(2500,Math.max(15,camera.distance*gap(before)/Math.max(1,gap(now))));pan(dx/2,dy/2)}
  else if(e.buttons&6||e.shiftKey)pan(dx,dy);else{camera.yaw-=dx*.008;camera.pitch=Math.min(1.55,Math.max(-.6,camera.pitch+dy*.008))}move()});
 for(const name of ['pointerup','pointercancel'])canvas.addEventListener(name,e=>{pointers.delete(e.pointerId);if(name==='pointerup'&&laying&&travelled<6)layFlat(e)});
 canvas.addEventListener('contextmenu',e=>e.preventDefault());canvas.addEventListener('wheel',e=>{e.preventDefault();camera.distance=Math.min(2500,Math.max(15,camera.distance*Math.exp(e.deltaY*(e.deltaMode?.03:.0011))));move()},{passive:false});
 return api;
}
// The router may already have run before this file loaded; otherwise it opens the page once printers are known.
if(location.hash.startsWith('#slice')&&printerList.length)showSlicer();
})();
