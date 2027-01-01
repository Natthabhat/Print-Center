/* Tools page: parametric models. Each OpenSCAD file's own settings become a form; the server builds the
   model as they change, and the finished model opens on the Slice page. */
(()=>{
const SOURCE_LIMIT=1024*1024,COLOR='#5b96ea',$id=id=>document.getElementById(id);
const el=(tag,props={},...children)=>{const node=Object.assign(document.createElement(tag),props);node.append(...children);return node};
let built=false,active=false,view=null,epoch=0,tool=null,values={},result=null,shown='',stale=false,running=false,again=false,timer=0,leaving=false,bedSize=0,removing=null,controls=[];

const css=`
body.tooling .wrap{max-width:none;padding:14px 14px 12px}body.tooling header{padding-bottom:10px!important}
#toolsView{font-size:13px}#toolsView button,#toolsView .tlbutton{border-radius:8px;padding:8px 13px;font-size:13px}
.tlhead{display:flex;align-items:flex-end;justify-content:space-between;gap:16px;margin:22px 0 16px}.tlhead h1{margin:0}.tlhead p{margin:5px 0 0}
.tlgrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:14px}
.tlcard{position:relative;border:1px solid var(--edge);border-radius:12px;background:var(--panel);overflow:hidden;display:flex;flex-direction:column}.tlcard:hover{border-color:var(--accent)}
.tlcard>a{color:inherit;text-decoration:none;display:flex;flex-direction:column;flex:1}.tlcard>a:focus-visible{outline:2px solid var(--accent);outline-offset:-2px;border-radius:12px}
.tlpic{aspect-ratio:4/3;background:var(--c151515);display:grid;place-items:center;overflow:hidden;color:var(--muted)}.tlpic img{width:100%;height:100%;object-fit:contain;display:block}
.tltext{padding:11px 13px 13px;display:grid;gap:4px}.tltext strong{font-size:14px;overflow-wrap:anywhere}.tltext span{color:var(--muted);line-height:1.4;overflow-wrap:anywhere}
#toolsView .tlcard>button{position:absolute;top:7px;right:7px;padding:0;width:28px;height:28px;line-height:1;background:var(--panel);color:var(--muted);opacity:0}.tlcard:hover>button,.tlcard>button:focus-visible{opacity:1}@media(hover:none){#toolsView .tlcard>button{opacity:1}}
.tlempty{border:1px dashed var(--edge);border-radius:12px;padding:44px 20px;text-align:center;color:var(--muted);line-height:1.6;grid-column:1/-1}
#tlList.over{outline:3px dashed var(--accent);outline-offset:8px;border-radius:8px}
.tlbar{display:flex;align-items:center;gap:12px;margin:10px 0;min-width:0}.tlbar h1{font-size:17px;font-weight:650;margin:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.tlbar button{flex:none}
.tlwork{display:grid;grid-template-columns:minmax(0,1fr) 410px;gap:10px;height:calc(100dvh - var(--tltop,150px) - 12px);min-height:480px}
.tlstage{position:relative;border:1px solid var(--edge);border-radius:12px;overflow:hidden;background:var(--c151515);min-height:0}.tlstage canvas{position:absolute;inset:0;width:100%;height:100%;margin:0;touch-action:none;display:block;outline:none;transition:opacity .15s;cursor:grab}.tlstage canvas:active{cursor:grabbing}.tlstage.bad canvas{opacity:.3}
.tlfloat{position:absolute;background:var(--panel);border:1px solid var(--edge);border-radius:10px;box-shadow:0 4px 16px #0003;z-index:1}
.tlviews{left:10px;bottom:10px;display:flex;padding:3px;gap:2px}#toolsView .tlviews button{padding:5px 9px;background:none;border-color:transparent;font-size:12px}#toolsView .tlviews button:hover{background:var(--c2f2f2f)}
.tlsize{position:absolute;right:12px;bottom:14px;margin:0;color:var(--muted);font-size:12px;pointer-events:none;text-align:right;font-variant-numeric:tabular-nums}
.tlbusy{top:10px;left:50%;transform:translateX(-50%);padding:6px 12px;color:var(--muted);font-size:12px}.tlerror{top:50%;left:50%;transform:translate(-50%,-50%);padding:13px 17px;margin:0;color:var(--bad);border-color:var(--bad-edge);line-height:1.5;width:max-content;max-width:min(400px,calc(100% - 28px));box-sizing:border-box;overflow-wrap:anywhere;text-align:center}.tlfloat[hidden]{display:none}
.tlside{font-size:15px;border:1px solid var(--edge);border-radius:12px;background:var(--panel);display:flex;flex-direction:column;min-height:0;overflow:hidden}.tlform{flex:1;overflow-y:auto;min-height:0;scrollbar-width:thin;overscroll-behavior:contain}
.tlabout{margin:0;padding:12px 14px;color:var(--muted);line-height:1.5;border-bottom:1px solid var(--edge)}
.tlform #tlNotes{white-space:pre-line;font-size:14px}.tlform #tlNotes[hidden]{display:none}
.tlform details{border-bottom:1px solid var(--edge)}.tlform summary{cursor:pointer;padding:10px 14px;font-weight:650;background:var(--c141414);user-select:none}.tlform summary:focus-visible{outline:2px solid var(--accent);outline-offset:-2px}
.tlset{padding:11px 14px;display:grid;gap:6px}.tlset+.tlset{border-top:1px solid color-mix(in srgb,var(--edge) 50%,transparent)}.tlset .tlline{display:flex;align-items:center;gap:8px;min-height:30px}.tlset label{display:block;margin:0;padding:0;font-size:15px}.tlset .tlline label{flex:1;font-weight:600;overflow-wrap:anywhere;min-width:0}.tlset.changed label{color:var(--accent)}
.tlset .hint{margin:0;color:var(--muted);font-size:14px;line-height:1.45;overflow-wrap:anywhere}
.tlset input[type=number]{width:92px;text-align:right}.tlset input[type=number],.tlset input[type=text],.tlset select{padding:6px 8px;font-size:15px;border-radius:7px;box-sizing:border-box;min-width:0;margin:0}.tlset input[type=text]{width:100%}.tlset select{max-width:205px}.tlset input[type=range]{width:100%;accent-color:var(--accent);margin:0;padding:0;height:22px}.tlset input[type=color]{width:52px;height:30px;padding:3px;border-radius:7px;cursor:pointer;margin:0}.tlset output{color:var(--muted);font-size:14px;font-variant-numeric:tabular-nums}.tlset .ends{display:flex;justify-content:space-between;color:var(--muted);font-size:13px;margin-top:-5px;font-variant-numeric:tabular-nums}.tlset .many{display:flex;flex-wrap:wrap;gap:6px}
#toolsView .tlset .outputswitch{width:44px;height:24px;min-width:44px;padding:0;border-radius:999px;flex:none}
#toolsView .tlreset{padding:3px 7px;font-size:14px;background:none;border-color:transparent;color:var(--muted);flex:none}.tlset:not(.changed) .tlreset{display:none}#toolsView .tlreset:hover{color:var(--ink);background:var(--c2f2f2f)}
.tlactions{display:grid;grid-template-columns:auto 1fr;gap:8px;padding:12px 14px;border-top:1px solid var(--edge);background:var(--panel)}#toolsView .tlside button{font-size:15px}#toolsView .tlside .tlreset{font-size:14px}#toolsView .tlactions button{padding:10px 14px}#toolsView .tlactions .primary{font-weight:600;font-size:16px}
#tlRemove{width:min(420px,calc(100vw - 24px));box-sizing:border-box}
@media(max-width:980px){.tlwork{display:flex;flex-direction:column;height:auto;min-height:0}.tlstage{height:42vh;min-height:250px;position:sticky;top:0;z-index:3}.tlside{overflow:visible}.tlform{overflow:visible}.tlactions{position:sticky;bottom:0;z-index:2;border-radius:0 0 12px 12px}.tlhead{align-items:flex-start;flex-direction:column}.tlhead>button{width:100%}}
@media(max-width:600px){.tlgrid{grid-template-columns:1fr 1fr;gap:10px}.tltext span{font-size:12px}.tlsize{font-size:11px}}
`;
const markup=`
<div id="tlList"><div class="tlhead"><div><h1>Tools</h1><p class="notice">Make a model to your own measurements, then open it in the slicer.</p></div><button type="button" class="primary" id="tlAdd">Add OpenSCAD file</button></div><p class="notice" id="tlMessage" role="status"></p><div class="tlgrid" id="tlGrid"></div></div>
<div id="tlEditor" hidden><div class="tlbar"><button type="button" id="tlBack">‹ All tools</button><h1 id="tlTitle"></h1></div>
 <div class="tlwork" id="tlWork"><div class="tlstage" id="tlStage"><canvas id="tlCanvas" tabindex="0" aria-label="3D view of the model. Drag to turn it, scroll or pinch to zoom."></canvas>
  <p class="tlfloat tlbusy" id="tlBusy" role="status" hidden>Updating the model…</p><p class="tlfloat tlerror" id="tlError" role="alert" hidden></p>
  <div class="tlfloat tlviews" role="group" aria-label="View"><button type="button" data-view="fit">Fit</button><button type="button" data-view="top">Top</button><button type="button" data-view="front">Front</button><button type="button" data-view="right">Right</button></div><p class="tlsize" id="tlSize"></p></div>
 <aside class="tlside" aria-label="Model settings"><div class="tlform" id="tlForm"></div><div class="tlactions"><button type="button" id="tlDownload">Download STL</button><button type="button" class="primary" id="tlSlice">Open in slicer</button></div></aside></div></div>
<input type="file" id="tlFile" accept=".scad" hidden>
<dialog id="tlRemove" aria-labelledby="tlRemoveTitle"><h2 id="tlRemoveTitle">Remove this tool?</h2><p class="notice" id="tlRemoveText"></p><div class="actions"><button type="button" id="tlKeep">Cancel</button><button type="button" class="danger" id="tlRemoveYes">Remove</button></div></dialog>`;

async function api(path,data){
 const response=await fetch(path,{method:data?'POST':'GET',headers:data?{'Content-Type':'application/json','X-Control-Token':token}:{},body:data?JSON.stringify(data):undefined,signal:AbortSignal.timeout(95000)}).catch(e=>{throw Error(e.name==='TimeoutError'?'This is taking too long. Try again.':'Print Center did not answer. Check your connection.')});
 const value=await response.json().catch(()=>({}));if(!response.ok)throw Error(value.error||'The request failed');return value}
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b),copy=v=>JSON.parse(JSON.stringify(v));
const title=name=>{const t=name.replace(/^[$_]+/,'').replace(/_+/g,' ').replace(/([a-z])([A-Z])/g,'$1 $2').trim();return t.charAt(0).toUpperCase()+t.slice(1)};
const round=v=>+v.toFixed(6),draft=()=>'tool:'+tool.id;

function build(){
 if(built)return;built=true;document.head.append(el('style',{textContent:css}));$id('toolsView').innerHTML=markup;
 $id('tlAdd').onclick=()=>$id('tlFile').click();$id('tlFile').onchange=()=>{const file=$id('tlFile').files[0];$id('tlFile').value='';if(file)addFile(file)};
 const list=$id('tlList');list.addEventListener('dragover',e=>{e.preventDefault();list.classList.add('over')});list.addEventListener('dragleave',e=>{if(!list.contains(e.relatedTarget))list.classList.remove('over')});list.addEventListener('drop',e=>{e.preventDefault();list.classList.remove('over');if(e.dataTransfer.files[0])addFile(e.dataTransfer.files[0])});
 $id('tlBack').onclick=()=>{location.hash='tool'};$id('tlDownload').onclick=download;$id('tlSlice').onclick=openSlicer;
 for(const b of $id('toolsView').querySelectorAll('[data-view]'))b.onclick=()=>view?.look(b.dataset.view);
 $id('tlKeep').onclick=()=>$id('tlRemove').close();$id('tlRemoveYes').onclick=async()=>{const gone=removing;$id('tlRemoveYes').disabled=true;try{await api('/api/tools',{action:'remove',tool:gone.id});localStorage.removeItem('tool:'+gone.id);$id('tlRemove').close();loadList()}catch(e){$id('tlRemoveText').textContent=e.message}finally{$id('tlRemoveYes').disabled=false}};
 new ResizeObserver(()=>{if(active){fit();view?.draw()}}).observe($id('tlStage'));window.addEventListener('resize',fit);
}
function fit(){if(active&&tool)$id('toolsView').style.setProperty('--tltop',Math.round($id('tlWork').getBoundingClientRect().top+window.scrollY)+'px')}

// ---- list ----
async function loadList(){
 const run=epoch,grid=$id('tlGrid');if(!grid.children.length)$id('tlMessage').textContent='Loading tools…';
 try{const data=await api('/api/tools');if(run!==epoch)return;$id('tlMessage').textContent=data.ready?'':'The slicer service is not running, so models cannot be built right now.';
  grid.replaceChildren(...data.tools.map(card));if(!data.tools.length)grid.append(el('div',{className:'tlempty',textContent:'No tools yet. Add an OpenSCAD file (.scad), such as one from MakerWorld, and its settings become a form here.'}))}
 catch(e){if(run===epoch)$id('tlMessage').textContent=e.message}}
function card(t){
 const picture=el('div',{className:'tlpic'},t.picture?el('img',{src:'/api/tools/image?id='+t.id+'&v='+t.picture,alt:'',loading:'lazy'}):el('span',{textContent:'No picture'}));
 const link=el('a',{href:'#tool='+t.id},picture,el('div',{className:'tltext'},el('strong',{textContent:t.title}),el('span',{textContent:t.description||t.settings+(t.settings===1?' setting':' settings')})));
 const remove=el('button',{type:'button',textContent:'✕',title:'Remove '+t.title});remove.setAttribute('aria-label','Remove '+t.title);
 remove.onclick=()=>{removing=t;$id('tlRemoveText').textContent=t.title+' ('+t.filename+') will be deleted from Print Center. Models you already opened in the slicer stay there.';$id('tlRemove').showModal()};
 return el('div',{className:'tlcard'},link,remove)}
async function addFile(file){
 if($id('tlAdd').disabled)return;const say=t=>{$id('tlMessage').textContent=t};
 if(!/\.scad$/i.test(file.name))return say('Choose an OpenSCAD file (.scad).');if(file.size>SOURCE_LIMIT)return say('OpenSCAD files can be up to 1 MB.');
 const run=epoch;$id('tlAdd').disabled=true;say('Reading '+file.name+'…');
 try{const added=await api('/api/tools',{action:'add',filename:file.name,text:await file.text()});if(run===epoch){say('');location.hash='tool='+added.id}}
 catch(e){if(run===epoch)say(file.name+' was not added. '+e.message)}finally{$id('tlAdd').disabled=false}}

// ---- form ----
function setting(p){
 const row=el('div',{className:'tlset'}),name=title(p.name),id='tl-'+p.name.replace(/\W/g,'_'),hint=p.caption?el('p',{className:'hint',id:id+'-hint',textContent:p.caption}):null;
 const reset=el('button',{type:'button',className:'tlreset',textContent:'Reset',title:'Back to the default'});reset.setAttribute('aria-label','Reset '+name);
 const top=el('div',{className:'tlline'}),label=el('label',{htmlFor:id,textContent:name});let show;
 const put=v=>{if(same(values[p.name],v))return;values[p.name]=v;mark();changed()},mark=()=>row.classList.toggle('changed',!same(values[p.name],p.initial));
 const describe=node=>{if(hint)node.setAttribute('aria-describedby',hint.id);return node};
 const limit=v=>round(Math.min(p.max??Infinity,Math.max(p.min??-Infinity,v))),valid=v=>Number.isFinite(v)&&v>=(p.min??-Infinity)&&v<=(p.max??Infinity);
 const box=(get,set)=>{const input=el('input',{type:'number',step:p.step??'any'});if(p.min!=null)input.min=p.min;if(p.max!=null)input.max=p.max;
  input.oninput=()=>{const v=input.valueAsNumber;if(valid(v))set(round(v))};input.onchange=()=>{const v=input.valueAsNumber;set(Number.isFinite(v)?limit(v):get());input.value=get()};return input};
 if(p.options){const list=p.options.some(o=>same(o.value,p.initial))?p.options:[{name:String(p.initial),value:p.initial},...p.options],input=describe(el('select',{id},...list.map((o,i)=>el('option',{value:i,textContent:o.name}))));input.onchange=()=>put(list[input.value].value);show=()=>{input.value=Math.max(0,list.findIndex(o=>same(o.value,values[p.name])))};top.append(label,reset,input);row.append(top)}
 else if(p.type==='boolean'){const input=describe(el('button',{type:'button',id,className:'outputswitch'},el('span',{className:'switchthumb'})));input.setAttribute('role','switch');input.setAttribute('aria-label',name);input.onclick=()=>{put(!values[p.name]);show()};show=()=>input.setAttribute('aria-checked',String(values[p.name]));top.append(label,reset,input);row.append(top)}
 else if(p.kind==='color'){const input=describe(el('input',{type:'color',id})),code=el('output',{htmlFor:id});input.oninput=()=>{put(input.value.toUpperCase());code.textContent=values[p.name]};show=()=>{input.value=values[p.name].toLowerCase();code.textContent=values[p.name].toUpperCase()};top.append(label,reset,code,input);row.append(top)}
 else if(p.kind==='font'&&tool.fonts.length){const input=describe(el('select',{id})),known=tool.fonts.some(f=>f.value===p.initial);if(!known)input.append(el('option',{value:p.initial,textContent:p.initial.replace(':style=',' ')}));for(const [thai,name] of [[true,'Thai and Latin letters'],[false,'Latin letters only']]){const group=el('optgroup',{label:name},...tool.fonts.filter(f=>f.thai===thai).map(f=>el('option',{value:f.value,textContent:f.family+(f.style==='Regular'?'':' '+f.style)})));if(group.children.length)input.append(group)}
  input.onchange=()=>put(input.value);show=()=>{input.value=values[p.name]};top.append(label,reset,input);row.append(top)}
 else if(p.type==='string'){const input=describe(el('input',{type:'text',id,maxLength:p.max_length||500}));input.oninput=()=>put(input.value);show=()=>{input.value=values[p.name]};top.append(label,reset);row.append(top,input)}
 else if(p.type==='vector'){const inputs=p.initial.map((_,i)=>{const input=box(()=>values[p.name][i],v=>put(values[p.name].map((old,n)=>n===i?v:old)));input.setAttribute('aria-label',name+' '+(i+1));return describe(input)});inputs[0].id=id;show=()=>inputs.forEach((input,i)=>{input.value=values[p.name][i]});top.append(label,reset);row.append(top,el('div',{className:'many'},...inputs))}
 else{const input=describe(box(()=>values[p.name],v=>{put(v);if(slider)slider.value=v}));input.id=id;const slider=p.min!=null&&p.max!=null&&p.max>p.min?el('input',{type:'range',min:p.min,max:p.max,step:p.step??(Number.isInteger(p.min)&&Number.isInteger(p.max)&&Number.isInteger(p.initial)?1:(p.max-p.min)/100)}):null;
  show=()=>{input.value=values[p.name];if(slider)slider.value=values[p.name]};top.append(label,reset,input);row.append(top);
  if(slider){slider.setAttribute('aria-label',name);slider.oninput=()=>{const v=round(slider.valueAsNumber);input.value=v;put(v)};row.append(slider,el('div',{className:'ends'},el('span',{textContent:p.min}),el('span',{textContent:p.max})))}}
 if(hint)row.append(hint);const refresh=()=>{show();mark()};reset.onclick=()=>{put(copy(p.initial));refresh()};controls.push(refresh);refresh();return row}
function renderForm(){
 const form=$id('tlForm');form.replaceChildren();controls=[];if(tool.description)form.append(el('p',{className:'tlabout',textContent:tool.description}));
 form.append(el('p',{className:'tlabout',id:'tlNotes',hidden:true}));
 const groups=new Map();for(const p of tool.parameters){const g=p.group||'Settings';if(!groups.has(g))groups.set(g,[]);groups.get(g).push(p)}
 for(const [name,rows] of groups){const d=el('details',{open:true},el('summary',{textContent:name}),...rows.map(setting));form.append(d)}
 if(!tool.parameters.length)form.append(el('p',{className:'tlabout',textContent:'This file has no settings to change.'}));
 else{const all=el('button',{type:'button',textContent:'Reset all settings'});all.style.margin='14px';all.onclick=()=>{values=Object.fromEntries(tool.parameters.map(p=>[p.name,copy(p.initial)]));controls.forEach(f=>f());changed()};form.append(all)}}

// ---- model ----
function status(error=''){const ok=result&&!stale&&!error;$id('tlBusy').hidden=!stale||Boolean(error);$id('tlError').hidden=!error;$id('tlError').textContent=error;$id('tlStage').classList.toggle('bad',Boolean(error));$id('tlDownload').disabled=$id('tlSlice').disabled=!ok||leaving;$id('tlDownload').textContent=result?.colored?'Download 3MF':'Download STL';$id('tlSlice').textContent=leaving?'Opening…':'Open in slicer';
 $id('tlSize').textContent=ok?result.size.map(v=>+v.toFixed(1)).join(' × ')+' mm':'';const notes=ok?result.notes||[]:[];if(!stale&&$id('tlNotes')){$id('tlNotes').hidden=!notes.length;$id('tlNotes').textContent=notes.join('\n')}}
function changed(){try{localStorage.setItem(draft(),JSON.stringify(values))}catch{}stale=true;status();clearTimeout(timer);timer=setTimeout(update,180)}
async function update(){
 if(running){again=true;return}running=true;const run=epoch,id=tool.id,asked=copy(values);let problem='';
 try{const made=await api('/api/tools',{action:'render',tool:id,values:asked});if(run!==epoch)return;
  if(made.key!==shown){const response=await fetch('/api/tools/mesh?id='+id+'&key='+made.key);if(!response.ok)throw Error('Could not load the 3D view');const data=await response.arrayBuffer();if(run!==epoch)return;draw(made,data);shown=made.key}result=made}
 catch(e){problem=e.message}
 finally{running=false;if(run===epoch){if(again||!same(asked,values)){again=false;status();update()}else{stale=false;status(problem)}}else if(active&&tool){again=false;update()}}}
function draw(made,data){
 if(!view){view=window.createModelViewer($id('tlCanvas'));view.mode='view'} // turning and zooming only; nothing on this plate moves
 const [w,d,h]=made.size,need=Math.max(w,d,h*1.15)*1.3+20;if(need>bedSize||need<bedSize*.5)bedSize=Math.ceil(need/20)*20;
 view.colorOf=c=>made.colors[c-1]||COLOR;view.lift=Math.min(h*.3,bedSize*.3);view.side=h/2;view.load({objects:[{id:0,parts:made.parts.map(p=>({subtype:'normal_part',...p}))}]},data);
 view.setScene({x:-bedSize/2,y:-bedSize/2,width:bedSize,depth:bedSize,height:Math.max(400,h*2),exclude:[]},[{n:0,id:0,matrix:[[1,0,0],[0,1,0],[0,0,1]],x:0,y:0}],null)}
function download(){if(!result||stale)return;const a=el('a',{href:'/api/tools/'+(result.colored?'colored':'download')+'?id='+tool.id+'&key='+result.key});document.body.append(a);a.click();a.remove()}
async function openSlicer(){
 if(!result||stale||leaving)return;const run=epoch;leaving=true;status();
 try{const made=await api('/api/tools',{action:'slice',tool:tool.id,values});leaving=false;if(run===epoch)location.hash='slice='+made.project;else toast('Your model is ready on the Slice page.')}
 catch(e){leaving=false;if(run===epoch)status(e.message)}}

async function openTool(id){
 const run=epoch;$id('tlTitle').textContent='';$id('tlForm').replaceChildren(el('p',{className:'tlabout',textContent:'Loading…'}));stale=true;status();
 try{const data=await api('/api/tools/item?id='+id);if(run!==epoch)return;tool=data}catch(e){if(run===epoch){$id('tlForm').replaceChildren();stale=false;status(e.message)}return}
 $id('tlTitle').textContent=tool.title;values=Object.fromEntries(tool.parameters.map(p=>[p.name,copy(p.initial)]));
 try{const old=JSON.parse(localStorage.getItem(draft()))||{};for(const p of tool.parameters)if(typeof old[p.name]===typeof p.initial&&Array.isArray(old[p.name])===Array.isArray(p.initial))values[p.name]=old[p.name]}catch{}
 renderForm();fit();update()}

window.showTools=()=>{
 closeSidebar();homeActive=false;settingsActive=true; // true: coming back to this tab must not restart a printer's status and camera
 ++homeEpoch;++pollGeneration;clearTimeout(homeTimer);releaseHomeCameras();if(statusStream)statusStream.close();statusStream=null;streamConnected=false;$id('video').removeAttribute('src');
 for(const id of ['homeView','detailView','settingsView','libraryView','error'])$id(id).hidden=true;$id('toolsView').hidden=false;text('connection','Tools');$id('connection').classList.remove('offline');
 for(const link of document.querySelectorAll('#sidebarNav a')){if(link.id==='sidebarTools')link.setAttribute('aria-current','page');else link.removeAttribute('aria-current')}
 build();active=true;++epoch;clearTimeout(timer);tool=null;result=null;shown='';again=false;leaving=false;const id=/^#tool=([0-9a-f]{32})$/.exec(location.hash)?.[1];
 document.body.classList.toggle('tooling',Boolean(id));$id('tlEditor').hidden=!id;$id('tlList').hidden=Boolean(id);window.scrollTo({top:0});if(id){view?.clear();if(view)view.mode='view';bedSize=0;openTool(id)}else loadList()};
window.hideTools=()=>{if(!active)return;active=false;++epoch;clearTimeout(timer);tool=null;document.body.classList.remove('tooling');$id('toolsView').hidden=true;if($id('tlRemove').open)$id('tlRemove').close()};
window.toolsState=()=>({values,result,stale,tool:tool?.id});
if(location.hash.startsWith('#tool')&&printerList.length)showTools();
})();
