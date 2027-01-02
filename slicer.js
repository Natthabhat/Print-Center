/* Slice page, laid out like OrcaSlicer: arrange models on the plate, map their colours to the printer's spools,
   change any print setting, slice with OrcaSlicer on the server, then preview and print. */
(()=>{
const LIMIT=200*1024*1024,MAX_ITEMS=100,MAX_SHEETS=36,ACCEPT='.stl,.obj,.step,.stp,.3mf';
const FEATURE_COLORS=['#ff7a33','#ffe14d','#1f3bff','#b03029','#9654cc','#f04040','#665cc7','#4d80ba','#ffffff','#00876e','#0a6b52','#00ff00','#008000','#b3e3ab','#ff8c69','#9aa0a6'];
const PART_COLORS={negative_part:'#8b8b95',modifier_part:'#e0a100',support_blocker:'#e5484d',support_enforcer:'#3e8bff'},NEUTRAL='#9aa4b2',DRAFT='slicerDraft',TOWER='tower';
const SOLID=new Set(['rectilinear','alignedrectilinear','concentric','hilbertcurve','archimedeanchords','octagramspiral']);
const $id=id=>document.getElementById(id);
let built=false,active=false,view=null,epoch=0,project=null,model=null,options=null,page=null,ui=null,busyJob=false,sliced='',meshSeq=0,previewSeq=0,preview=null,mode='model',uploading=false,projectState=null;
let tool='',selected=new Set(),scope='global',processForm=null,filamentForm=null,editingSlot=null,menuItem=null;
let past=[],future=[],lastSnapshot='';

const ICONS={supports:'M3 5h18v4H3zM6 9v10M12 9v10M18 9v10M3 19h18',seam:'M6 4h12v16H6zM12 6.500v2M12 11v2M12 15.500v2',shape:'M4 8.500l6-3 6 3v7l-6 3-6-3zM4 8.500l6 3 6-3M10 11.500v7M19 3v6M16 6h6',cut:'M3 12h18M6 4h12v5H6zM6 15h12v5H6z',boolean:'M9 4a6 6 0 1 0 0 12 6 6 0 1 0 0-12zM15 8a6 6 0 1 0 0 12 6 6 0 1 0 0-12z',text:'M5 7V4h14v3M12 4v16M9 20h6',svg:'M4 17c3-12 7 6 10-5 1.500-5 4-5 6-3M3 20h3v-3H3zM18 11h3V8h-3z',measure:'M3 16L16 3l5 5L8 21zM7 12l2 2M10 9l3 3M13 6l2 2',more:'M5 10.800a1.200 1.200 0 1 0 .01 0zM12 10.800a1.200 1.200 0 1 0 .01 0zM19 10.800a1.200 1.200 0 1 0 .01 0z',remove_x:'M6 6l12 12M18 6L6 18',shape_cube:'M4 8l8-4 8 4v8l-8 4-8-4zM4 8l8 4 8-4M12 12v8',shape_cylinder:'M5 6c0-3 14-3 14 0s-14 3-14 0zM5 6v12c0 3 14 3 14 0V6',shape_sphere:'M12 4a8 8 0 1 0 0 16 8 8 0 1 0 0-16zM4 12c2 3.500 14 3.500 16 0',shape_cone:'M12 3L5 18c0 3 14 3 14 0zM5 18c0-2.500 14-2.500 14 0',shape_disc:'M3 11c0-4 18-4 18 0s-18 4-18 0zM3 11v3c0 4 18 4 18 0v-3',shape_torus:'M3 12c0-7 18-7 18 0s-18 7-18 0zM8.500 11.500c1 2 6 2 7 0M9.500 12.300c1-1.300 4-1.300 5 0',shape_prism:'M8 3h8l4 4-4 4H8L4 7zM4 7v10l4 4h8l4-4V7M8 11v10M16 11v10',star:'M12 4l2.5 5.1 5.6.8-4 4 .9 5.6-5-2.7-5 2.7.9-5.6-4-4 5.6-.8z',plus:'M12 5v14M5 12h14',add:'M4 7l8-4 8 4v10l-8 4-8-4zM12 8v8M8 12h8',arrange:'M4 4h7v7H4zM14 4h6v4h-6zM14 11h6v9h-6zM4 14h7v6H4z',move:'M12 3v18M3 12h18M12 3l-3 3M12 3l3 3M12 21l-3-3M12 21l3-3M3 12l3-3M3 12l3 3M21 12l-3-3M21 12l-3 3',rotate:'M20 12a8 8 0 1 1-2.6-5.9M20 3v5h-5',scale:'M4 20V11M4 20h9M4 20l7-7M20 4v9M20 4h-9M20 4l-7 7',remove:'M5 6l14 12M19 6L5 18',lock:'M5 11h14v9H5zM8 11V8a4 4 0 0 1 8 0v3',unlock:'M5 11h14v9H5zM8 11V7a4 4 0 0 1 7.7-1.5',sliders:'M3 8h4M11 8h10M7 5.5h4v5H7zM3 16h10M17 16h4M13 13.5h4v5h-4z',front:'M4 4h16M12 21V8M5 14l7-7 7 7',lay:'M3 20h18M6 16l4-11 8 3-4 8z',orient:'M13 2.5l8 6.5-8 6.5-8-6.5zM10.7 11.5l2.3-5 2.3 5M11.5 10h3M3 13.5v4h4M3.2 17.3l3.3-3.3M4 21h17',brush:'M20 4l-9.5 8.5M9 12.5l3 3c0 3-3 4.5-8 4.5 1.8-1 1.2-3 1.8-4.8A3 3 0 0 1 9 12.5z',clone:'M8 8h12v12H8zM16 8V4H4v12h4',trash:'M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13M10 11v5M14 11v5',undo:'M8 5L4 9l4 4M4 9h10a6 6 0 0 1 0 12h-3',redo:'M16 5l4 4-4 4M20 9H10a6 6 0 0 0 0 12h3',pencil:'M4 20l1-5L16 4l4 4L9 19zM14 6l4 4',reset:'M4 12a8 8 0 1 0 2.6-5.9M4 3v5h5',save:'M5 4h11l3 3v13H5zM8 4v5h7V4M8 20v-6h8v6',down:'M6 9l6 6 6-6',right:'M9 6l6 6-6 6',eraser:'M9 19l-5-5L14 4l6 6-9 9zM9 9l6 6M9 19h11',keyboard:'M3 6h18v12H3zM7 10h.01M10.5 10h.01M14 10h.01M17 10h.01M8 14h8',paint_circle:'M12 4a8 8 0 1 0 0 16 8 8 0 1 0 0-16z',paint_sphere:'M12 4a8 8 0 1 0 0 16 8 8 0 1 0 0-16zM4 12c2 3.5 14 3.5 16 0M8 8.5c.6-1 1.6-1.7 2.8-2',paint_triangle:'M4 4h16v16H4zM4 4l16 16M4 9l11 11M4 14l6 6',paint_height:'M4 5h16M4 9.7h16M4 14.4h16M4 19h16',paint_fill:'M4.5 12L12 4.500l7 7-7.500 7.500zM9 7.500L6.500 5M4.500 12h14M20.500 15.500c1.300 2 1.300 3.500 0 3.500s-1.300-1.500 0-3.500',paint_gap:'M4 4h16v16H4zM4 10l7 2 3-8M20 13l-9-1-2 8M10 9.500l3 1.500-3 2z'};
const icon=name=>{const s=document.createElementNS('http://www.w3.org/2000/svg','svg');s.setAttribute('viewBox','0 0 24 24');s.setAttribute('aria-hidden','true');s.setAttribute('class','slicon');const p=document.createElementNS('http://www.w3.org/2000/svg','path');p.setAttribute('d',ICONS[name]);s.append(p);return s};

const css=`
/* OrcaSlicer's own colours, on this page only. */
body.slicing{background:#eceef0}#slicerView,body.slicing>.slspools{--accent:#00796b;--accent-fill:#00796b;--accent-strong:#00594f;--accent-soft:#00796b;--accent-tint:#dff2ef;--stage:#e7e7e7;--stageink:#50545a}
:root[data-theme=dark] body.slicing{background:#242428}:root[data-theme=dark] :is(#slicerView,body.slicing>.slspools){--accent:#26a69a;--accent-fill:#00796b;--accent-strong:#009688;--accent-soft:#8fd6ce;--accent-tint:#12413c;--bg:#242428;--panel:#2d2d31;--edge:#4a4a51;--ink:#efeff0;--muted:#b6b6bc;--c141414:#38383e;--c151515:#38383e;--c2e2e2e:#3e3e45;--c2f2f2f:#414148;--c3e3e3e:#4c4c55;--c555555:#6e6e76;--stage:#54545a;--stageink:#e4e4e8}#slicerView{color:var(--ink)}
body.slicing .wrap{max-width:none;padding:14px 14px 12px}/* No page header here: only the menu button stays on small screens, where the sidebar is closed. */
body.slicing header{display:none}@media(max-width:900px){body.slicing header{display:block;position:absolute;border:0;padding:0!important;z-index:2}body.slicing header :is(.logo,h1,.headeractions,.printerbar){display:none}body.slicing #openSidebar{width:36px;height:36px}#slicerView .sltop{margin-top:0}#slicerView .sltop #slName{margin-left:46px;flex-basis:calc(100% - 46px);width:auto;height:36px}#slicerView .sltop:has(#slName[hidden]) .sltabs{margin-left:46px}}body.slicing .sltop{margin-top:0}
#slicerView{font-size:13px}:is(#slicerView,#printMapping) button{border-radius:8px;padding:7px 11px;font-size:13px}#slicerView select,#slicerView input:not([type=checkbox]):not([type=range]){padding:6px 8px;font-size:13px;border-radius:7px;box-sizing:border-box;min-width:0}
.slicon{width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round;display:block}
.sltop{display:flex;align-items:center;gap:10px;margin:10px 0}.sltop .spacer{flex:1}.sltabs{display:inline-flex;gap:2px}.sltabs button{background:none;border-color:transparent!important;font-weight:600;font-size:14px!important;padding:8px 14px!important;color:var(--muted)}.sltabs button[aria-selected=true]{color:var(--ink);background:var(--panel);box-shadow:inset 0 -2px var(--accent)}
.sltop #slName{width:210px;background:none;border-color:transparent}.sltop #slName:hover,.sltop #slName:focus{border-color:var(--edge)}#slicerView .slgo{padding:9px 20px;font-weight:600;font-size:14px}
.slwork{display:grid;grid-template-columns:384px minmax(0,1fr);gap:10px;height:calc(100dvh - var(--sltop,150px) - 12px);min-height:520px}
.slside{border:1px solid var(--edge);border-radius:12px;background:var(--panel);overflow-y:auto;overscroll-behavior:contain;min-height:0;scrollbar-width:thin}
.slpanel{border-bottom:1px solid var(--edge);padding:0 12px 12px}.slpanel>h2{display:flex;align-items:center;gap:8px;font-size:13px;font-weight:650;margin:0 -12px 10px;padding:8px 12px;background:var(--c141414);min-height:32px;box-sizing:border-box}.slpanel>h2 .spacer{flex:1}
.slpick{position:relative}#slicerView #slPrinter{width:100%;display:flex;align-items:center;gap:10px;text-align:left;padding:6px 10px;font-weight:600}#slPrinter .slicon{margin-left:auto;width:16px;height:16px;color:var(--muted)}.slpick .modelpicture{width:34px;height:38px;box-sizing:border-box;border:1px solid var(--edge)}.slpick .who{display:grid;gap:1px;min-width:0}.slpick .who small{color:var(--muted);font-weight:400;font-size:11px}
.slprinters{position:absolute;top:calc(100% + 4px);left:0;right:0;z-index:5;padding:4px;display:grid;gap:2px}.slprinters[hidden]{display:none}#slicerView .slprinters button{display:flex;align-items:center;gap:10px;text-align:left;padding:6px;background:none;border-color:transparent;font-weight:600}#slicerView .slprinters button:hover,#slicerView .slprinters button:focus-visible{background:var(--c2f2f2f)}#slicerView .slprinters button[aria-selected=true]{background:var(--accent-tint)}
.slrow{display:flex;align-items:center;gap:8px;margin-top:7px;min-width:0}.slrow>span:first-child{color:var(--muted);flex:0 0 82px}.slrow select,.slrow input{flex:1}.slspools.slfilmenu{padding:0;border:0;background:none;box-shadow:none;overflow:visible;max-height:none;min-width:0}.slspools.slfilmenu:popover-open{display:flex;align-items:flex-start;gap:4px}.slfilmenu .sllist{display:grid;gap:1px;padding:5px;box-sizing:border-box;width:236px;max-height:min(440px,calc(100dvh - 16px));overflow-y:auto;scrollbar-width:thin;background:var(--panel);border:1px solid var(--edge);border-radius:10px;box-shadow:0 8px 25px #0006}.slfilmenu .sllist[hidden]{display:none}.slspools.slfilmenu button.slback{position:sticky;top:-5px;z-index:1;background:var(--panel);border-radius:0;border-bottom-color:var(--edge)}.slgrouphead{display:flex;align-items:center;gap:8px;padding:7px 8px 3px;font-size:11.5px;color:var(--muted)}.slgrouphead:after{content:'';flex:1;height:1px;background:var(--edge)}.slfilmenu button.slspool[aria-expanded=true]{background:var(--c2f2f2f)}.slspools.slfilmenu .who{font-weight:400}.slfilmenu .now{color:var(--accent);font-size:11.5px;max-width:92px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.slfilmenu .more{color:var(--muted);font-size:16px;line-height:1}#slicerView .slspoolcell .slpick{flex:1;min-width:0;height:100%;display:flex;align-items:center;gap:4px;padding:0 4px 0 7px;border:0;border-radius:0;background:transparent;font-size:12.5px;font-weight:400;text-align:left}.slspoolcell .slpick span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.slspoolcell .slpick .slicon{width:13px;height:13px;flex:none}#slicerView .slspoolcell .slpick.other{color:var(--yellow)}#slPrintOther{margin:8px 0 0;color:var(--yellow);font-size:12.5px;line-height:1.45}#slProfiles{display:grid;grid-template-columns:1fr 1fr;gap:6px}.slspoolcell{display:flex;align-items:center;min-width:0;height:32px;box-sizing:border-box;border:1px solid var(--edge);border-radius:7px;background:var(--c151515);overflow:hidden}.slspoolcell:only-child{grid-column:1/-1}.slspoolcell.idle>*{opacity:.55}.slspoolcell:focus-within{border-color:var(--accent)}.slspoolcell .slbadge{height:100%;min-width:30px;border:0;border-right:1px solid var(--edge);border-radius:0}#slicerView .slspoolcell select{flex:1;min-width:0;width:0;height:100%;padding:0 2px 0 7px;border:0;border-radius:0;background:transparent;font-size:12.5px;text-overflow:ellipsis}#slicerView .slspoolcell select option{background:var(--panel)}#slicerView .slspoolcell .slib{padding:0;width:26px;height:100%;border:0;border-radius:0}#slicerView .slspoolcell .slib .slicon{width:14px;height:14px}
#slicerView .slib{padding:5px;display:inline-grid;place-items:center;background:none;border-color:transparent;color:var(--muted);flex:none}#slicerView .slib:hover:not(:disabled){background:var(--c2f2f2f);color:var(--ink)}#slicerView .slib .slicon{width:16px;height:16px}.slib.changed{color:var(--orange)!important}
.slbadge{min-width:30px;height:26px;border-radius:6px;border:1px solid var(--c555555);display:inline-grid;place-items:center;font-size:11.5px;font-weight:700;padding:0 4px;flex:none;box-sizing:border-box}
.sldot{width:14px;height:14px;border-radius:4px;border:1px solid var(--c555555);display:inline-block;flex:none}
.slseg{display:inline-flex;border:1px solid var(--edge);border-radius:8px;overflow:hidden}#slicerView .slseg button{border:0;border-radius:0;padding:5px 11px;font-size:12px}#slicerView .slseg button[aria-pressed=true]{background:var(--accent-fill);color:var(--on-accent)}
.slswitch{display:inline-flex;align-items:center;gap:6px;font-weight:500;font-size:12px;cursor:pointer}
.slformtabs{display:flex;flex-wrap:wrap;gap:0;margin:10px -12px 0;padding:0 7px;border-bottom:1px solid var(--edge);position:sticky;top:0;background:var(--panel);z-index:2}#slicerView .slformtabs button,.slfilament .slformtabs button{background:none;border:0;border-bottom:2px solid transparent;border-radius:0;padding:8px 4.5px;font-size:12px;color:var(--muted);position:relative}#slicerView .slformtabs button[aria-selected=true],.slfilament .slformtabs button[aria-selected=true]{color:var(--ink);border-bottom-color:var(--accent);font-weight:600}.slformtabs i{position:absolute;top:5px;right:-1px;width:5px;height:5px;border-radius:50%;background:var(--orange)}
.slgroup h3{font-size:12.5px;margin:14px 0 4px;padding-bottom:4px;border-bottom:1px solid var(--edge);font-weight:650}
.slset{display:grid;grid-template-columns:minmax(0,1fr) 22px 150px;align-items:center;gap:4px;min-height:33px}.slset>.label{overflow-wrap:anywhere;line-height:1.25;cursor:help;padding:3px 0}.slset.changed>.label{color:var(--orange)}.slset>.fields{display:flex;flex-direction:column;gap:4px;align-items:stretch;padding:2px 0}.slset .field{display:flex;align-items:center;gap:5px;min-width:0}.slset .field small{color:var(--muted);flex:none;font-size:11px;max-width:62px;line-height:1.1}.slset .field input:not([type=checkbox]),.slset .field select{flex:1;width:100%;min-width:0}.slset .field em{font-style:normal;color:var(--muted);font-size:11px;flex:0 0 auto}.slset .field input[type=checkbox]{width:17px;height:17px;accent-color:var(--accent);margin:0}.slset .field.off{opacity:.45}.slset .field.wide{display:block}
.sltip{grid-column:1/-1;margin:0 0 6px;padding:7px 9px;border-radius:7px;background:var(--c141414);color:var(--muted);font-size:12px;line-height:1.45;white-space:pre-line}
.slitem{display:flex;align-items:center;gap:7px;padding:5px 7px;margin:0 -7px;border-radius:7px;cursor:pointer}.slitem:hover{background:var(--c141414)}.slitem[aria-selected=true]{background:var(--accent-tint)}.slitem span.name{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.slitem.bad span.name{color:var(--bad)}.slitem small{color:var(--muted)}
.slstage{position:relative;border:1px solid var(--edge);border-radius:12px;overflow:hidden;background:var(--stage);min-height:0}.slstage canvas{position:absolute;inset:0;margin:0;width:100%;height:100%;touch-action:none;display:block;outline:none}.slstage canvas.laying{cursor:crosshair}.slstage.over{outline:3px dashed var(--accent);outline-offset:-8px}
#slPresetRow .spacer{flex:1}#slicerView #slDefault[aria-pressed=true]{color:var(--accent)}#slDefault[aria-pressed=true] .slicon{fill:currentColor}.slsource{margin-top:8px}.slsource[hidden]{display:none}.slsource .slseg{max-width:100%}
.slfloat{position:absolute;background:var(--panel);border:1px solid var(--edge);border-radius:10px;box-shadow:0 4px 16px #0003;z-index:2}
.sltoolbar{top:10px;left:50%;transform:translateX(-50%);display:flex;gap:2px;padding:4px;max-width:calc(100% - 20px);overflow-x:auto;scrollbar-width:none;box-sizing:border-box}#slicerView .sltoolbar button{padding:7px;background:none;border-color:transparent;flex:none}#slicerView .sltoolbar :is(#slUndo,#slRedo){position:sticky;right:-4px;background:var(--panel);z-index:1;opacity:1}#slicerView .sltoolbar #slUndo{right:30px}#slicerView .sltoolbar.tight #slUndo{right:24px}.sltoolbar :is(#slUndo,#slRedo):disabled .slicon{opacity:.35}#slicerView .sltoolbar.tight{gap:1px}#slicerView .sltoolbar.tight button{padding:5px}.sltoolbar.tight hr{margin:4px 1px}#slicerView .sltoolbar button:hover:not(:disabled){background:var(--c2f2f2f)}#slicerView .sltoolbar button[aria-pressed=true]:is(*,:hover){background:var(--accent-fill);color:var(--on-accent)}.sltoolbar button:disabled{opacity:.35}.sltoolbar hr{border:0;border-left:1px solid var(--edge);margin:4px 3px;flex:none}
.slgizmo{top:62px;left:10px;padding:10px 12px;display:grid;gap:7px;max-width:calc(100% - 20px);box-sizing:border-box}.slgizmo .line{display:flex;gap:6px;align-items:center}.slgizmo .line b{width:14px;text-align:center}.slgizmo input:not([type=checkbox]){width:78px}.slgizmo em{font-style:normal;color:var(--muted);width:20px;font-size:12px}.slgizmo p{margin:0;color:var(--muted);max-width:270px;line-height:1.4}.slgizmo .trio{display:grid;grid-template-columns:58px repeat(3,62px) 22px;gap:6px;align-items:center}.slgizmo .trio>span{color:var(--muted)}.slgizmo .trio b{text-align:center}.slgizmo .trio input[type=text]{width:100%;min-width:0;margin:0;box-sizing:border-box}.slmake .trio{grid-template-columns:78px repeat(3,minmax(0,1fr)) 16px}.slmake .after{display:grid;gap:5px}.slmake .after i{width:11px;height:11px;border-radius:3px;flex:none}
.slmenucolors{display:flex;align-items:center;gap:3px;padding:5px 10px 7px;border-bottom:1px solid var(--edge);margin-bottom:3px}.slmenucolors span:first-child{margin-right:6px}#slicerView .slmenu .slmenucolors button{padding:2px;line-height:0}
#slicerView .slswatch{padding:0;border:0;background:none;line-height:0;border-radius:6px;flex:none}#slicerView .slswatch:hover,#slicerView .slswatch[aria-expanded=true]{outline:2px solid var(--accent)}.slswatch .slbadge{height:22px;min-width:28px}
.slpaint{width:284px}.slgizmo.slpaint{gap:9px;grid-template-columns:minmax(0,1fr)}.slpaint h3{margin:0;font-size:12.5px;font-weight:600}.slpaint :is(.spools,.tools,.remap){display:flex;flex-wrap:wrap;gap:4px}.slpaint .remap[hidden]{display:none}#slicerView .slpaint .spools button{padding:2px;border:2px solid transparent;background:none;line-height:0;border-radius:9px}#slicerView .slpaint .spools button[aria-pressed=true]{border-color:var(--accent)}#slicerView .slpaint .spools .rub{padding:5px;margin-left:auto;color:var(--muted)}#slicerView .slpaint .rub[aria-pressed=true]{background:var(--accent-tint);color:var(--ink)}
.slpaint .tools{justify-content:space-between}#slicerView .slpaint .tools button{padding:6px;border:1px solid transparent;background:none;border-radius:7px}#slicerView .slpaint .tools button:hover{background:var(--c2f2f2f)}#slicerView .slpaint .tools button[aria-pressed=true]{background:var(--accent-tint);border-color:var(--accent);color:var(--accent)}.slpaint .tools .slicon{width:21px;height:21px}#slicerView .slpaint .fold{display:flex;align-items:center;gap:5px;justify-self:start;padding:2px 4px 2px 0;border:0;background:none;font-size:12.5px}.slpaint .fold .slicon{width:14px;height:14px;transition:transform .15s}.slpaint .fold[aria-expanded=true] .slicon{transform:rotate(90deg)}#slicerView .slpaint .remap button{display:flex;align-items:center;gap:3px;padding:2px 5px 2px 2px;border:1px solid var(--edge);border-radius:8px}.slpaint .remap .slicon{width:12px;height:12px}
.slpaint .acts{display:flex;gap:4px}#slicerView .slpaint .acts button{flex:1;display:flex;align-items:center;justify-content:center;gap:6px;padding:6px 4px;border:1px solid var(--edge);background:none;font-size:12.5px}#slicerView .slpaint .acts button[aria-pressed=true]{background:var(--accent-tint);border-color:var(--accent);color:var(--ink)}.slpaint .acts i{width:11px;height:11px;border-radius:50%;box-shadow:0 0 0 1px var(--edge)}.slpaint .checks{display:flex;flex-wrap:wrap;gap:6px 16px}.slpaint .checks label{display:flex;align-items:center;gap:6px;cursor:pointer}.slpaint .line.wide>span:first-child{width:78px;line-height:1.25}.slpaint .over{border-top:1px solid var(--edge);padding-top:9px}.slpaint .warn{display:flex;align-items:center;gap:8px}#slicerView .slpaint .warn button{flex:none;padding:5px 9px;font-size:12px}.slmarkrow{margin-left:18px;color:var(--muted);font-size:12px}.slmarkrow .slicon{width:15px;height:15px;flex:none}.slpaint .tools.few{justify-content:flex-start;gap:12px}.slgizmo.slpaint input[type=range]{flex:1;width:auto;min-width:0;padding:0;accent-color:var(--accent)}.slgizmo.slpaint .line input[type=text]{width:50px;flex:none;text-align:right}.slpaint .line>span:first-child{width:40px;color:var(--muted)}.slgizmo.slpaint em{width:26px}.slpaint dl{display:grid;grid-template-columns:auto 1fr;gap:4px 14px;margin:0;font-size:12px}.slpaint dt{color:var(--muted)}.slpaint dd{margin:0;text-align:right}.slpaint .foot{display:flex;align-items:center;gap:6px;border-top:1px solid var(--edge);padding-top:9px}.slpaint .foot .spacer{flex:1}#slicerView .slpaint .foot button:not(.slib){padding:6px 9px;font-size:12.5px}#slicerView .slpaint .foot .slib[aria-pressed=true]{background:var(--accent-tint);color:var(--accent)}
.slgizmo.slmake{width:292px;gap:8px;grid-template-columns:minmax(0,1fr);max-height:calc(100% - 130px);overflow-y:auto}.slmake .slhead{display:flex;align-items:center}.slmake h3{margin:0;flex:1;font-size:13px;font-weight:600}
.slmake .line>span:first-child{width:84px;flex:none;color:var(--muted)}.slmake .line>select{flex:1;min-width:0}.slgizmo.slmake em{width:24px;flex:none}.slgizmo.slmake input[type=range]{flex:1;width:auto;min-width:0;padding:0;accent-color:var(--accent)}.slgizmo.slmake .line input[type=text]{width:62px;flex:none;text-align:right;margin-left:auto}.slgizmo.slmake input[type=range]+input{margin-left:0}.slmake textarea{width:100%;box-sizing:border-box;resize:vertical;font:inherit;padding:6px 8px;border-radius:7px}
.slmake .slseg{display:flex;width:100%}#slicerView .slmake .slseg button{flex:1;padding:6px 4px}.slmake .line .slseg{flex:1;width:auto}
.slkinds{display:grid;grid-template-columns:repeat(4,1fr);gap:4px}#slicerView .slkinds button{display:grid;justify-items:center;gap:3px;padding:7px 2px;border:1px solid transparent;background:none}#slicerView .slkinds button:hover{background:var(--c2f2f2f)}#slicerView .slkinds button[aria-pressed=true]{background:var(--accent-tint);border-color:var(--accent)}.slkinds .slicon{width:22px;height:22px}.slkinds small{font-size:11px}
.slmake .slab{display:grid;grid-template-columns:auto minmax(0,1fr);gap:4px 9px}.slmake .slab span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.slmake dl{display:grid;grid-template-columns:auto 1fr;gap:4px 12px;margin:0}.slmake dt{color:var(--muted)}.slmake dd{margin:0;text-align:right}.slmake details{display:grid}.slmake summary{cursor:pointer;color:var(--muted);padding:2px 0}.slmake details .line{margin-top:7px}
.slmake .spools{display:flex;flex-wrap:wrap;gap:4px;flex:1}#slicerView .slmake .spools button{padding:2px 4px;border:2px solid transparent;background:none;border-radius:9px;min-height:26px}#slicerView .slmake .spools button[aria-pressed=true]{border-color:var(--accent)}.slmake .spools .slbadge{height:22px;min-width:28px}
.slpart{margin-left:10px}.sltype{width:10px;height:10px;border-radius:3px;flex:none;box-shadow:0 0 0 1px var(--edge)}.slpartbox{display:flex;align-items:center;gap:6px;margin:2px 0 6px 20px}.slpartbox select{flex:1;min-width:0}.slmenuplates{flex-wrap:wrap;max-width:330px;border:0;margin:0}.slmenuplates span:first-child{flex:none}#slicerView .slmenu .slmirror button{line-height:1.3;padding:4px 9px;border:1px solid var(--edge)}
@media(max-width:980px){.slgizmo.slmake{width:auto;max-height:46vh;z-index:3;background:var(--panel)}}
.slaxisX{color:#e5484d}.slaxisY{color:#30a46c}.slaxisZ{color:#3e8bff}
.slviews{left:10px;bottom:10px;display:flex;padding:3px;gap:2px}#slicerView .slviews button{padding:5px 9px;background:none;border-color:transparent;font-size:12px}
.slsheets{right:10px;bottom:10px;display:flex;align-items:center;gap:3px;padding:3px 4px 3px 11px;max-width:calc(100% - 250px);box-sizing:border-box}.slsheets[hidden]{display:none}.slsheets>span{color:var(--muted);font-size:12px;margin-right:4px;flex:none}.slsheets .tabs{display:flex;gap:2px;overflow-x:auto;scrollbar-width:none;min-width:0}#slicerView .slsheets .tabs button{padding:5px 8px;min-width:30px;max-width:130px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:none;background:none;border-color:transparent;font-size:12px;font-weight:600}#slicerView .slsheets .tabs button:hover{background:var(--c2f2f2f)}#slicerView .slsheets .tabs button.empty{color:var(--muted);font-weight:400}#slicerView .slsheets .tabs button[aria-pressed=true]{background:var(--accent-fill);color:var(--on-accent)}.slstage.sheets .slinfo{bottom:58px;left:12px}.slstage.sheets :is(#slProgress,#slError){bottom:100px}.previewing .slsheets{right:52px}.previewing .sheets .slresult{max-height:calc(100% - 66px)}
#slicerView #slSheetName{position:absolute;z-index:3;width:190px;max-width:calc(100% - 16px);font-size:14px;font-weight:600;border-color:var(--accent)}.slinfo{position:absolute;right:12px;bottom:12px;left:230px;text-align:right;margin:0;color:var(--stageink);font-size:12px;pointer-events:none;line-height:1.5}.slalerts{position:absolute;right:10px;top:62px;display:grid;gap:6px;justify-items:end;max-width:min(300px,calc(100% - 20px));z-index:1;pointer-events:none}.slalerts p{margin:0;padding:7px 10px;border-radius:8px;background:var(--yellow-tint);color:var(--yellow);border:1px solid var(--yellow-edge);font-size:12px;line-height:1.4}.slalerts p.bad{background:var(--bad-tint);color:var(--bad);border-color:var(--bad-edge)}
.sldrop{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;text-align:center;padding:20px;pointer-events:none}.sldrop>*{pointer-events:auto}.sldrop p{margin:0;color:var(--stageink);max-width:360px;line-height:1.5}
.slprogress{left:50%;bottom:52px;transform:translateX(-50%);padding:12px 14px;width:min(380px,calc(100% - 24px));box-sizing:border-box}.slprogress progress{width:100%;height:8px;accent-color:var(--accent);display:block;margin-bottom:8px}.slprogress div{display:flex;align-items:center;gap:10px}.slprogress span{flex:1;color:var(--muted)}
.slerror{color:var(--bad);line-height:1.45;margin:0;overflow-wrap:anywhere}#slError{left:50%;bottom:52px;transform:translateX(-50%);padding:10px 14px;width:max-content;max-width:min(460px,calc(100% - 24px));box-sizing:border-box;border-color:var(--bad-edge)}.slwarn{color:var(--yellow);font-size:12px;line-height:1.45;margin:8px 0 0;overflow-wrap:anywhere}
.slresult{right:52px;top:10px;width:252px;max-height:calc(100% - 20px);overflow-y:auto;padding:12px;box-sizing:border-box;scrollbar-width:thin}.slresult h2{font-size:13px;margin:0 0 8px}.sllegend{display:grid;gap:1px;margin:10px 0}.sllegend label{display:flex;align-items:center;gap:7px;padding:2px 0;cursor:pointer;font-size:12px}.sllegend label span:nth-of-type(2){flex:1}.sllegend input{margin:0;accent-color:var(--accent)}.sllegend small{color:var(--muted)}
.slstat{display:flex;justify-content:space-between;gap:8px;padding:3px 0}.slstat span:first-child{color:var(--muted)}.slused{display:flex;justify-content:space-between;gap:8px;padding:4px 0}.slused span:first-child{display:flex;gap:7px;align-items:center;min-width:0}.slused span:last-child{white-space:nowrap;color:var(--muted)}
.slactions{display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-top:10px}#slicerView .slactions button{padding:7px 6px}.slactions .wide{grid-column:1/-1}
.sllayers{right:8px;top:10px;bottom:10px;width:36px;display:flex;flex-direction:column;align-items:center;gap:6px;padding:8px 0;box-sizing:border-box}.sllayers input[type=range]{writing-mode:vertical-lr;direction:rtl;flex:1;min-height:0;width:20px;accent-color:var(--accent);padding:0;margin:0}.sllayers output{font-size:10.5px;text-align:center;line-height:1.25;font-weight:600}#slicerView .sllayers button{padding:3px 5px;font-size:11px}
.slmenu{position:fixed;z-index:30;padding:4px;display:grid;min-width:170px;max-width:calc(100vw - 16px);max-height:70vh;overflow:hidden auto;scrollbar-gutter:stable}.slmenu[hidden]{display:none}#slicerView .slmenu button{background:none;border-color:transparent;text-align:left;padding:7px 10px}#slicerView .slmenu button:hover{background:var(--c2f2f2f)}
.slstart{display:flex;flex-wrap:wrap;justify-content:center;gap:8px}
#slSheetDialog{width:min(460px,calc(100vw - 24px));max-width:none;box-sizing:border-box;padding:20px;font-size:13px}#slSheetDialog h2{margin:0;font-size:16px}#slSheetDialog .notice{margin:6px 0 12px}#slSheetDialog .slrow{display:flex;align-items:center;gap:12px;margin:0 0 10px}#slSheetDialog .slrow>span{flex:1}#slSheetDialog .slrow :is(input,select){flex:0 0 220px;width:220px;min-width:0;box-sizing:border-box}@media(max-width:480px){#slSheetDialog .slrow :is(input,select){flex-basis:165px;width:165px}}.slorder{display:flex;flex-wrap:wrap;gap:8px;justify-content:flex-end;margin-bottom:10px}.slorder:empty{display:none}.slorder>span{display:flex;align-items:center;gap:2px;padding:4px;border:1px solid var(--edge);border-radius:9px}#slSheetDialog .slorder button{padding:4px;border:0;background:none;line-height:0}.slorder button:first-child .slicon{transform:rotate(180deg)}#slSaveDialog{width:min(460px,calc(100vw - 24px));max-width:none;box-sizing:border-box;padding:20px;font-size:13px}#slSaveDialog h2{margin:0 0 10px;font-size:16px;overflow-wrap:anywhere}#slSaveText p{margin:0 0 10px;line-height:1.55;overflow-wrap:anywhere}#slSaveText .slwarn{margin:0 0 10px}#slSaveBar{width:100%;accent-color:var(--accent)}#slOpenDialog{width:min(560px,calc(100vw - 24px));max-width:none;box-sizing:border-box;padding:18px;font-size:13px}#slOpenDialog h2{margin:0;font-size:16px}#slOpenDialog h3{margin:18px 0 8px;font-size:13px}#slOpenDialog .notice{margin:6px 0 12px}#slOpenUpload{width:100%}.slfind{display:flex;gap:8px}.slfind input{flex:1}.slfind select{flex:0 1 170px}
#slOpenList{height:min(42vh,340px);overflow-y:auto;margin:10px -6px 0;padding:0 6px;scrollbar-width:thin}#slOpenList>p{color:var(--muted);line-height:1.5;margin:12px 2px}#slicerView .slfile{display:flex;align-items:center;gap:10px;width:100%;text-align:left;padding:6px;background:none;border-color:transparent}#slicerView .slfile:hover:not(:disabled),#slicerView .slfile:focus-visible{background:var(--c2f2f2f)}.slfile .thumb{width:44px;height:44px;border-radius:7px;background:var(--c141414);display:grid;place-items:center;flex:none;overflow:hidden;color:var(--muted)}.slfile img{width:100%;height:100%;object-fit:contain}.slfile .who{display:grid;gap:2px;min-width:0;flex:1}.slfile .who>*{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.slfile small{color:var(--muted);font-weight:400}#slOpenMore{width:100%;margin-top:6px}
:is(#slicerPrint,#printMapping){width:min(720px,calc(100vw - 24px));max-width:none;max-height:calc(100dvh - 24px);overflow-y:auto;box-sizing:border-box;padding:0 22px 20px;font-size:13px}.slsendhead{display:flex;align-items:center;justify-content:space-between;position:sticky;top:0;z-index:1;margin:0 -22px 16px;padding:11px 12px 11px 22px;background:var(--panel);border-bottom:1px solid var(--edge)}.slsendhead h2{margin:0;font-size:15px}:is(#slicerPrint,#printMapping) .slsendhead button,:is(#slicerPrint,#printMapping) .slsendname button{background:none;border-color:transparent;padding:5px 9px;color:var(--muted);display:inline-grid;place-items:center}:is(#slicerPrint,#printMapping) .slicon{width:16px;height:16px}
:is(#slicerPrint,#printMapping) h3{display:flex;align-items:center;gap:12px;font-size:13px;margin:18px 0 9px;color:var(--muted);font-weight:600}:is(#slicerPrint,#printMapping) h3:after{content:"";flex:1;border-top:1px solid var(--edge)}.slsendtop{display:grid;grid-template-columns:210px minmax(0,1fr);gap:22px;align-items:center}.slsendpic{aspect-ratio:1;display:grid;place-items:center;border-radius:10px;background:var(--c141414);overflow:hidden}.slsendpic img{width:100%;height:100%;object-fit:contain;min-width:0;min-height:0}.slsendpic img[hidden],:is(#slicerPrint,#printMapping) [hidden]{display:none}.slsendinfo{min-width:0}.slsendname{display:flex;align-items:center;gap:4px;min-height:34px}.slsendname b{font-size:17px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.slsendname input{flex:1;min-width:0}.slsendstats{display:flex;gap:26px;margin-top:6px}.slsendstats span{display:grid;gap:1px}.slsendstats b{font-size:15px}:is(#slicerPrint,#printMapping) small{color:var(--muted);font-weight:400}
.slsendprinter{display:flex;gap:8px;align-items:stretch}.slsendprinter .card{display:flex;align-items:center;gap:10px;border:1px solid var(--edge);border-radius:9px;padding:8px 10px;min-width:0}.slsendprinter .card:first-child{flex:1}.slsendprinter .card.plate{flex-direction:column;align-items:flex-start;justify-content:center;gap:1px}.slsendprinter .who{display:grid;gap:1px;min-width:0;flex:1;font-weight:600}.slsendprinter img,.slsendprinter .card>svg{width:36px;height:36px;object-fit:contain;border-radius:7px;flex:none}#slicerPrint button.card{text-align:left;color:var(--ink);font-size:13px;background:none}#slicerPrint button.card:disabled{opacity:1;cursor:default}#slicerPrint button.card:not(:disabled):hover,#slicerPrint button.card[aria-expanded=true]{border-color:var(--accent)}.slsendprinter .card>.slicon{width:16px;height:16px;color:var(--muted)}.slspools .modelpicture,.slspools .modelpicture img{width:34px;height:38px;object-fit:contain;box-sizing:border-box;border-radius:6px;flex:none}.slspools .who{display:grid;gap:1px;min-width:0;flex:1;font-weight:600}.slspools .who small{color:var(--muted);font-weight:400}.slspools .state{color:var(--yellow);font-size:12px;white-space:nowrap}.slspools .state.ok{color:var(--green,#30a46c)}.slsendprinter .state{color:var(--yellow);font-size:12px;white-space:nowrap}.slsendprinter .state.ok{color:var(--green,#30a46c)}:is(#slPrintRefresh,#fpRefresh){padding:0 10px;display:grid;place-items:center}
.sltiles{display:flex;flex-wrap:wrap;gap:10px;padding:12px;border-radius:10px;background:var(--c141414)}.sltilebox{display:grid;gap:4px;justify-items:center;width:78px}.sltilebox small{max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:11px}:is(#slicerPrint,#printMapping) .sltile{width:78px;padding:0;border:2px solid var(--edge);border-radius:8px;overflow:hidden;display:grid;background:var(--panel);box-sizing:border-box}:is(#slicerPrint,#printMapping) button.sltile:hover,:is(#slicerPrint,#printMapping) .sltile[aria-expanded=true]{border-color:var(--accent)}:is(#slicerPrint,#printMapping) button.sltile:disabled{opacity:1}.sltile .material{padding:4px 2px;font-size:12px;font-weight:600;text-align:center;border-bottom:1px solid var(--edge)}.sltile .from{display:flex;align-items:center;justify-content:center;gap:5px;padding:6px 0;color:var(--muted)}
.slspools{position:fixed;inset:auto;margin:0;padding:5px;box-sizing:border-box;min-width:190px;max-width:calc(100vw - 16px);max-height:min(320px,calc(100dvh - 16px));overflow-y:auto;background:var(--panel);color:var(--ink);border:1px solid var(--edge);border-radius:10px;box-shadow:0 8px 25px #0006;font-size:13px}.slspools:popover-open{display:grid;gap:2px}.slspools p{margin:0;padding:7px 8px;color:var(--muted);line-height:1.4}.slspools button.slspool{display:flex;align-items:center;gap:10px;width:100%;text-align:left;padding:6px 8px;background:none;border:1px solid transparent;border-radius:7px;font-size:13px;color:inherit}.slspools button.slspool:hover,.slspools button.slspool:focus-visible{background:var(--c2f2f2f)}.slspools button.slspool[aria-checked=true]{border-color:var(--accent);background:var(--accent-tint)}
.sloptions{display:grid;grid-template-columns:1fr 1fr;gap:10px 28px;margin:18px 0 4px;padding-top:16px;border-top:1px solid var(--edge)}.sloptions:empty{display:none}.sloption{display:flex;align-items:center;justify-content:space-between;gap:10px}.sloption>span{display:grid;gap:1px;min-width:0}.sloption .slseg{flex:none}:is(#slicerPrint,#printMapping) .slseg button{border:0;border-radius:0;padding:6px 13px;font-size:12.5px;background:none}:is(#slicerPrint,#printMapping) .slseg button[aria-pressed=true]{background:var(--accent-fill);color:var(--on-accent)}:is(#slPrintError,#fpError){margin-top:10px}:is(#slPrintError,#fpError).soft{color:var(--yellow)}:is(#slicerPrint,#printMapping) .slcheck{margin-top:16px}:is(#slicerPrint,#printMapping) .actions{justify-content:flex-end}
@media(max-width:600px){:is(#slicerPrint,#printMapping){padding:0 14px 16px}.slsendhead{margin:0 -14px 12px;padding-left:14px}.slsendtop{grid-template-columns:1fr;gap:10px}.slsendpic{aspect-ratio:auto;height:150px}.slsendprinter{flex-wrap:wrap}.slsendprinter .card:first-child{flex:1 1 200px}.slsendprinter .card.plate{flex:1 1 100%;flex-direction:row;justify-content:space-between;align-items:center}.sloptions{grid-template-columns:1fr}:is(#slicerPrint,#printMapping) .actions{display:grid;grid-template-columns:1fr 1fr}}

.slfilament{width:min(520px,calc(100vw - 24px));max-width:none;padding:18px;box-sizing:border-box;font-size:13px}.slfilament h2{margin:0;font-size:16px;display:flex;gap:9px;align-items:center}.slfilament .formbody{height:min(58vh,520px);overflow-y:auto;padding:0 12px;margin:0 -12px}.slfilament input:not([type=checkbox]),.slfilament select{padding:6px 8px;font-size:13px;border-radius:7px;box-sizing:border-box}
#slicerView .slsheets .tabs .thumb{display:none}
@media(min-width:981px){.slstage.many .slsheets{top:10px;right:10px;bottom:10px;width:108px;max-width:none;display:grid;align-items:stretch;grid-template:auto minmax(0,1fr) auto/repeat(3,1fr);gap:5px;padding:7px 6px 5px}.slstage.many .slsheets[hidden]{display:none}.slstage.many .slsheets>span{grid-column:1/-1;margin:0 2px;font-weight:600}.slstage.many .slsheets .tabs{grid-column:1/-1;flex-direction:column;gap:4px;overflow:hidden auto;scrollbar-width:thin;overscroll-behavior:contain;margin-right:-4px;padding-right:4px}.slstage.many .slsheets>.slib{justify-self:center}
#slicerView .many .slsheets .tabs button{width:100%;max-width:none;padding:3px 3px 5px;border:2px solid transparent;border-radius:9px;line-height:1.3}#slicerView .many .slsheets .tabs button[aria-pressed=true]{background:var(--accent-tint);border-color:var(--accent);color:var(--ink)}#slicerView .many .slsheets .tabs .thumb{display:block;width:100%;aspect-ratio:1;object-fit:contain;border-radius:6px;background:var(--stage);margin-bottom:4px}.many .slsheets .tabs .name{display:block;overflow:hidden;text-overflow:ellipsis}
.slstage.many .sltoolbar{left:calc(50% - 59px);max-width:calc(100% - 138px)}.slstage.many .slprogress{left:calc(50% - 59px);width:min(380px,calc(100% - 142px))}.slstage.many .slinfo{right:128px;left:230px;bottom:12px}.slstage.many :is(#slProgress,#slError){bottom:52px}.slstage.many .slalerts{right:128px}.slstage.many .sllayers{right:126px}.slstage.many .slresult{right:170px;max-height:calc(100% - 20px)}}
@media(max-width:980px){.slwork{display:flex;flex-direction:column;height:auto;min-height:0}.slstage{height:58vh;min-height:380px;order:0;overflow:visible;border-radius:12px}.slstage canvas{border-radius:12px}.slside{order:1;overflow:visible}.sltop{flex-wrap:wrap}.sltop #slName{order:-1;width:100%;flex:1 1 100%}.sltop .slgo{flex:1 1 40%}.slinfo{left:12px;bottom:52px}.slalerts{top:auto;bottom:84px}.slresult{position:static;width:auto;max-height:none;margin-top:calc(58vh + 10px)}.slwork.previewing .slstage{height:auto;min-height:0;background:none;border:0}.slwork.previewing .slstage canvas{height:58vh;background:var(--stage)}.slwork.previewing .sllayers{bottom:auto;height:calc(58vh - 20px)}.slwork.previewing .slviews{bottom:auto;top:calc(58vh - 48px)}.slwork.previewing .slinfo{display:none}.slstage .slsheets{right:auto;left:10px;bottom:56px;max-width:calc(100% - 20px)}.slstage.sheets .slinfo{bottom:102px}.slstage.sheets .slalerts{bottom:134px}.slwork.previewing .slsheets{bottom:auto;top:calc(58vh - 92px);max-width:calc(100% - 70px)}.previewing .sheets .slresult{max-height:none}.slwork.previewing .slside{display:none}.slformtabs{position:static;flex-wrap:nowrap;overflow-x:auto;scrollbar-width:none}.slformtabs button{flex:none}.slstage{margin-bottom:var(--gizmo,0px)}.slgizmo{top:calc(100% + 8px);left:0;right:0;max-width:none;padding:8px 10px}.slgizmo.slpaint{width:auto}}
#fpPlate{padding:3px 6px;font-size:13px;border-radius:7px}#printPlatePanel button{flex:none}
`;
const toolButton=(id,name,label)=>`<button type="button" id="${id}" title="${label}" aria-label="${label}" data-icon-name="${name}"></button>`;
const markup=`
<div class="sltop"><div class="sltabs" role="tablist"><button type="button" role="tab" id="slModel" aria-selected="true">Prepare</button><button type="button" role="tab" id="slLayers" aria-selected="false">Preview</button></div>
 <input id="slName" maxlength="120" aria-label="Project name" hidden><span class="spacer"></span><button id="slOpen" type="button">Open…</button><button id="slSaveFile" type="button" title="Save to the Model library (Ctrl+S)" hidden>Save</button><button id="slNew" type="button" title="Close this project" hidden>Close</button><button type="button" id="slGo" class="primary slgo">Slice plate</button><button type="button" id="slPrint" class="slgo">Print plate</button></div>
<div class="slwork" id="slWork">
 <aside class="slside" aria-label="Slicing settings">
  <section class="slpanel"><h2>Printer</h2><div class="slpick"><button type="button" id="slPrinter" aria-haspopup="listbox" aria-expanded="false" aria-controls="slPrinters"></button><div class="slfloat slprinters" id="slPrinters" role="listbox" aria-label="Printer" hidden></div></div><div class="slrow" id="slPlateField"><span>Plate type</span><select id="slPlate" aria-label="Plate type"></select></div><p class="slwarn" id="slPrinterNote" hidden></p></section>
  <section class="slpanel" id="slFilamentPanel" hidden><h2>Filament</h2><div id="slProfiles"></div></section>
  <section class="slpanel" id="slProcessPanel" hidden><h2>Process <span class="slseg" role="group" aria-label="Settings for"><button type="button" id="slGlobal" aria-pressed="true">Global</button><button type="button" id="slObjectsTab" aria-pressed="false">Objects</button></span><span class="spacer"></span><label class="slswitch"><input type="checkbox" id="slAdvanced">Advanced</label></h2>
   <div id="slObjectList" hidden></div>
   <div class="slrow" id="slPresetRow" style="margin-top:0"><span id="slProfileLabel">Print profile</span><span class="spacer"></span><button type="button" class="slib" id="slDefault" data-icon-name="star"></button><button type="button" class="slib" id="slResetAll" title="Undo all changes to this profile" aria-label="Undo all changes to this profile" data-icon-name="reset"></button><button type="button" class="slib" id="slSavePreset" title="Save as a new profile" aria-label="Save as a new profile" data-icon-name="save"></button><button type="button" class="slib" id="slDeletePreset" title="Delete this profile" aria-label="Delete this profile" data-icon-name="trash"></button></div>
   <select id="slProcess" aria-label="Print profile" style="width:100%;margin-top:4px"></select><div class="slsource" id="slSource" hidden></div>
   <input type="search" id="slSearch" placeholder="Search settings" aria-label="Search settings" style="width:100%;margin-top:7px">
   <div id="slProcessForm"></div></section>
 </aside>
 <div class="slstage" id="slStage"><canvas id="slCanvas" tabindex="0" aria-label="3D plate. Drag a model to move it, drag the background to turn the view, scroll or pinch to zoom."></canvas>
  <div class="slfloat sltoolbar" id="slToolbar" role="toolbar" aria-label="Plate tools">${toolButton('slAdd','add','Add model')}${toolButton('slOrient','orient','Auto place, best side down (Q)')}${toolButton('slArrange','arrange','Auto arrange (A)')}<hr>${toolButton('slMove','move','Move (M)')}${toolButton('slRotate','rotate','Rotate (R)')}${toolButton('slScale','scale','Scale (S)')}${toolButton('slLay','lay','Lay on face (F)')}${toolButton('slPaint','brush','Color painting (N)')}${toolButton('slSupports','supports','Support painting (L)')}${toolButton('slSeam','seam','Seam painting (P)')}<hr>${toolButton('slShape','shape','Add shape')}${toolButton('slCut','cut','Cut (C)')}${toolButton('slBoolean','boolean','Mesh boolean (B)')}${toolButton('slText','text','Text (T)')}${toolButton('slSvg','svg','SVG drawing')}${toolButton('slMeasure','measure','Measure (U)')}${toolButton('slMore','more','More tools')}<hr>${toolButton('slClone','clone','Clone (Ctrl+D)')}${toolButton('slDelete','trash','Delete (Del)')}<hr>${toolButton('slUndo','undo','Undo (Ctrl+Z)')}${toolButton('slRedo','redo','Redo (Ctrl+Y)')}</div>
  <div class="slfloat slgizmo" id="slGizmo" hidden></div>
  <div class="slalerts" id="slAlerts" role="status"></div>
  <div class="sldrop" id="slDrop"><div class="slstart"><button type="button" class="primary" id="slChoose">Upload from this device</button><button type="button" id="slBrowse">Open from Model library</button></div><p>You can also drop files here. 3MF, STL, OBJ and STEP, up to 200 MB. Colours painted in OrcaSlicer, Bambu Studio or PrusaSlicer are kept.</p></div>
  <div class="slfloat slviews" role="group" aria-label="View"><button type="button" data-view="fit">Fit</button><button type="button" data-view="top">Top</button><button type="button" data-view="front">Front</button><button type="button" data-view="right">Right</button></div>
  <div class="slfloat slsheets" id="slSheets" role="group" aria-label="Plates" hidden></div>
  <input id="slSheetName" maxlength="60" aria-label="Plate name" placeholder="Plate name" hidden>
  <p class="slinfo" id="slHint"></p>
  <div class="slfloat slprogress" id="slProgress" hidden role="status"><progress id="slBarValue" max="100" value="0"></progress><div><span id="slMessage"></span><button type="button" id="slCancel">Cancel</button></div></div>
  <p class="slfloat slerror" id="slError" role="alert" hidden></p>
  <div class="slfloat sllayers" id="slLayerBar" hidden><output id="slLayerText" for="slLayer"></output><input type="range" id="slLayer" min="1" max="1" value="1" aria-label="Show layers up to"><button type="button" id="slSingle" aria-pressed="false" title="Show only this layer">1×</button></div>
  <section class="slfloat slresult" id="slResult" hidden aria-label="Sliced plate"><div class="slseg" id="slColorBy" role="group" aria-label="Colour layers by"><button type="button" data-by="feature" aria-pressed="true">Line type</button><button type="button" data-by="tool" aria-pressed="false">Filament</button></div><div class="sllegend" id="slLegend"></div>
   <div id="slUsed"></div><div class="slstat"><span>Print time</span><b id="slTime"></b></div><div class="slstat"><span>Filament</span><b id="slGrams"></b></div><div class="slstat"><span>Layers</span><b id="slCount"></b></div><div id="slWarnings"></div>
   <div class="slactions"><button type="button" class="wide" id="slSend">Send to printer</button><button type="button" id="slDownload">Download</button><button type="button" id="slSave">Save to library</button></div></section>
 </div>
</div>
<div class="slfloat slmenu" id="slMenu" role="menu" hidden></div>
<input id="slFile" type="file" accept="${ACCEPT}" multiple hidden>
<dialog id="slOpenDialog" aria-labelledby="slOpenTitle"><h2 id="slOpenTitle"></h2><p class="notice" id="slOpenNote"></p>
 <button type="button" class="primary" id="slOpenUpload">Upload from this device</button>
 <h3>Model library</h3><div class="slfind"><input type="search" id="slOpenSearch" placeholder="Search models" aria-label="Search models"><select id="slOpenFolder" aria-label="Folder"></select></div>
 <div id="slOpenList" aria-live="polite"></div><div class="actions"><button type="button" id="slOpenClose">Cancel</button></div></dialog>
<dialog id="slSaveDialog" aria-labelledby="slSaveTitle"><h2 id="slSaveTitle"></h2><div id="slSaveText"></div><progress id="slSaveBar" max="100" value="0" hidden></progress><p class="slerror" id="slSaveError" role="alert" hidden></p>
 <div class="actions"><button type="button" id="slSaveCancel">Cancel</button><button type="button" class="primary" id="slSaveGo">Save</button></div></dialog>
<dialog id="slFilamentDialog" class="slfilament" aria-labelledby="slFilamentTitle"><h2 id="slFilamentTitle"></h2><div id="slFilamentForm"></div><div class="actions"><button type="button" id="slFilamentReset">Undo changes</button><button type="button" class="primary" id="slFilamentClose">Done</button></div></dialog>
<dialog id="slSheetDialog" aria-labelledby="slSheetTitle"><h2 id="slSheetTitle">Plate settings</h2><p class="notice">Only for this plate. Everything else follows the general print settings.</p>
  <label class="slrow"><span>Plate name</span><input id="slSheetTitleIn" maxlength="120" placeholder="Untitled"></label><label class="slrow"><span>Plate type</span><select id="slSheetType"></select></label><label class="slrow"><span>Print sequence</span><select id="slSheetOrder"></select></label><label class="slrow"><span>Spiral vase</span><select id="slSheetVase"></select></label>
  <p class="notice" id="slSheetNote" hidden></p><div id="slSheetFirst"><label class="slrow"><span>First layer filament order</span><select id="slSheetFirstMode"><option value="">Auto</option><option value="own">Custom</option></select></label><div class="slorder" id="slSheetSlots" role="group" aria-label="First layer filament order"></div></div>
  <div class="actions"><button type="button" id="slSheetReset">Reset</button><button type="button" id="slSheetCancel">Cancel</button><button type="button" class="primary" id="slSheetOk">OK</button></div></dialog>
 <dialog id="slPresetDialog" aria-labelledby="slPresetTitle"><h2 id="slPresetTitle">Save print profile</h2><p class="notice">Keeps the current process settings so you can pick them for any model on this kind of printer.</p><input id="slPresetName" maxlength="80" aria-label="Preset name" style="width:100%"><p class="slerror" id="slPresetError" hidden></p><div class="actions"><button type="button" id="slPresetCancel">Cancel</button><button type="button" class="primary" id="slPresetSave">Save</button></div></dialog>
<dialog id="slicerPrint" aria-labelledby="slPrintTitle"><div class="slsendhead"><h2 id="slPrintTitle">Send print job</h2><button type="button" id="slPrintCancel" aria-label="Close">✕</button></div>
 <div class="slsendtop"><div class="slsendpic"><img id="slPrintImage" alt="" hidden></div><div class="slsendinfo">
  <div class="slsendname"><b id="slPrintName"></b><input id="slPrintRename" maxlength="120" aria-label="Project name" hidden><button type="button" id="slPrintEdit" title="Rename" aria-label="Rename" data-icon-name="pencil"></button></div>
  <div class="slsendstats"><span><small>Time</small><b id="slPrintTime"></b></span><span><small>Filament</small><b id="slPrintGrams"></b></span></div>
  <h3>Printer</h3><div class="slsendprinter"><button type="button" class="card" id="slPrintPrinter"></button><button type="button" id="slPrintRefresh" title="Check the printer again" aria-label="Check the printer again" data-icon-name="rotate"></button><div class="card plate"><small>Plate</small><span id="slPrintPlate"></span></div></div></div></div>
 <h3>Filament</h3><div class="sltiles" id="slPrintSlots"></div><p id="slPrintOther" hidden></p>
 <div class="sloptions" id="slPrintOptions"></div>
 <p class="slerror" id="slPrintError" role="status" hidden></p>
 <div class="actions"><button type="button" id="slPrintSend">Send without printing</button><button type="button" class="primary" id="slPrintStart" disabled>Print</button></div></dialog>`;

// ---- small helpers ----
const api=(path,data)=>libraryRequest(path,data);
const el=(tag,props={},...children)=>{const node=Object.assign(document.createElement(tag),props);node.append(...children);return node};
const dot=color=>{const d=el('span',{className:'sldot'});d.style.background=color||NEUTRAL;return d};
const rgb=hex=>{const m=/^#([0-9a-f]{6})/i.exec(hex||'')||/^#(.{6})/.exec(NEUTRAL);return [0,2,4].map(i=>parseInt(m[1].slice(i,i+2),16)/255)};
const badge=(label,color)=>{const b=el('span',{className:'slbadge',textContent:label}),[r,g,bl]=rgb(color);b.style.background=color||'transparent';b.style.color=!color?'inherit':r*.3+g*.59+bl*.11>.55?'#111':'#fff';return b};
/** Lightness and the two colour axes of CIELAB. */
function lab(hex){const [r,g,b]=rgb(hex).map(v=>v>.04045?((v+.055)/1.055)**2.4:v/12.92),f=v=>v>.008856?Math.cbrt(v):7.787*v+16/116,x=f((.4124*r+.3576*g+.1805*b)/.9505),y=f(.2126*r+.7152*g+.0722*b),z=f((.0193*r+.1192*g+.9505*b)/1.089);return[116*y-16,500*(x-y),200*(y-z)]}
/** How different two colours look. Vivid against grey counts most, so a green part takes a blue spool before a white one. */
function distance(a,b){const x=lab(a),y=lab(b),c=Math.hypot(x[1],x[2])-Math.hypot(y[1],y[2]),hue=Math.max(0,(x[1]-y[1])**2+(x[2]-y[2])**2-c*c);return(x[0]-y[0])**2+2*c*c+.3*hue}
const identity=()=>[[1,0,0],[0,1,0],[0,0,1]];
const multiply=(a,b)=>a.map(r=>[0,1,2].map(c=>r[0]*b[0][c]+r[1]*b[1][c]+r[2]*b[2][c]));
// Rotation for row vectors (v × m), counter-clockwise around a unit axis.
const turning=([x,y,z],angle)=>{const s=Math.sin(angle),c=Math.cos(angle),k=1-c;return[[c+x*x*k,y*x*k+z*s,z*x*k-y*s],[x*y*k-z*s,c+y*y*k,z*y*k+x*s],[x*z*k+y*s,y*z*k-x*s,c+z*z*k]]};
const duration=s=>{const h=Math.floor(s/3600),m=Math.round(s%3600/60);return h?h+'h '+m+'m':Math.max(1,m)+' min'};
const clamp=(v,low,high)=>Math.min(high,Math.max(low,v));
const tidy=v=>String(+(+v).toFixed(2));
const showError=message=>{$id('slError').hidden=!message;$id('slError').textContent=message||''};
const printer=()=>printerList.find(p=>p.id===ui.printer);
const slicable=()=>printerList.filter(p=>['qidi-q2','snapmaker-u1','bambu-x2d'].includes(p.profile));

// ---- state ----
function freshUi(){return{v:2,rev:3,project:null,printer:'',profile:'',items:[],next:1,known:[],at:1,sheets:1,towers:{},colors:{},extra:[],filaments:{},filamentSettings:{},process:'',preset:'',settings:{},plate:'',tower:null,towerSize:null,sliced:''}}
/** What was done in the last projects, so going back to one finds it as it was left. */
const SHELF='slicerShelf',shelf=()=>{try{return Object.fromEntries(Object.entries(JSON.parse(localStorage.getItem(SHELF))||{}).filter(([,r])=>r?.ui?.v===2&&Array.isArray(r.ui.items)&&r.ui.items.every(i=>typeof i?.key==='string'&&i.turn?.length===3&&i.turn.every(t=>t?.length===3)&&i.scale?.length===3)&&Array.isArray(r.ui.known)))}catch{return{}}};
function shelve(){if(!ui?.project||!ui.known.length)return;const rows=Object.entries({...shelf(),[ui.project]:{at:Date.now(),ui:{...ui,sliced}}}).sort((a,b)=>b[1].at-a[1].at).slice(0,12);while(rows.length){try{localStorage.setItem(SHELF,JSON.stringify(Object.fromEntries(rows)));return}catch{rows.pop()}}}
function save(){if(ui.savedKey&&ready())ui.unsaved=editKey()!==ui.savedKey;try{localStorage.setItem(DRAFT,JSON.stringify({...ui,sliced}))}catch{}}
const keyOf=o=>(projectState?.sources[o.source]?.file||o.source)+':'+model.objects.filter(x=>x.source===o.source).indexOf(o);
let objectsByKey=new Map();
const objectOf=item=>objectsByKey.get(item.key);
// A project can have several plates (“sheets” here, as “plate” is the plate type). Everything works on the one being shown.
const itemsOn=(sheet=ui.at)=>ui.items.filter(i=>i.p===sheet&&objectOf(i));
/** Work on another plate. Each plate keeps its own prime tower. */
function goSheet(p){if(p===ui.at)return;ui.towers[ui.at]=[ui.tower,ui.towerSize];[ui.tower,ui.towerSize]=ui.towers[p]||[null,null];delete ui.towers[p];ui.at=p}
function showSheet(p){goSheet(p);selected=new Set();lastSnapshot=lastSnapshot&&snapshot();save();render();if(mode==='layers')setMode('layers')}
function addSheet(){if(ui.sheets>=MAX_SHEETS)return toast('Up to '+MAX_SHEETS+' plates fit in one project.');goSheet(++ui.sheets);selected=new Set();commit()}
function removeSheet(){const gone=ui.at;if(ui.sheets<2)return;ui.items=ui.items.filter(i=>i.p!==gone);goSheet(gone<ui.sheets?gone+1:gone-1);delete ui.towers[gone];
 for(const i of ui.items)if(i.p>gone)i.p--;const shift=list=>Object.fromEntries(Object.entries(list||{}).filter(([p])=>+p!==gone).map(([p,t])=>[+p>gone?p-1:p,t]));ui.towers=shift(ui.towers);ui.titles=shift(ui.titles);ui.setups=shift(ui.setups);if(ui.at>gone)ui.at--;ui.sheets--;selected=new Set();commit();toast('Plate '+gone+' removed. Undo brings it back.')}
function moveToSheet(p){const moving=chosen();if(!moving.length)return;if(p>ui.sheets){if(ui.sheets>=MAX_SHEETS)return toast('Up to '+MAX_SHEETS+' plates fit in one project.');ui.sheets=p}goSheet(p);const there=itemsOn();for(const i of moving)i.p=p;if(placeItems(moving,there,false))toast('Not everything fits on plate '+p+'. What is left over waits beside it.');commit()}
/** Make this plate the first one; the plates before it move up by one. */
function sheetToFront(){
 const from=ui.at;if(from<2)return toast('This is already the first plate.');ui.towers[from]=[ui.tower,ui.towerSize];const to=p=>p===from?1:p<from?p+1:p,move=list=>Object.fromEntries(Object.entries(list||{}).map(([p,v])=>[to(+p),v]));
 for(const i of ui.items)i.p=to(i.p);ui.towers=move(ui.towers);ui.titles=move(ui.titles);ui.setups=move(ui.setups);ui.at=1;delete ui.towers[1];commit();toast('Plate '+from+' is now plate 1.');
}
// A plate can have its own settings, as in OrcaSlicer: ui.setups = {plate: {locked, plate (type), settings: {print_sequence, spiral_mode}, first: [colours in first layer order]}}.
const setupOf=(p=ui.at)=>ui.setups?.[p]||{};
const plateType=()=>{const own=setupOf().plate;return options?.plates.some(p=>p.id===own)?own:ui.plate};
const VASE={wall_loops:'1',top_shell_layers:'0',sparse_infill_density:'0%',enable_support:'0',detect_thin_wall:'0',overhang_reverse:'0'};
/** The print settings this plate has of its own. Spiral vase brings the ones it cannot do without. */
const plateSettings=()=>{const own=setupOf().settings||{},all={...own.spiral_mode==='1'?VASE:{},...own};return page?Object.fromEntries(Object.entries(all).filter(([k])=>page.options[k])):{}};
const ownSetup=(p=ui.at)=>{const s=setupOf(p);return!!(s.plate||s.first?.length||Object.keys(s.settings||{}).length)};
function keepSetup(value,p=ui.at){const s=Object.fromEntries(Object.entries(value).filter(([,v])=>v&&(typeof v!=='object'||Object.keys(v).length)));ui.setups??={};if(Object.keys(s).length)ui.setups[p]=s;else delete ui.setups[p]}
/** Spools in the order the first layer should use them, or null for OrcaSlicer's own order. */
function firstLayer(){const first=setupOf().first;if(!first?.length||usedSlots().length<2)return null;const used=usedSlots();return[...new Set([...first.map(c=>ui.colors[c]),...used])].filter(s=>used.includes(s))}
function toggleLock(){const on=!setupOf().locked;keepSetup({...setupOf(),locked:on});commit();toast(on?'Plate locked. Auto place and Auto arrange leave it alone.':'Plate unlocked')}
const isLocked=()=>!!setupOf().locked&&(toast('This plate is locked. Unlock it beside the plate first.'),true);
/** The settings these models' plate has in their file. The plate type only counts when it was saved here for this kind of printer. */
function fileSetup(items){
 const from=new Set(items.map(i=>{const o=objectOf(i);return o.source+':'+o.plate}));if(from.size!==1)return{};const[source,plate]=[...from][0].split(':'),s=model.setups?.[source]?.[plate];if(!s)return{};
 const first=(s.first||[]).map(n=>model.colors.find(c=>c.name==='Filament '+n)?.id).filter(Boolean);return{locked:s.locked,settings:s.settings,first,...model.saved?.[source]?.profile===printer()?.profile?{plate:s.plate}:{}};
}
// Plates keep the names they have in the 3MF: ui.titles = {plate: name}.
const titleOf=(p=ui.at)=>ui.titles?.[p]||'';
const sheetLabel=(p=ui.at)=>'plate '+p+(titleOf(p)?' · '+titleOf(p):'');
/** The name these models' plate has in their file, when they all come from the same one. */
function fileTitle(items){const from=new Set(items.map(i=>{const o=objectOf(i);return o.source+':'+o.plate}));if(from.size!==1)return'';const [source,plate]=[...from][0].split(':');return model.plates?.[source]?.[plate]||''}
function renameSheet(){
 if(!ready()||mode!=='model')return;const input=$id('slSheetName'),stage=$id('slStage').getBoundingClientRect(),[x,y]=view.screen(options.bed.x,options.bed.y+options.bed.depth+9,0),p=ui.at;input.hidden=false;input.value=titleOf();
 input.style.left=clamp(x-stage.left,8,Math.max(8,stage.width-200))+'px';input.style.top=clamp(y-stage.top-18,8,Math.max(8,stage.height-44))+'px';input.focus();input.select();
 const close=keep=>{input.onblur=input.onkeydown=null;input.hidden=true;const name=input.value.replace(/\s+/g,' ').trim();if(keep&&p===ui.at&&name!==titleOf()){(ui.titles??={})[p]=name;commit()}$id('slCanvas').focus?.({preventScroll:true})};
 input.onblur=()=>close(true);input.onkeydown=e=>{e.stopPropagation();if(e.key==='Enter'||e.key==='Escape'){e.preventDefault();close(e.key==='Enter')}};
}
const matrixOf=item=>item.turn.map((_,r)=>item.turn[r].map(v=>+(v*item.scale[r]).toFixed(9)));
const chosen=()=>itemsOn().filter(i=>selected.has(i.n));
const slotOf=id=>options?.slots.find(s=>s.id===id);
// Colours 1–32 come from the model files. The rest (ui.extra) are spools picked here for an object or for painting.
const allColors=()=>[...model?.colors||[],...ui.extra];
const solids=o=>o.parts.filter(p=>p.subtype==='normal_part');
const rawColors=item=>{const o=objectOf(item);return o?[...new Set([...o.parts.filter(p=>p.subtype==='normal_part'||p.subtype==='modifier_part'&&p.color).map(p=>p.color),...item.paint?item.paint.used:solids(o).flatMap(p=>p.groups.map(g=>g[0]))])]:[]};
/** An object can show one of its colours as another: item.as = {colour: colour}. */
const shownAs=(item,id)=>item.as?.[id]??id;
const itemColors=item=>[...new Set(rawColors(item).map(id=>shownAs(item,id)))];
function usedColors(){const ids=new Set(itemsOn().flatMap(itemColors));return allColors().filter(c=>ids.has(c.id))}
const usedSlots=()=>[...new Set(usedColors().map(c=>ui.colors[c.id]))].filter(id=>slotOf(id)).sort((a,b)=>a-b);
function colorOf(id){const slot=slotOf(ui.colors[id]);return slot?.color||allColors().find(c=>c.id===id)?.hex||NEUTRAL}
const rowOf=(i,from=[0,0])=>({...i.ps&&Object.keys(i.ps).length?{parts:i.ps}:{},id:objectOf(i).id,matrix:matrixOf(i),x:+(i.x-from[0]).toFixed(3),y:+(i.y-from[1]).toFixed(3),...i.z?{z:i.z}:{},settings:i.settings||{},...i.as&&Object.keys(i.as).length?{colors:i.as}:{},...Object.fromEntries(CHANNELS.filter(c=>i[c]).map(c=>[c,i[c].key]))});
function request_(){
 const colors={},filaments={},tuned={};for(const c of usedColors())colors[c.id]=ui.colors[c.id];
 for(const id of usedSlots()){filaments[id]=ui.filaments[id];if(Object.keys(ui.filamentSettings[id]||{}).length)tuned[id]=ui.filamentSettings[id]}
 return{project,...ui.sheets>1?{sheet:ui.at,...titleOf()?{title:titleOf()}:{}}:{},printer:ui.printer,process:ui.process,plate:plateType(),settings:{...savedPreset()?.settings,...ui.settings,...plateSettings()},...firstLayer()?{first_layer:firstLayer()}:{},colors,filaments,filament_settings:tuned,tower:ui.tower&&{x:+ui.tower.x.toFixed(3),y:+ui.tower.y.toFixed(3)},
  objects:itemsOn().map(i=>rowOf(i))};
}
const signature=()=>model&&options&&page?JSON.stringify([request_(),model.seq]):'';
const done=()=>projectState?.job.kind==='slice'&&projectState.job.state==='done';
const fresh=()=>done()&&!!model&&!!options&&!!page&&sliced===signature();

// ---- undo ----
const snapshot=()=>JSON.stringify([ui.items,ui.settings,ui.process,ui.preset,ui.colors,ui.filaments,ui.filamentSettings,ui.tower,ui.plate,ui.at,ui.sheets,ui.towers,ui.extra,ui.titles||{},ui.setups||{},ui.spent||[]]);
function commit(){for(const i of ui.items)if(i.z&&objectOf(i))seat(i);const now=snapshot();if(now!==lastSnapshot){if(lastSnapshot){past.push(lastSnapshot);if(past.length>80)past.shift()}future=[];lastSnapshot=now}save();render();if(mode==='layers'&&!fresh())setMode('model')}
function forget(){past=[];future=[];lastSnapshot=model&&options&&page?snapshot():''}
function travel(from,to){const next=from.pop();if(!next)return;to.push(lastSnapshot);lastSnapshot=next;[ui.items,ui.settings,ui.process,ui.preset,ui.colors,ui.filaments,ui.filamentSettings,ui.tower,ui.plate,ui.at,ui.sheets,ui.towers,ui.extra,ui.titles,ui.setups,ui.spent]=JSON.parse(next);selected=new Set([...selected].filter(n=>n===TOWER||ui.items.some(i=>i.n===n)));if(options&&ui.preset&&!savedPreset())useProfile(defaultId());save();render();if(mode==='layers'&&!fresh())setMode('model')}

// ---- print settings ----
// Besides the saved presets, each 3MF in the project can bring the print profile it was saved with.
let fileProfiles={key:'',rows:[]};
const ownPresets=()=>[...options?.saved||[],...fileProfiles.rows];
const savedPreset=()=>ownPresets().find(p=>p.id===ui.preset)||null;
const defaultId=()=>options.default_preset||options.default_process;
function useProfile(id){const own=ownPresets().find(p=>p.id===id);ui.preset=own?id:'';ui.process=own?own.base:id}
const profilesKey=()=>JSON.stringify([project,printer()?.profile,(projectState?.sources||[]).map(s=>s.file).filter(f=>f.endsWith('.3mf'))]);
async function loadProfiles(){
 const key=profilesKey();if(key===fileProfiles.key)return;let rows=[];
 if(project&&JSON.parse(key)[2].length)try{rows=(await api('/api/slicer/profiles?id='+project+'&printer='+encodeURIComponent(ui.printer))).profiles}catch(e){toast('Could not read the print profile in this 3MF: '+e.message)}
 if(key===profilesKey())fileProfiles={key,rows};
}
/** How many settings really differ between two profiles. */
function differences(a,b){const value=(p,k)=>p.settings?.[k]??page.presets.process[p.base]?.[k]??page.defaults[k]??'',same=(k,x,y)=>x===y||page.options[k]?.type==='percent'&&parseFloat(x)===parseFloat(y)||x!==''&&y!==''&&!/%/.test(x+y)&&Number(x)===Number(y);
 return[...new Set([a,b].flatMap(p=>[...Object.keys(p.settings||{}),...Object.keys(page.presets.process[p.base]||{})]))].filter(k=>page.options[k]&&!same(k,value(a,k),value(b,k))).length}
const processBase=key=>savedPreset()?.settings[key]??page.presets.process[ui.process]?.[key]??page.defaults[key]??'';
const globalValue=key=>ui.settings[key]??processBase(key);
const processValue=key=>plateSettings()[key]??globalValue(key);
const modelValue=key=>chosen()[0]?.settings?.[key]??processValue(key);
const objectValue=key=>{const t=thePart();return(t&&partSettings(t.item,t.index)[key])??modelValue(key)};
const partTakes=t=>['normal_part','modifier_part'].includes(t.p.subtype);
/** Change a setting of the selected part, or of the selected models. */
/** OrcaSlicer's organic tree supports cannot follow layers of different heights, so this model gets hybrid ones. */
function plainTrees(item){const g=k=>item.settings?.[k]??processValue(k);if(g('enable_support')!=='1'||!g('support_type').startsWith('tree')||!/^(default|organic|tree_organic)$/.test(g('support_style')))return;
 put(item.settings??={},'support_style','tree_hybrid',processValue('support_style'));toast('This model now uses hybrid tree supports, because organic ones need equal layers.')}
const evenTrees=item=>{if(objectOf(item).parts.some((p,n)=>p.subtype==='modifier_part'&&partSettings(item,n).layer_height))plainTrees(item)};
function putOwn(key,value){const t=thePart();if(t){const own={...partSettings(t.item,t.index)};put(own,key,value,modelValue(key));t.item.ps={...t.item.ps,[t.index]:own};if(key==='layer_height'&&own[key])plainTrees(t.item)}else for(const i of chosen())put(i.settings??={},key,value,processValue(key))}
/** Settings that do something where they are being changed. OrcaSlicer takes fewer of them for a part than for a whole model. */
const partCan=(p,k)=>!!page.options[k]?.part||k==='layer_height'&&p.subtype==='modifier_part';
const settable=k=>{if(scope==='global')return true;const t=thePart();return t?partCan(t.p,k):!!page.options[k].object};
const ownKeys=()=>{const t=thePart();return t?Object.keys(partSettings(t.item,t.index)):chosen().flatMap(i=>Object.keys(i.settings||{}))};
const filamentBase=key=>page.presets.filament[ui.filaments[editingSlot]]?.[key]??(page.options[key].from?'':page.defaults[key]??'');
const filamentValue=key=>ui.filamentSettings[editingSlot]?.[key]??filamentBase(key);
const put=(store,key,value,base)=>{if(value===null||value===base)delete store[key];else store[key]=value};

/** Text typed by the user → the exact form OrcaSlicer uses, or an Error that says what is allowed. */
function clean(key,raw){
 const o=page.options[key],name=o.full||o.label||key;raw=String(raw).trim();if(o.type==='bool'||o.type==='enum')return raw;if(o.type==='text'){if(!/^[\w ,;.#%+\-*/:!@^~$&|()']*$/.test(raw))throw Error('Invalid text for '+name);return raw}
 if(raw===''&&o.from)return'';const m=/^(-?(?:\d{1,7}(?:[.,]\d*)?|[.,]\d+))\s*(%?)$/.exec(raw);if(!m||m[2]&&!['percent','float_percent'].includes(o.type))throw Error('Enter a number for '+name);
 let v=Number(m[1].replace(',','.'));if(o.type==='int')v=Math.round(v);const percent=o.type==='percent'||!!m[2];let low=o.min??(o.max!=null?0:null),high=o.max??null;const cap=page.caps[key];if(cap!=null)high=high==null?cap:Math.min(cap,high);if(o.type==='float_percent'&&percent&&high!=null)high=Math.max(high,1000);
 if(key==='layer_height')[low,high]=page.machine.layer;if(key==='initial_layer_print_height'){low=.08;high=page.machine.layer[1]}
 if(low!=null&&v<low||high!=null&&v>high){toast(name+': '+(high==null?'at least '+low:low==null?'at most '+high:'between '+low+' and '+high));v=clamp(v,low??-Infinity,high??Infinity)}
 return +v.toFixed(6)+(percent?'%':'');
}

/** OrcaSlicer's own rules for which settings apply (ConfigManipulation::toggle_print_fff_options). */
function processRules(g){
 const hide=new Set(),off=new Set(),M=page.machine,on=k=>g(k)==='1',num=k=>parseFloat(g(k))||0,line=(keys,show)=>{if(!show)for(const k of keys.split(' '))hide.add(k)},field=(keys,use)=>{if(!use)for(const k of keys.split(' '))off.add(k)};
 const slope=num('max_volumetric_extrusion_rate_slope')>0,walls=num('wall_loops')>0,density=num('sparse_infill_density'),infill=density>0,pattern=g('sparse_infill_pattern'),spiral=on('spiral_mode');
 field('enable_arc_fitting',!slope);line('max_volumetric_extrusion_rate_slope_segment_length extrusion_rate_smoothing_external_perimeter_only',slope);
 field('extra_perimeters_on_overhangs ensure_vertical_shell_thickness detect_thin_wall detect_overhang_wall seam_position staggered_inner_seams wall_sequence outer_wall_line_width inner_wall_speed outer_wall_speed small_perimeter_speed small_perimeter_threshold gap_infill_speed',walls);
 line('sparse_infill_pattern infill_combination fill_multiline infill_direction minimum_sparse_infill_area sparse_infill_rotate_template',infill);
 line('infill_anchor infill_anchor_max',infill&&pattern!=='concentric');field('infill_anchor_max',pattern!=='line');field('infill_anchor',pattern!=='line'&&num('infill_anchor_max')>0);line('infill_combination_max_layer_height',infill&&on('infill_combination'));
 const adaptive=infill&&density<100&&['gyroid','tpmsd','tpmsfk'].includes(pattern),graded=adaptive&&g('adaptive_infill_mode')!=='disabled';line('adaptive_infill_mode',adaptive);line('adaptive_infill_interior_density adaptive_infill_gradient',graded);line('gyroid_optimized',infill&&pattern==='gyroid'&&!graded);
 field('fill_multiline',!['line','zigzag','crosszag','lockedzag'].includes(pattern));const locked=pattern==='lockedzag',cross=pattern==='crosszag';line('infill_shift_step',infill&&(cross||locked));line('skeleton_infill_density skin_infill_density infill_lock_depth skin_infill_depth skin_infill_line_width skeleton_infill_line_width',locked);line('symmetric_infill_y_axis',infill&&(pattern==='zigzag'||cross||locked));line('infill_complete_top',infill&&pattern==='3dhoneycomb');
 line('spiral_mode_smooth spiral_starting_flow_ratio spiral_finishing_flow_ratio',spiral);line('spiral_mode_max_xy_smoothing',spiral&&on('spiral_mode_smooth'));
 const bottom=num('bottom_shell_layers')>0,topLayers=num('top_shell_layers')>0||spiral&&num('bottom_shell_layers')>1,top=topLayers&&num('top_surface_density')>0,solid=topLayers||bottom;
 line('sparse_infill_smooth_factor',infill&&(['hilbertcurve','octagramspiral','lightning','honeycomb','3dhoneycomb','concentric','crosshatch'].includes(pattern)||num('fill_multiline')>1&&['grid','triangles','tri-hexagon','cubic'].includes(pattern)));
 field('top_surface_pattern top_layer_direction top_surface_line_width top_surface_speed',top);field('bottom_surface_pattern bottom_surface_density bottom_layer_direction bottom_shell_thickness',bottom);field('top_surface_density',topLayers);field('top_shell_thickness',!spiral&&topLayers);line('top_surface_expansion top_surface_expansion_margin top_surface_expansion_direction',top);field('top_surface_expansion_margin top_surface_expansion_direction',num('top_surface_expansion')>0);
 const spun=p=>['archimedeanchords','octagramspiral'].includes(p),centred=p=>spun(p)||['concentric','spiralinset'].includes(p),tp=g('top_surface_pattern'),bp=g('bottom_surface_pattern');line('center_of_surface_pattern',top&&spun(tp)||bottom&&spun(bp));line('top_surface_fill_order',top&&centred(tp));line('bottom_surface_fill_order',bottom&&centred(bp));line('separated_infills',!['adaptivecubic','supportcubic','lightning','concentric'].includes(pattern));
 field('infill_direction sparse_infill_line_width gap_fill_target filter_out_gap_fill infill_wall_overlap bridge_angle internal_bridge_angle relative_bridge_angle solid_infill_direction solid_infill_rotate_template internal_solid_infill_pattern sparse_infill_speed bridge_speed internal_bridge_speed',infill||solid);
 field('outer_wall_acceleration inner_wall_acceleration initial_layer_acceleration initial_layer_travel_acceleration top_surface_acceleration travel_acceleration bridge_acceleration sparse_infill_acceleration internal_solid_infill_acceleration',num('default_acceleration')>0);line('default_junction_deviation',false);field('outer_wall_jerk inner_wall_jerk initial_layer_jerk initial_layer_travel_jerk top_surface_jerk travel_jerk infill_jerk',num('default_jerk')>0);
 const skirt=num('skirt_loops')>0,brim=g('brim_type'),hasBrim=brim!=='no_brim';field('skirt_height',skirt&&g('draft_shield')!=='enabled');line('single_loop_draft_shield',skirt);field('skirt_type min_skirt_length skirt_distance skirt_start_angle skirt_speed draft_shield',skirt);
 field('brim_object_gap brim_use_efc_outline combine_brims brim_flow_ratio',hasBrim);field('brim_width',hasBrim&&!['auto_brim','painted'].includes(brim));line('leading_brim_length extra_brim_width',false);field('brim_ears_max_angle brim_ears_detection_length',num('brim_width')>0);line('brim_ears_max_angle brim_ears_detection_length',brim==='brim_ears');line('brim_ears_outer_only',['brim_ears','painted'].includes(brim));line('elefant_foot_compensation_layers',num('elefant_foot_compensation')>0||num('elefant_foot_layers_density')<100);
 const raft=num('raft_layers')>0,support=on('enable_support')||raft,type=g('support_type'),auto=type.includes('auto'),treeType=type.startsWith('tree'),tree=on('enable_support')&&treeType,style=g('support_style'),organic=tree&&['organic','default'].includes(style),plain=tree&&!organic,face=num('support_interface_top_layers')>0||num('support_interface_bottom_layers')>0;
 field('support_style support_base_pattern support_base_pattern_spacing support_expansion support_angle support_interface_pattern support_interface_top_layers support_interface_bottom_layers bridge_no_support max_bridge_length support_top_z_distance support_bottom_z_distance support_type support_on_build_plate_only support_critical_regions_only support_interface_not_for_body support_object_xy_distance support_object_first_layer_gap independent_support_layer_height raft_first_layer_density',support);
 field('support_threshold_angle',support&&auto);field('support_threshold_overlap',num('support_threshold_angle')===0&&support&&auto);line('support_threshold_overlap',!tree);line('tree_support_branch_angle tree_support_branch_distance tree_support_branch_diameter tree_support_auto_brim tree_support_brim_width',plain);line('tree_support_branch_angle_organic tree_support_branch_distance_organic tree_support_branch_diameter_organic tree_support_angle_slow tree_support_tip_diameter tree_support_top_rate tree_support_branch_diameter_angle',organic);
 line('independent_support_layer_height',support&&!organic);field('tree_support_brim_width',tree&&!on('tree_support_auto_brim'));line('max_bridge_length',tree);line('bridge_no_support',!tree);line('support_critical_regions_only',auto&&tree);field('support_bottom_interface_spacing',support&&face);const ironSupport=raft||support&&num('support_interface_top_layers')>0,irons=ironSupport&&on('support_ironing');field('support_ironing',ironSupport);line('support_ironing_pattern support_ironing_flow support_ironing_spacing',irons);field('support_interface_spacing',support&&face&&!irons);field('small_support_perimeter_speed small_support_perimeter_threshold',on('enable_support'));field('inner_wall_line_width',walls||skirt||hasBrim);line('support_interface_not_for_body',false);
 line('raft_contact_distance',raft&&num('support_top_z_distance')!==0);line('raft_expansion',raft);field('raft_expansion',!(treeType&&['tree_slim','tree_strong','tree_hybrid'].includes(style)));field('raft_first_layer_expansion',support&&(!plain||style==='tree_hybrid'||raft));
 const iron=g('ironing_type')!=='no ironing';line('ironing_pattern ironing_flow ironing_spacing ironing_angle ironing_inset ironing_angle_fixed',iron);field('ironing_angle ironing_angle_fixed',iron&&g('ironing_pattern')==='rectilinear');line('ironing_speed',iron||irons);line('zaa_minimize_perimeter_height zaa_min_z zaa_dont_alternate_fill_direction ironing_expansion',on('zaa_enabled'));
 field('print_order',g('print_sequence')!=='by object');const ooze=!M.single&&!M.bambu;line('ooze_prevention',ooze);line('standby_temperature_delta preheat_time',ooze&&on('ooze_prevention'));
 const tower=on('enable_prime_tower'),wall=g('wipe_tower_wall_type'),rib=tower&&wall==='rib';line('prime_tower_width prime_tower_brim_width prime_tower_skip_points wipe_tower_wall_type prime_tower_infill_gap prime_tower_enable_framework enable_tower_interface_features wipe_tower_no_sparse_layers',tower);line('enable_tower_interface_cooldown_during_tower',tower&&on('enable_tower_interface_features'));line('wipe_tower_rotation_angle wipe_tower_extra_spacing wipe_tower_max_purge_speed wipe_tower_bridging wipe_tower_extra_flow',tower&&M.tower2);line('wipe_tower_sparse_layers_combination',tower&&!on('wipe_tower_no_sparse_layers'));line('wipe_tower_cone_angle',tower&&M.tower2&&wall==='cone');line('wipe_tower_extra_rib_length wipe_tower_rib_width wipe_tower_fillet_wall',rib);field('prime_tower_width',tower&&!rib);line('single_extruder_multi_material_priming',!M.single&&tower&&M.tower2);line('toolchange_cyclic_order toolchange_cyclic_first_layer',g('toolchange_ordering')==='cyclic');line('prime_volume',tower&&(!M.purge||!M.single));field('prime_volume',M.tower2);field('flush_into_infill flush_into_support flush_into_objects',tower);
 line('max_travel_detour_distance',on('reduce_crossing_wall'));line('first_layer_flow_ratio outer_wall_flow_ratio inner_wall_flow_ratio overhang_flow_ratio sparse_infill_flow_ratio internal_solid_infill_flow_ratio gap_fill_flow_ratio support_flow_ratio support_interface_flow_ratio',on('set_other_flow_ratios'));line('overhang_1_4_speed overhang_2_4_speed overhang_3_4_speed overhang_4_4_speed slowdown_for_curled_perimeters',on('enable_overhang_speed'));line('flush_into_objects',scope==='objects');
 const fuzzy=!['none','disabled_fuzzy'].includes(g('fuzzy_skin')),noise=g('fuzzy_skin_noise_type'),ripple=noise==='ripple';line('fuzzy_skin_mode fuzzy_skin_noise_type fuzzy_skin_point_distance fuzzy_skin_thickness fuzzy_skin_first_layer',g('fuzzy_skin')!=='disabled_fuzzy'&&fuzzy);line('fuzzy_skin_scale',fuzzy&&noise!=='classic'&&!ripple);line('fuzzy_skin_octaves',fuzzy&&!['classic','voronoi','ripple'].includes(noise));line('fuzzy_skin_persistence',fuzzy&&['perlin','billow'].includes(noise));line('fuzzy_skin_ripples_per_layer fuzzy_skin_ripple_offset fuzzy_skin_layers_between_ripple_offset',fuzzy&&ripple);
 const arachne=g('wall_generator')==='arachne';line('wall_transition_length wall_transition_filter_deviation wall_transition_angle min_feature_size min_length_factor min_bead_width wall_distribution_count initial_layer_min_bead_width wall_maximum_resolution wall_maximum_deviation',arachne);field('detect_thin_wall',!arachne);field('wipe_speed',!on('role_based_wipe_speed'));line('wipe_inward_distance',on('wipe_inward'));line('accel_to_decel_enable accel_to_decel_factor',M.klipper);field('accel_to_decel_factor',on('accel_to_decel_enable'));line('exclude_object_tolerance',M.klipper&&on('exclude_object'));line('make_overhang_printable_angle make_overhang_printable_hole_size',on('make_overhang_printable'));
 line('only_one_wall_first_layer',bottom);line('only_one_wall_top',topLayers);line('min_width_top_surface',topLayers&&on('only_one_wall_top')||num('min_length_factor')>.5&&arachne);line('hole_to_polyhole_threshold hole_to_polyhole_twisted hole_to_polyhole_max_edges',on('hole_to_polyhole'));const hang=on('detect_overhang_wall'),reverse=on('overhang_reverse');line('unsupported_wall_last',hang);line('overhang_reverse',!spiral);line('overhang_reverse_internal_only',!spiral&&reverse);line('overhang_reverse_threshold',hang&&!spiral&&reverse&&!on('overhang_reverse_internal_only'));
 field('seam_slope_type',!spiral);const scarf=!spiral&&g('seam_slope_type')!=='none';line('seam_slope_conditional seam_slope_start_height seam_slope_entire_loop seam_slope_min_length seam_slope_steps seam_slope_inner_walls scarf_joint_speed scarf_joint_flow_ratio',scarf);field('seam_slope_min_length',!on('seam_slope_entire_loop'));line('scarf_angle_threshold scarf_overhang_threshold',scarf&&on('seam_slope_conditional'));
 const beam=on('interlocking_beam');line('mmu_segmented_region_interlocking_depth',!beam);line('interlocking_beam_width interlocking_orientation interlocking_beam_layer_count interlocking_depth interlocking_boundary_avoidance',beam);line('lateral_lattice_angle_1 lateral_lattice_angle_2',pattern==='lateral-lattice');line('lightning_overhang_angle lightning_prune_angle lightning_straightening_angle',infill&&pattern==='lightning');line('infill_overhang_angle',pattern==='lateral-honeycomb');const tree8=['adaptivecubic','supportcubic'].includes(pattern);field('sparse_infill_rotate_template',!tree8);field('infill_direction',!g('sparse_infill_rotate_template')&&!tree8);field('solid_infill_direction',!g('solid_infill_rotate_template'));
 return{hide,off,label:{brim_width:brim==='brim_ears'?'Brim ear radius':'Brim width'}};
}
function filamentRules(g){const hide=new Set(),off=new Set(),line=(keys,show)=>{if(!show)for(const k of keys.split(' '))hide.add(k)},field=(keys,use)=>{if(!use)for(const k of keys.split(' '))off.add(k)},on=k=>g(k)==='1';
 field('pressure_advance adaptive_pressure_advance',on('enable_pressure_advance'));line('adaptive_pressure_advance_overhangs adaptive_pressure_advance_bridges',false);line('adaptive_pressure_advance',false);const keep=plateType()==='High Temp Plate'?'hot':'textured';for(const p of ['supertack','cool','textured_cool','eng','hot','textured'])line(p+'_plate_temp '+p+'_plate_temp_initial_layer',p===keep);
 field('overhang_fan_threshold overhang_fan_speed internal_bridge_fan_speed',on('enable_overhang_bridge_fan'));field('dont_slow_down_outer_wall slow_down_min_speed',on('slow_down_for_layer_cooling'));line('filament_loading_speed_start filament_loading_speed filament_unloading_speed_start filament_unloading_speed filament_toolchange_delay filament_cooling_moves filament_cooling_initial_speed filament_cooling_final_speed filament_stamping_loading_speed filament_stamping_distance',page.machine.single);line('filament_multitool_ramming filament_multitool_ramming_volume filament_multitool_ramming_flow',!page.machine.single);field('filament_multitool_ramming_volume filament_multitool_ramming_flow',on('filament_multitool_ramming'));
 return{hide,off,label:{}}}

/** Changes OrcaSlicer's window makes for you when two settings do not work together. */
function correct(get,set,key){
 const notes=[],num=k=>parseFloat(get(k))||0,on=k=>get(k)==='1';
 if(on('spiral_mode')&&['spiral_mode','wall_loops','top_shell_layers','sparse_infill_density','enable_support','detect_thin_wall','overhang_reverse'].includes(key)){for(const [k,v] of [['wall_loops','1'],['top_shell_layers','0'],['sparse_infill_density','0%'],['enable_support','0'],['detect_thin_wall','0'],['overhang_reverse','0']])if(get(k)!==v)set(k,v);notes.push('Spiral vase uses 1 wall, no top layers, no infill and no supports.')}
 if(num('sparse_infill_density')>=100&&!SOLID.has(get('sparse_infill_pattern'))){set('sparse_infill_pattern','rectilinear');notes.push('100% infill needs a solid pattern, so it is now Rectilinear.')}
 if(key==='enable_support'&&on(key)&&!on('detect_overhang_wall'))set('detect_overhang_wall','1');
 if(['support_type','support_style','enable_support'].includes(key)){const tree=get('support_type').startsWith('tree'),style=get('support_style');if(style!=='default'&&(tree?['grid','snug']:['organic','tree_slim','tree_strong','tree_hybrid']).includes(style))set('support_style','default')}
 if(num('max_volumetric_extrusion_rate_slope')>0&&get('enable_arc_fitting')!=='disabled')set('enable_arc_fitting','disabled');
 if(on('alternate_extra_wall')&&get('ensure_vertical_shell_thickness')==='ensure_all'){set('ensure_vertical_shell_thickness','ensure_moderate');notes.push('Alternate extra wall needs “Ensure vertical shell thickness” at Moderate or lower.')}
 if(get('seam_slope_type')!=='none'&&!get('seam_slope_start_height').endsWith('%')&&num('seam_slope_start_height')>=num('layer_height'))set('seam_slope_start_height','0');
 if(num('infill_lock_depth')>num('skin_infill_depth'))set('infill_lock_depth',String(num('skin_infill_depth')/2));
 if(['line','zigzag','crosszag','lockedzag'].includes(get('sparse_infill_pattern'))&&num('fill_multiline')>1)set('fill_multiline','1');
 for(const n of notes)toast(n);
}

/** The settings tabs, used for the process and for each filament. ctx: value, own, set, rules, allowed. */
function createForm(root,group,ctx){
 let tab=0,query='',rows=[],tabs=[];const bar=el('div',{className:'slformtabs'}),body=el('div',{className:'formbody'});bar.setAttribute('role','tablist');root.append(bar,body);
 const usable=k=>page.options[k]&&(!ctx.allowed||ctx.allowed(k));
 function input(key,row){
  const o=page.options[key],box=el('span',{className:'field'}),many=row.keys.length>1;let node;
  if(o.type==='bool'&&!o.from){node=el('input',{type:'checkbox'});node.onchange=()=>apply(key,node.checked?'1':'0')}
  else if(o.type==='enum'||o.type==='bool'){node=el('select');for(const [v,l] of [...o.from?[['','Printer default']]:[],...o.type==='bool'?[['1','On'],['0','Off']]:o.choices])node.append(el('option',{value:v,textContent:l[0].toUpperCase()+l.slice(1)}));node.onchange=()=>apply(key,node.value)}
  else{node=el('input',{type:'text',inputMode:o.type==='text'?'text':'decimal',autocomplete:'off'});node.onchange=()=>{try{apply(key,clean(key,node.value))}catch(e){toast(e.message);refresh()}};node.onkeydown=e=>{if(e.key==='Enter')node.blur()}}
  node.setAttribute('aria-label',o.full||o.label||row.label);if(many&&o.label)box.append(el('small',{textContent:o.label}));box.append(node);if(o.unit&&o.type!=='bool')box.append(el('em',{textContent:o.unit}));return{key,node,box}
 }
 const apply=(key,value)=>{ctx.set(key,value);refresh()};
 function build(){
  const pages=page[group],found=pages.map(p=>p.groups.some(g=>g.lines.some(l=>l.keys.some(usable))));if(!found[tab])tab=Math.max(0,found.indexOf(true));
  tabs=pages.map((p,i)=>{const mark=el('i'),b=el('button',{type:'button',hidden:!found[i]||!!query},p.title,mark);b.setAttribute('role','tab');b.setAttribute('aria-selected',String(i===tab));b.onclick=()=>{tab=i;build()};return{b,mark,p}});bar.replaceChildren(...tabs.map(t=>t.b));bar.hidden=!!query;
  rows=[];const words=query.toLowerCase().split(/\s+/).filter(Boolean),blocks=[];
  for(const [i,p] of pages.entries()){if(!query&&i!==tab)continue;for(const g of p.groups){const block=el('section',{className:'slgroup'},el('h3',{textContent:query?p.title+' · '+g.title:g.title})),mine=[];
   for(const l of g.lines){const keys=l.keys.filter(usable);if(!keys.length)continue;const first=page.options[keys[0]],label=l.label||(keys.length>1?keys.map(k=>page.options[k].full||page.options[k].label).join(' / '):first.label||first.full||g.title);
    if(words.length){const hay=(g.title+' '+label+' '+keys.map(k=>k+' '+(page.options[k].label||'')+' '+(page.options[k].full||'')).join(' ')).toLowerCase();if(!words.every(w=>hay.includes(w)))continue}
    const row={keys,label,block};row.fields=keys.map(k=>input(k,row));row.name=el('span',{className:'label',textContent:label});row.undo=el('button',{type:'button',className:'slib',title:'Back to the preset value'},icon('reset'));row.undo.setAttribute('aria-label','Reset '+label);row.undo.onclick=()=>{for(const k of keys)ctx.set(k,null);refresh()};
    const tip=[l.tip,...keys.map(k=>page.options[k].tip)].filter((t,n,all)=>t&&all.indexOf(t)===n).join('\n\n'),node=row.node=el('div',{className:'slset'},row.name,row.undo,el('span',{className:'fields'},...row.fields.map(f=>f.box)));if(tip){row.name.title=tip;row.name.onclick=()=>{if(row.tip){row.tip.remove();row.tip=null}else node.append(row.tip=el('p',{className:'sltip',textContent:tip}))}}
    block.append(node);mine.push(row)}
   if(mine.length){rows.push(...mine);blocks.push([block,mine])}}}
  body.replaceChildren(...blocks.map(b=>b[0]));if(!blocks.length)body.append(el('p',{className:'notice',textContent:query?'No setting matches “'+query+'”.':'No settings here.'}));build.blocks=blocks;refresh();
 }
 function refresh(){
  const g=ctx.value,rules=ctx.rules(g),all=ctx.advanced();
  for(const row of rows){let shown=false,changed=false;for(const f of row.fields){const o=page.options[f.key],own=ctx.own(f.key),visible=!rules.hide.has(f.key)&&(all||!o.mode||own||!!query);shown||=visible;changed||=own;f.box.hidden=!visible;f.box.style.display=visible?'':'none';const use=!rules.off.has(f.key)&&!ctx.locked?.();f.node.disabled=!use;f.box.classList.toggle('off',!use);const v=g(f.key);
    if(f.node.type==='checkbox')f.node.checked=v==='1';else if(document.activeElement!==f.node||f.node.tagName==='SELECT')f.node.value=o.type==='percent'?v.replace('%',''):v;if(o.from&&f.node.type==='text'){const d=page.defaults[o.from];f.node.placeholder=d==null||d===''?'default':o.type==='percent'?d.replace('%',''):d}}
   row.node.hidden=!shown;row.node.style.display=shown?'':'none';row.node.classList.toggle('changed',changed);row.undo.style.visibility=changed?'':'hidden';if(rules.label[row.keys[0]])row.name.textContent=rules.label[row.keys[0]]}
  for(const [block,mine] of build.blocks)block.hidden=mine.every(r=>r.node.hidden);
  for(const t of tabs){const n=t.p.groups.flatMap(x=>x.lines).flatMap(l=>l.keys).filter((k,i,a)=>usable(k)&&ctx.own(k)&&a.indexOf(k)===i).length;t.mark.hidden=!n;t.b.title=n?n+' changed':''}
 }
 return{build,refresh,search(q){query=q.trim();build()}};
}

// ---- settings for one plate ----
let sheetOrder=[]; // spools in the order shown in the window
function openSheetSetup(){
 if(!ready()||busyJob)return;const s=setupOf(),own=s.settings||{},fill=(id,rows,value)=>{$id(id).replaceChildren(...rows.map(([v,t])=>el('option',{value:v,textContent:t})));$id(id).value=rows.some(r=>r[0]===value)?value:''},same=t=>['','Same as global ('+t+')'];
 const turns={'by layer':'By layer','by object':'By object'};$id('slSheetTitle').textContent='Plate '+ui.at+' settings';$id('slSheetTitleIn').value=titleOf();
 fill('slSheetType',[same(options.plates.find(p=>p.id===ui.plate)?.name||ui.plate),...options.plates.map(p=>[p.id,p.name])],s.plate);fill('slSheetOrder',[same(turns[globalValue('print_sequence')]||'By layer'),...Object.entries(turns)],own.print_sequence);fill('slSheetVase',[same(globalValue('spiral_mode')==='1'?'On':'Off'),['1','On'],['0','Off']],own.spiral_mode);
 $id('slSheetFirst').hidden=usedSlots().length<2||!!slotOf(usedSlots()[0])?.external;$id('slSheetFirstMode').value=firstLayer()?'own':'';sheetOrder=firstLayer()||usedSlots();drawSheetSetup();$id('slSheetDialog').showModal();
}
function drawSheetSetup(){
 const vase=($id('slSheetVase').value||globalValue('spiral_mode'))==='1',turn=$id('slSheetOrder').value||globalValue('print_sequence'),notes=[];if(vase)notes.push('Spiral vase prints one wall without top, infill or supports, and only one color.');if(vase&&itemsOn().length>1&&turn!=='by object')notes.push('With several models it also needs the print sequence “By object”.');if(turn==='by object'&&itemsOn().length>1)notes.push('By object needs more room between the models. Auto arrange takes care of that.');
 $id('slSheetNote').hidden=!notes.length;$id('slSheetNote').textContent=notes.join(' ');
 const own=$id('slSheetFirstMode').value==='own',step=(s,by,label)=>{const at=sheetOrder.indexOf(s),b=el('button',{type:'button',disabled:at+by<0||at+by>=sheetOrder.length,title:label},icon('right'));b.setAttribute('aria-label',label);b.onclick=()=>{[sheetOrder[at],sheetOrder[at+by]]=[sheetOrder[at+by],sheetOrder[at]];drawSheetSetup()};return b};
 $id('slSheetSlots').replaceChildren(...own?sheetOrder.map(id=>{const s=slotOf(id);return el('span',{},step(id,-1,'Move '+s.label+' earlier'),badge(s.label,s.color),step(id,1,'Move '+s.label+' later'))}):[]);
}
function keepSheetSetup(){
 const settings={};if($id('slSheetOrder').value)settings.print_sequence=$id('slSheetOrder').value;if($id('slSheetVase').value)settings.spiral_mode=$id('slSheetVase').value;
 const custom=!$id('slSheetFirst').hidden&&$id('slSheetFirstMode').value==='own',colors=usedColors(),first=custom?sheetOrder.flatMap(s=>colors.filter(c=>ui.colors[c.id]===s).map(c=>c.id)):$id('slSheetFirst').hidden?setupOf().first:null;
 (ui.titles??={})[ui.at]=$id('slSheetTitleIn').value.replace(/\s+/g,' ').trim();keepSetup({locked:setupOf().locked,plate:$id('slSheetType').value,settings,first});$id('slSheetDialog').close();if(towerNeeded()&&!ui.tower)placeTower();commit();
 const items=itemsOn(),near=oneByOne(items.length);if(near&&crowded(items,near))toast('The models are too close together to print one by one. Use Auto arrange.');
}

// ---- plate: where things are ----
const bedCentre=()=>[options.bed.x+options.bed.width/2,options.bed.y+options.bed.depth/2];
const footprint=item=>view.foot(objectOf(item).id,matrixOf(item));
function boxOf(item,gap=0){const f=footprint(item);return[item.x-f.w/2-gap,item.y-f.d/2-gap,item.x+f.w/2+gap,item.y+f.d/2+gap]}
const towerNeeded=()=>usedSlots().length>1&&!slotOf(usedSlots()[0])?.external&&processValue('enable_prime_tower')==='1'&&!(processValue('print_sequence')==='by object'&&itemsOn().length>1);
/** The tower's outline relative to its position: measured from the last slice, otherwise an estimate. */
function towerShape(){const n=usedSlots().length,known=ui.towerSize;if(known?.n===n)return known;const rib=processValue('wipe_tower_wall_type')==='rib',wide=rib?33+6*(n-2):parseFloat(processValue('prime_tower_width'))||35,deep=rib?wide:14+9*(n-1);return{dx:-4,dy:-4,w:wide+8,d:deep+8}}
function towerBox(gap=0){const s=towerShape();return[ui.tower.x+s.dx-gap,ui.tower.y+s.dy-gap,ui.tower.x+s.dx+s.w+gap,ui.tower.y+s.dy+s.d+gap]}
const crosses=(a,b)=>a[0]<b[2]-1e-6&&b[0]<a[2]-1e-6&&a[1]<b[3]-1e-6&&b[1]<a[3]-1e-6;
const inside=(b,m=0)=>{const p=options.bed;return b[0]>=p.x+m-.05&&b[1]>=p.y+m-.05&&b[2]<=p.x+p.width-m+.05&&b[3]<=p.y+p.depth-m+.05};
function blockedBox(){const e=options.bed.exclude;if(!e.length)return[];const x=e.map(p=>p[0]),y=e.map(p=>p[1]);return[[Math.min(...x),Math.min(...y),Math.max(...x),Math.max(...y)]]}
/** Nearest free spot to the middle of the plate for a w × d box, or null. */
function freeSpot(w,d,taken,margin,from=bedCentre()){
 const p=options.bed,x0=p.x+margin+w/2,x1=p.x+p.width-margin-w/2,y0=p.y+margin+d/2,y1=p.y+p.depth-margin-d/2;if(x1<x0-1e-6||y1<y0-1e-6)return null;let best=null,far=Infinity;
 const xs=new Set([clamp(from[0],x0,x1),x0,x1]),ys=new Set([clamp(from[1],y0,y1),y0,y1]);for(const t of taken){for(const x of [t[0]-w/2,t[2]+w/2])if(x>=x0&&x<=x1)xs.add(x);for(const y of [t[1]-d/2,t[3]+d/2])if(y>=y0&&y<=y1)ys.add(y)}for(let x=x0;x<=x1;x+=12)xs.add(x);for(let y=y0;y<=y1;y+=12)ys.add(y);
 for(const x of xs)for(const y of ys){const r=(x-from[0])**2+(y-from[1])**2;if(r>=far)continue;const b=[x-w/2,y-d/2,x+w/2,y+d/2];if(taken.some(t=>crosses(b,t)))continue;far=r;best=[x,y]}
 return best;
}
/** Room the print head needs around each model when they are printed one after another. */
const oneByOne=count=>count>1&&processValue('print_sequence')==='by object'?page.machine.clearance:0;
/** Room supports need between models: the same distances OrcaSlicer arranges with. */
function supportGap(items){let gap=0;for(const i of items){const g=k=>i.settings?.[k]??processValue(k);if(g('enable_support')==='1')gap=Math.max(gap,g('support_type').startsWith('tree')?24:12)}return gap}
/** Place some items without moving the others. Whatever does not fit waits beside the plate. */
function placeItems(items,fixed,withTower){
 const apart=oneByOne(items.length+fixed.length),room=supportGap([...items,...fixed]);for(const [gap,margin] of [...apart?[[apart+1,3]]:[],...room?[[room,room/2],[room/2+2,6]]:[],[6,6],[3,2],[1,0]]){const taken=[...blockedBox(),...fixed.map(i=>boxOf(i,gap))],spots=[];if(ui.tower&&!withTower&&towerNeeded())taken.push(towerBox(gap));let failed=0;
  for(const item of [...items].sort((a,b)=>{const p=footprint(a),q=footprint(b);return q.w*q.d-p.w*p.d})){const f=footprint(item),spot=freeSpot(f.w,f.d,taken,margin);if(!spot){failed++;spots.push([item,null]);continue}spots.push([item,spot]);taken.push([spot[0]-f.w/2-gap,spot[1]-f.d/2-gap,spot[0]+f.w/2+gap,spot[1]+f.d/2+gap])}
  let tower=null;if(withTower){const s=towerShape(),spot=freeSpot(s.w,s.d,taken,margin);if(spot)tower={x:spot[0]-s.w/2-s.dx,y:spot[1]-s.d/2-s.dy};else failed++}
  if(failed&&gap>1)continue;let beside=options.bed.y;for(const [item,spot] of spots){const f=footprint(item);if(spot)[item.x,item.y]=spot;else{item.x=options.bed.x+options.bed.width+12+f.w/2;item.y=beside+f.d/2;beside+=f.d+6}}if(withTower)ui.tower=tower||ui.tower||{x:options.bed.x+options.bed.width-60,y:options.bed.y+options.bed.depth-60};return failed}
}
function centreGroup(items){ // a freshly arranged group sits in the middle rather than growing to one side
 if(!items.length)return;const boxes=[...items.map(i=>boxOf(i)),...(towerNeeded()?[towerBox()]:[])],low=[Math.min(...boxes.map(b=>b[0])),Math.min(...boxes.map(b=>b[1]))],high=[Math.max(...boxes.map(b=>b[2])),Math.max(...boxes.map(b=>b[3]))],c=bedCentre(),dx=c[0]-(low[0]+high[0])/2,dy=c[1]-(low[1]+high[1])/2;
 if(!inside([low[0]+dx,low[1]+dy,high[0]+dx,high[1]+dy])||boxes.some(b=>blockedBox().some(e=>crosses(e,[b[0]+dx,b[1]+dy,b[2]+dx,b[3]+dy]))))return;for(const i of items){i.x+=dx;i.y+=dy}if(towerNeeded()){ui.tower.x+=dx;ui.tower.y+=dy}
}
function arrange(){if(!ready()||isLocked())return;const items=itemsOn(),failed=placeItems(items,[],towerNeeded()),near=oneByOne(items.length);if(!failed){centreGroup(items);if(near&&crowded(items,near))toast('There is not enough room to print these one by one. Remove some, or print by layer.')}else toast('Not everything fits on one plate. What is left over waits beside it.');commit()}
const crowded=(items,room)=>items.some((a,n)=>items.slice(n+1).some(b=>crosses(boxOf(a,room/2),boxOf(b,room/2))));
const ready=()=>!!(model&&options&&page);
const newItem=(key,at={})=>({n:ui.next++,key,p:ui.at,turn:identity(),scale:[1,1,1],x:0,y:0,settings:{},...at});
function overlap(a,b){ // separating axis test on the outlines
 for(const [p,q] of [[a,b],[b,a]])for(let i=0;i<p.length;i++){const s=p[i],e=p[(i+1)%p.length],nx=e[1]-s[1],ny=s[0]-e[0],high=Math.max(...p.map(v=>v[0]*nx+v[1]*ny)),low=Math.min(...q.map(v=>v[0]*nx+v[1]*ny));if(low>=high-1e-6*Math.hypot(nx,ny))return false}return true}
const outline=item=>{const f=footprint(item);return f.hull.map(p=>[p[0]+item.x,p[1]+item.y])};
/** Problems per item: 'out' stops slicing, 'touch' is only a warning. */
function problems(){
 const state=new Map(),items=itemsOn(),bed=options.bed,shapes=items.map(i=>({i,box:boxOf(i),hull:outline(i)})),tower=ui.tower&&towerNeeded()?towerBox():null,square=b=>[[b[0],b[1]],[b[2],b[1]],[b[2],b[3]],[b[0],b[3]]],blocked=blockedBox();
 for(const s of shapes){if(!inside(s.box)||footprint(s.i).h+(s.i.z||0)>bed.height+.05||blocked.some(b=>crosses(s.box,b)&&overlap(s.hull,square(b))))state.set(s.i.n,'out')}
 for(let a=0;a<shapes.length;a++){for(let b=a+1;b<shapes.length;b++)if(crosses(shapes[a].box,shapes[b].box)&&overlap(shapes[a].hull,shapes[b].hull))for(const s of [shapes[a],shapes[b]])if(!state.has(s.i.n))state.set(s.i.n,'touch');if(tower&&crosses(shapes[a].box,tower)&&overlap(shapes[a].hull,square(tower))){if(!state.has(shapes[a].i.n))state.set(shapes[a].i.n,'touch');state.set(TOWER,'touch')}}
 if(tower&&!inside(tower,-3))state.set(TOWER,'out');return state;
}

// ---- after a model or the printer's data arrives ----
/** Give each colour its closest spool. Different colours get different spools while there are enough, so a model keeps its pattern. */
function spreadColors(list,pool,kept=[]){
 const near=(c,s)=>distance(c.hex,s.color),free=new Set(pool),done=kept.filter(c=>c.hex&&slotOf(ui.colors[c.id])),left=new Set(list);for(const c of done)free.delete(slotOf(ui.colors[c.id]));
 const give=(c,s)=>{ui.colors[c.id]=s.id;free.delete(s);left.delete(c);done.push(c)};
 while(left.size){
  let best=null;for(const c of left){const twin=done.find(d=>distance(d.hex,c.hex)<25&&pool.includes(slotOf(ui.colors[d.id])));if(twin){best=[c,slotOf(ui.colors[twin.id])];break}for(const s of free.size?free:pool)if(!best||near(c,s)<near(...best))best=[c,s]}
  give(...best)}
}
function autoMap(){
 const loaded=options.slots.filter(s=>s.loaded&&!s.external),pool=loaded.length?loaded:options.slots.filter(s=>s.loaded);if(!pool.length)return;
 // The external spool was only a stand-in while the box reported nothing.
 if(loaded.length&&ui.standIn){for(const c of allColors())if(slotOf(ui.colors[c.id])?.external)delete ui.colors[c.id];delete ui.standIn}
 const all=allColors(),open=all.filter(c=>!slotOf(ui.colors[c.id])?.loaded);
 if(open.length&&!loaded.length)ui.standIn=true;
 for(const c of open)if(!c.hex)ui.colors[c.id]=(/^Filament \d+$/.test(c.name)?pool[all.indexOf(c)%pool.length]:pool[0]).id;
 const here=new Set(usedColors());spreadColors(open.filter(c=>c.hex),pool,all.filter(c=>!open.includes(c)&&here.has(c)));
 for(const s of options.slots)if(!options.filaments.some(f=>f.id===ui.filaments[s.id]&&(!s.material||sameType(f.type,s.material)||sameType(ui.filamentFor?.[s.id],s.material)))){ui.filaments[s.id]=s.preset;delete ui.filamentSettings[s.id];if(ui.filamentFor)delete ui.filamentFor[s.id]}
}
/** Print settings that Print Center saved in this file, if they were for this kind of printer. */
function restoreSaved(){
 const source=model.objects[0]?.source,saved=model.saved?.[source];if(!saved||saved.profile!==printer()?.profile)return;
 if(options.plates.some(p=>p.id===saved.plate))ui.plate=saved.plate;
 for(const c of model.colors){const k=/^Filament (\d+)$/.exec(c.name)?.[1],[id,hex]=saved.colors?.[k]||[],slot=slotOf(id);if(slot?.loaded&&slot.color?.toLowerCase()===hex?.toLowerCase())ui.colors[c.id]=id}
 if(!saved.settings||!options.processes.some(p=>p.id===saved.process))return;
 useProfile(saved.process);if(ownPresets().some(p=>p.id===saved.preset&&p.base===saved.process))useProfile(saved.preset);
 ui.settings={};const now={...savedPreset()?.settings,...saved.settings};for(const [k,v] of Object.entries(now))if(page.options[k]&&typeof v==='string')put(ui.settings,k,k in saved.settings?v:(page.presets.process[ui.process]?.[k]??page.defaults[k]),processBase(k));
}
const ownSettings=o=>model.saved?.[o.source]?.profile===printer()?.profile?Object.fromEntries(Object.entries(o.own).filter(([k])=>page.options[k]?.object)):{};
function settle(){
 if(!ready())return;objectsByKey=new Map(model.objects.map(o=>[keyOf(o),o]));
 if(!options.processes.some(p=>p.id===ui.process)||ui.preset&&!savedPreset())useProfile(defaultId());else if(ui.preset)ui.process=savedPreset().base;if(!options.plates.some(p=>p.id===ui.plate))ui.plate=options.plates[0].id;
 if(ui.profile&&ui.profile!==printer()?.profile&&Object.keys(ui.settings).length){ui.settings={};toast('Process changes were reset for this printer.')}ui.profile=printer()?.profile||'';
 for(const [color,slot] of Object.entries(ui.colors))if(!slotOf(slot)?.loaded)delete ui.colors[color];if(!ui.known.length)restoreSaved();autoMap();
 if(ui.old){ // drafts saved before models could be placed by hand
  const o=ui.old;delete ui.old;const s=o.settings||{},set=(k,v)=>put(ui.settings,k,v,processBase(k));if(s.infill!=null){set('sparse_infill_density',s.infill+'%');if(s.pattern)set('sparse_infill_pattern',s.infill>=100?'rectilinear':s.pattern);set('wall_loops',String(s.walls));set('brim_type',{auto:'auto_brim',outer:'outer_only',off:'no_brim'}[s.brim]||'auto_brim');set('enable_support',s.support==='off'?'0':'1');if(s.support!=='off'){set('support_type',s.support==='tree'?'tree(auto)':'normal(auto)');set('support_on_build_plate_only',s.plate_only?'1':'0')}}
  for(const [key,v] of Object.entries(o.objects||{})){ui.known.push(key);if(v.on&&objectsByKey.has(key))for(let i=0;i<Math.min(50,v.copies||1);i++)ui.items.push(newItem(key,{turn:v.turn||identity(),scale:Array(3).fill((v.scale||100)/100),fresh:true}))}}
 const live=new Set(objectsByKey.keys());ui.items=ui.items.filter(i=>live.has(i.key));for(const i of ui.items)i.p??=1;
 // The first plate of a file joins the plate being shown; its other plates are added after the existing ones.
 const split=ui.split,extra=new Map(),busy=new Set(ui.items.map(i=>i.p));delete ui.split;let missed=0; // split: drafts from before plates, which only had each file's first one
 for(const o of [...model.objects].sort((a,b)=>a.source-b.source||a.plate-b.plate)){
  const key=keyOf(o),mine=model.objects.filter(x=>x.source===o.source),first=split?mine[0].plate:Math.min(...mine.filter(x=>x.printable).map(x=>x.plate));
  if(ui.known.includes(key)&&!(split&&o.plate!==first&&!ui.items.some(i=>i.key===key)))continue;if(!ui.known.includes(key))ui.known.push(key);if(!o.printable||key.includes('.made:'))continue;
  let p=ui.at;if(o.plate!==first){const id=o.source+':'+o.plate;if(!extra.has(id)&&ui.sheets<MAX_SHEETS)extra.set(id,++ui.sheets);p=extra.get(id)}
  if(p&&ui.items.length<MAX_ITEMS){const c=bedCentre();ui.items.push(newItem(key,{p,...o.at&&!busy.has(p)?{x:c[0]+o.at[0],y:c[1]+o.at[1],...o.z<0?{z:o.z}:{},kept:true}:{fresh:true},...o.own?{settings:ownSettings(o)}:{},...partsOf(o)}))}else missed++}
 if(missed)toast(missed+(missed===1?' model was':' models were')+' left out. Find '+(missed===1?'it':'them')+' under Objects → Not on a plate.');
 const shown=ui.at,unnamed=!ui.titles;let over=false;ui.titles??={};
 for(let p=1;p<=ui.sheets;p++){goSheet(p);const items=itemsOn(),added=items.filter(i=>i.fresh),all=items.every(i=>i.fresh||i.kept);if(items.length&&all&&!ui.setups?.[p])keepSetup(fileSetup(items),p);for(const i of items){delete i.fresh;delete i.kept}if(items.length&&!ui.titles[p]&&(unnamed||all))ui.titles[p]=fileTitle(items);
  if(added.length){const all=added.length===items.length,failed=placeItems(added,items.filter(i=>!added.includes(i)),towerNeeded()&&(all||!ui.tower));if(all&&!failed)centreGroup(items);if(failed)over=true}
  else if(items.length&&items.every(i=>!inside(boxOf(i))))placeItems(items,[],towerNeeded());
  if(towerNeeded()&&!ui.tower)placeTower()}
 goSheet(shown);if(over)toast('Not everything fits on its plate. What is left over waits beside it.');
 selected=new Set([...selected].filter(n=>n===TOWER||ui.items.some(i=>i.n===n)));
 if(projectState?.library&&!ui.savedKey&&ui.items.length)ui.savedKey=editKey();
}
function placeTower(){const s=towerShape(),spot=freeSpot(s.w,s.d,[...blockedBox(),...itemsOn().map(i=>boxOf(i,6))],3);const c=spot||[options.bed.x+options.bed.width-s.w/2-3,options.bed.y+options.bed.depth-s.d/2-3];ui.tower={x:c[0]-s.w/2-s.dx,y:c[1]-s.d/2-s.dy}}

// ---- page ----
let styled=false;const addStyle=()=>{if(!styled){styled=true;document.head.append(el('style',{textContent:css}))}};
function build(){
 if(built)return;built=true;addStyle();$id('slicerView').innerHTML=markup;for(const b of $id('slicerView').querySelectorAll('[data-icon-name]'))b.append(icon(b.dataset.iconName));
 view=createViewer($id('slCanvas'));
 let pickFresh=false;const choose=fresh=>{if(!uploading&&!busyJob){pickFresh=fresh;$id('slFile').click()}};
 $id('slChoose').onclick=()=>choose(false);$id('slBrowse').onclick=()=>openPicker(false);$id('slAdd').onclick=()=>openPicker(false);$id('slOpen').onclick=()=>openPicker(true);
 $id('slSaveFile').onclick=openSave;$id('slSaveGo').onclick=()=>{if(saving.stage==='confirm')saveFile()};$id('slSaveCancel').onclick=()=>$id('slSaveDialog').close();
 $id('slSaveDialog').oncancel=e=>{if(saving?.stage==='busy')e.preventDefault()};$id('slSaveDialog').onclose=()=>{if(saving?.stage!=='busy')saving=null};
 $id('slFile').onchange=()=>{const files=[...$id('slFile').files];$id('slFile').value='';if(files.length){$id('slOpenDialog').close();addFiles(files,pickFresh)}};
 $id('slOpenUpload').onclick=()=>choose(picker.fresh);$id('slOpenClose').onclick=()=>$id('slOpenDialog').close();$id('slOpenFolder').onchange=()=>listSources();
 let typing;$id('slOpenSearch').oninput=()=>{clearTimeout(typing);typing=setTimeout(()=>listSources(),250)};
 const stage=$id('slStage');stage.addEventListener('dragover',e=>{e.preventDefault();stage.classList.add('over')});stage.addEventListener('dragleave',()=>stage.classList.remove('over'));stage.addEventListener('drop',e=>{e.preventDefault();stage.classList.remove('over');addFiles([...e.dataTransfer.files])});
 const leave=()=>{standDown();newProject();if(location.hash==='#slice')render();else location.hash='slice'};$id('slNew').onclick=leave;
 $id('slPrinter').onclick=()=>openPrinters($id('slPrinters').hidden);
 $id('slPrinters').parentElement.onkeydown=e=>{const list=$id('slPrinters'),rows=[...list.children],now=rows.indexOf(document.activeElement);if(e.key==='Escape'&&!list.hidden){openPrinters(false);$id('slPrinter').focus()}else if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();if(list.hidden){if(!$id('slPrinter').disabled)openPrinters(true)}else rows[(now+(e.key==='ArrowDown'?1:-1)+rows.length)%rows.length]?.focus()}else if(e.key==='Tab')openPrinters(false)};
 $id('slPlate').onchange=()=>{ui.plate=$id('slPlate').value;commit()};
 $id('slModel').onclick=()=>setMode('model');$id('slLayers').onclick=()=>{if(preview&&fresh())setMode('layers');else if(!$id('slGo').disabled&&!busyJob)startSlice();else toast(model?'This plate cannot be sliced yet.':'Add a model first.')};
 for(const b of $id('slStage').querySelectorAll('[data-view]'))b.onclick=()=>view.look(b.dataset.view);
 for(const b of $id('slColorBy').querySelectorAll('button'))b.onclick=()=>{for(const x of $id('slColorBy').querySelectorAll('button'))x.setAttribute('aria-pressed',String(x===b));view.colorBy=b.dataset.by;legend();view.draw()};
 $id('slLayer').oninput=()=>showLayer(+$id('slLayer').value);$id('slSingle').onclick=()=>{$id('slSingle').setAttribute('aria-pressed',String($id('slSingle').getAttribute('aria-pressed')!=='true'));showLayer(+$id('slLayer').value)};
 // process
 $id('slGlobal').onclick=()=>setScope('global');$id('slObjectsTab').onclick=()=>setScope('objects');
 const advanced=$id('slAdvanced');advanced.checked=localStorage.getItem('slicerAdvanced')!=='0';advanced.onchange=()=>{localStorage.setItem('slicerAdvanced',advanced.checked?'1':'0');processForm?.refresh();filamentForm?.refresh()};
 $id('slProcess').onchange=()=>pickProfile($id('slProcess').value);
 const pickProfile=id=>{useProfile(id);for(const k of Object.keys(ui.settings))if(ui.settings[k]===processBase(k))delete ui.settings[k];const room=supportGap(itemsOn());if(room&&itemsOn().length>1&&crowded(itemsOn(),room/2))toast('This profile prints supports, and the models are close together. Press Arrange (A) to give them room.');commit()};
 $id('slSource').onclick=e=>{const b=e.target.closest('button');if(b)pickProfile(b.dataset.profile)};
 $id('slDefault').onclick=async()=>{const id=ui.preset||ui.process,name=savedPreset()?.name||options.processes.find(p=>p.id===id)?.name;try{await api('/api/slicer',{action:'preset-default',printer:ui.printer,preset:id});options.default_preset=ui.preset;if(!ui.preset)options.default_process=id;toast('New projects for this kind of printer start with “'+name+'”');render()}catch(e){toast(e.message)}};
 $id('slResetAll').onclick=()=>{const t=thePart();if(scope==='global')ui.settings={};else if(t)t.item.ps={...t.item.ps,[t.index]:{}};else for(const i of chosen())i.settings={};commit()};$id('slSearch').oninput=()=>processForm?.search($id('slSearch').value);
 $id('slSheetCancel').onclick=()=>$id('slSheetDialog').close();$id('slSheetOk').onclick=keepSheetSetup;$id('slSheetReset').onclick=()=>{for(const id of ['slSheetType','slSheetOrder','slSheetVase','slSheetFirstMode'])$id(id).value='';drawSheetSetup()};for(const id of ['slSheetVase','slSheetOrder','slSheetFirstMode'])$id(id).onchange=drawSheetSetup;$id('slSheetTitleIn').onkeydown=e=>{if(e.key==='Enter')keepSheetSetup()};
 $id('slSavePreset').onclick=()=>{$id('slPresetName').value=savedPreset()?.name||'';$id('slPresetError').hidden=true;$id('slPresetDialog').showModal()};$id('slPresetCancel').onclick=()=>$id('slPresetDialog').close();$id('slPresetName').onkeydown=e=>{if(e.key==='Enter')$id('slPresetSave').click()};
 $id('slPresetSave').onclick=async()=>{try{const row=await api('/api/slicer',{action:'preset-save',printer:ui.printer,name:$id('slPresetName').value,base:ui.process,settings:{...savedPreset()?.settings,...ui.settings}});options.saved=[...options.saved.filter(p=>p.name.toLowerCase()!==row.name.toLowerCase()),row];if(savedPreset()?.id===options.default_preset&&savedPreset()?.name.toLowerCase()===row.name.toLowerCase())options.default_preset=row.id;ui.preset=row.id;ui.settings={};$id('slPresetDialog').close();toast('Saved “'+row.name+'”');commit()}catch(e){$id('slPresetError').hidden=false;$id('slPresetError').textContent=e.message}};
 $id('slDeletePreset').onclick=async()=>{const p=savedPreset();if(!p||!confirm('Delete the preset “'+p.name+'”?'))return;try{await api('/api/slicer',{action:'preset-delete',preset:p.id});options.saved=options.saved.filter(x=>x!==p);ui.settings={...p.settings,...ui.settings};ui.preset='';commit()}catch(e){toast(e.message)}};
 // tools
 $id('slOrient').onclick=()=>autoPlace(chosen());$id('slArrange').onclick=arrange;for(const [id,name] of [['slMove','move'],['slRotate','rotate'],['slScale','scale'],['slLay','lay'],['slPaint','paint'],['slSupports','supports'],['slSeam','seam'],['slShape','shape'],['slCut','cut'],['slBoolean','boolean'],['slText','text'],['slSvg','svg'],['slMeasure','measure'],['slClone','clone']])$id(id).onclick=()=>setTool(tool===name?'':name);
 $id('slMore').onclick=()=>{const r=$id('slMore').getBoundingClientRect();openMenu(null,r.left,r.bottom+8,true)};$id('slDelete').onclick=removeSelected;$id('slUndo').onclick=()=>travel(past,future);$id('slRedo').onclick=()=>travel(future,past);
 $id('slGo').onclick=startSlice;$id('slCancel').onclick=startSlice;$id('slError').onclick=()=>showError('');
 $id('slName').onchange=async()=>{try{projectState=await api('/api/slicer',{action:'rename',project,name:$id('slName').value})}catch(e){toast(e.message);$id('slName').value=projectState.name}};
 $id('slDownload').onclick=()=>{const a=el('a',{href:'/api/slicer/download?id='+project,download:''});document.body.append(a);a.click();a.remove()};
 $id('slSend').onclick=async()=>{const b=$id('slSend');b.disabled=true;try{const name=await send();toast('Sent '+name+' to '+printer().name)}catch(e){toast(e.message)}finally{b.disabled=false;b.textContent='Send to printer'}};
 $id('slSave').onclick=async()=>{const b=$id('slSave');b.disabled=true;try{await api('/api/slicer',{action:'library',project});toast('Saved to the Model library')}catch(e){toast(e.message)}finally{b.disabled=false}};
 $id('slPrint').onclick=openPrint;$id('slPrintCancel').onclick=()=>$id('slicerPrint').close();$id('slPrintStart').onclick=startPrint;$id('slPrintSend').onclick=sendOnly;$id('slPrintRefresh').onclick=checkPrinter;Object.assign($id('slPrintPrinter').dataset,{spools:'printer'});$id('slPrintPrinter').setAttribute('aria-haspopup','menu');$id('slPrintPrinter').onclick=choosePrinter;$id('slPrintImage').onerror=()=>{$id('slPrintImage').hidden=true};
 $id('slPrintEdit').onclick=()=>{job_.naming=true;renderSend();const i=$id('slPrintRename');i.value=projectState.name;i.focus();i.select()};
 const named=async keep=>{if(!job_?.naming)return;job_.naming=false;const name=$id('slPrintRename').value.trim();try{if(keep&&name&&name!==projectState.name){projectState=await api('/api/slicer',{action:'rename',project,name});render()}}catch(e){job_.error=e.message}renderSend()};
 $id('slPrintRename').onblur=()=>named(true);$id('slPrintRename').onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();named(true)}else if(e.key==='Escape'){e.preventDefault();e.stopPropagation();named(false)}};
 $id('slFilamentClose').onclick=()=>$id('slFilamentDialog').close();$id('slFilamentReset').onclick=()=>{delete ui.filamentSettings[editingSlot];filamentForm.refresh();commit()};$id('slFilamentDialog').onclose=()=>{editingSlot=null;filamentForm=null;$id('slFilamentForm').replaceChildren()};
 // plate interaction
 view.on={...painter,...modelPointer,sign:()=>{if(!busyJob)renameSheet()},plate:name=>{if(busyJob)return toast('Wait until slicing is done.');({remove:()=>ui.sheets>1?removeSheet():toast('A project needs at least one plate.'),orient:()=>autoPlace(),arrange,lock:toggleLock,settings:openSheetSetup,front:sheetToFront})[name]()},select(n,more){closeMenu();if(tool==='boolean')more=true;partAt=null;if(n==null){if(!more)selected.clear()}else if(more){selected.has(n)?selected.delete(n):selected.add(n)}else if(!selected.has(n)||selected.size>1)selected=new Set([n]);render()},isSelected:n=>selected.has(n),
  grab:()=>editing?[]:thePart()?{part:true}:[...chosen().map(i=>({i,x:i.x,y:i.y})),...(selected.has(TOWER)&&ui.tower?[{i:ui.tower,x:ui.tower.x,y:ui.tower.y}]:[])],
  drag(start,dx,dy){if(start.part){if(!busyJob&&partAt){view.partShift={...partAt,d:[dx,dy,0]};view.draw()}return}const b=options.bed;for(const s of start){s.i.x=clamp(s.x+dx,b.x-40,b.x+b.width+40);s.i.y=clamp(s.y+dy,b.y-40,b.y+b.depth+40)}scene();gizmoValues()},drop(){const s=view.partShift,t=thePart();if(s&&t){if(!busyJob)changePart(t,{move:s.d}).then(()=>{view.partShift=null;view.draw()});return}if(!editing)commit()},
  gripDown,gripMove,gripUp,...layPointer,menu:openMenu};view.grips=grips;view.patches=patches;view.halves=()=>{const i=tool==='cut'&&cut&&cut.mode==='plane'&&!cut.adding&&!editing?cutItem():null;return i&&{n:i.n,at:[...cut.axes[2],dotp(cut.axes[2],cutPoint())]}};
 document.addEventListener('keydown',keys);document.addEventListener('pointerdown',e=>{if(!e.target.closest?.('.slpick'))openPrinters(false);if(!$id('slMenu').contains(e.target))closeMenu()});
 document.addEventListener('visibilitychange',()=>{if(active&&!document.hidden&&options)loadOptions();if(document.hidden&&project)storePaint().catch(()=>{})});
 new ResizeObserver(()=>view.draw()).observe(stage);window.addEventListener('resize',fit);
}
function fit(){if(active)$id('slicerView').style.setProperty('--sltop',Math.round($id('slWork').getBoundingClientRect().top+window.scrollY)+'px');if(ui)centre()}

function keys(e){
 if(active&&(e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='s'&&projectState?.library){e.preventDefault();if(!$id('slSaveFile').disabled&&!document.querySelector('dialog[open]'))openSave();return}
 if(!active||!ready()||e.target.closest?.('input,select,textarea,dialog')||document.querySelector('dialog[open]')||editing)return;const k=e.key.toLowerCase(),mod=e.ctrlKey||e.metaKey;
 if(grip){if(k==='escape')gripCancel();if(!['control','shift','alt','meta'].includes(k))e.preventDefault();return} // one thing at a time while a handle is held
 if(mode==='layers'){if(k==='arrowup'||k==='arrowdown'){e.preventDefault();const s=$id('slLayer');s.value=+s.value+(k==='arrowup'?1:-1)*(e.shiftKey?10:1);showLayer(+s.value)}return}
 const nudge=(dx,dy)=>{const t=thePart();if(t){changePart(t,{move:[dx,dy,0]});return}for(const i of chosen()){i.x+=dx;i.y+=dy}if(selected.has(TOWER)&&ui.tower){ui.tower.x+=dx;ui.tower.y+=dy}commit()},step=e.shiftKey?1:10;
 const act=mod?{z:()=>e.shiftKey?travel(future,past):travel(past,future),y:()=>travel(future,past),a:()=>{selected=new Set(itemsOn().map(i=>i.n));render()},d:()=>cloneItems(1),k:()=>cloneItems(1),c:()=>{copied=chosen().map(i=>i.n)},v:()=>{const from=ui.items.filter(i=>copied.includes(i.n)&&objectOf(i));if(from.length)cloneItems(1,from)}}[k]
  :{delete:()=>thePart()?removePart(thePart()):removeSelected(),backspace:()=>thePart()?removePart(thePart()):removeSelected(),escape:()=>{closeMenu();if(tool)setTool('');else if(partAt){partAt=null;render()}else{selected.clear();render()}},c:()=>setTool(tool==='cut'?'':'cut'),b:()=>setTool(tool==='boolean'?'':'boolean'),t:()=>setTool(tool==='text'?'':'text'),u:()=>setTool(tool==='measure'?'':'measure'),a:arrange,q:()=>autoPlace(chosen()),m:()=>setTool(tool==='move'?'':'move'),r:()=>setTool(tool==='rotate'?'':'rotate'),s:()=>setTool(tool==='scale'?'':'scale'),f:()=>setTool(tool==='lay'?'':'lay'),n:()=>setTool(tool==='paint'?'':'paint'),l:()=>setTool(tool==='supports'?'':'supports'),p:()=>setTool(tool==='seam'?'':'seam'),...Object.fromEntries(options.slots.filter(s=>s.loaded).slice(0,9).map((s,i)=>[String(i+1),()=>pickSpool(s)])),...painting()?{e:()=>{if(marking())brush.act=brush.act==='erase'?'enforce':'erase';else brush.erase=!brush.erase;view.glow=null;render()},...Object.fromEntries(toolKinds().map(kind=>[PAINT_TOOLS[kind][1].toLowerCase(),()=>setBrushKind(kind)]))}:{},arrowleft:()=>nudge(-step,0),arrowright:()=>nudge(step,0),arrowup:()=>nudge(0,step),arrowdown:()=>nudge(0,-step),pageup:()=>turnBy(45),pagedown:()=>turnBy(-45)}[k];
 if(!act||mod&&['c'].includes(k)&&String(getSelection()))return;if(k.startsWith('arrow')&&!selected.size)return;e.preventDefault();act();
}
let copied=[];

// ---- editing the selection ----
function setTool(name){gripCancel();if(mode==='layers')setMode('model');stopModelTool();if(tool!==name)stopPainting();tool=name;grip=null;layOver=facet=null;if(['move','rotate','scale','lay'].includes(name)&&!selected.size&&itemsOn().length===1)selected=new Set([itemsOn()[0].n]);brush=BRUSHES[name]||BRUSHES.paint;view.tool=painting()?'paint':name;view.marks=!!marking();if(painting())startPainting();else stopPainting();if(MODEL_TOOLS[name])startModelTool(name);render()}
function removeSelected(){if(editing||!chosen().length)return;const gone=new Set(chosen().map(i=>i.n));ui.items=ui.items.filter(i=>!gone.has(i.n));selected.clear();commit()}
const copyOf=(i,at)=>newItem(i.key,{turn:i.turn.map(r=>[...r]),scale:[...i.scale],settings:{...i.settings},...i.z?{z:i.z}:{},...i.ps?{ps:JSON.parse(JSON.stringify(i.ps))}:{},...i.as?{as:{...i.as}}:{},...Object.fromEntries(CHANNELS.filter(c=>i[c]).map(c=>[c,i[c]])),...at});
function cloneItems(count,from=chosen()){
 if(!from.length)return toast('Select a model to clone.');const room=MAX_ITEMS-ui.items.length;if(from.length*count>room){toast('Up to '+MAX_ITEMS+' objects fit in one project.');count=Math.floor(room/from.length);if(count<1)return}
 const added=[];for(let n=0;n<count;n++)for(const i of from)added.push(copyOf(i));const failed=placeItems(added,itemsOn(),false);ui.items.push(...added);selected=new Set(added.map(i=>i.n));if(failed)toast(failed+(failed===1?' copy does':' copies do')+' not fit on the plate. Try Arrange.');commit();
}
const turnBy=degrees=>{const t=thePart();if(t)changePart(t,{matrix:turning([0,0,1],degrees*Math.PI/180)});else spinBy([0,0,1],degrees)};
function spinBy(axis,degrees){const b=heldBox();if(!b)return;turnItems(chosen().map(i=>({i,x:i.x,y:i.y,turn:i.turn})),axis,degrees*Math.PI/180,middle(b.low,b.high));commit()}
function layFlat(item,normal){standOn(item,unit([0,1,2].map(c=>[0,1,2].reduce((s,r)=>s+normal[r]/item.scale[r]*item.turn[r][c],0))));selected=new Set([item.n]);partAt=null;layOver=facet=null;commit()}
/** Turn an item the short way round until the direction n, as it lies now, points down. */
function standOn(item,n){delete item.z;const down=[0,0,-1],axis=cross(n,down),sin=Math.hypot(...axis),cos=dotp(n,down);if(sin>1e-6)item.turn=multiply(item.turn,turning(axis.map(v=>v/sin),Math.atan2(sin,cos)));else if(cos<0)item.turn=multiply(item.turn,[[1,0,0],[0,-1,0],[0,0,-1]])}
/** The side of an item that prints best facing down: little to support, a wide base, not too tall. All measures are relative to the model's size. */
function bestSide(item){
 const m=matrixOf(item),parts=view.parts(objectOf(item).id).map(({v,f})=>{const w=new Float32Array(v.length);for(let i=0;i<v.length;i+=3)for(let c=0;c<3;c++)w[i+c]=v[i]*m[0][c]+v[i+1]*m[1][c]+v[i+2]*m[2][c];return{w,f,n:new Float32Array(f.length),a:new Float32Array(f.length/3)}}),bins=new Map();let all=0,volume=0;
 for(const{w,f,n,a}of parts)for(let i=0;i<f.length;i+=3){const p=f[i]*3,q=f[i+1]*3,r=f[i+2]*3,ax=w[q]-w[p],ay=w[q+1]-w[p+1],az=w[q+2]-w[p+2],bx=w[r]-w[p],by=w[r+1]-w[p+1],bz=w[r+2]-w[p+2],x=ay*bz-az*by,y=az*bx-ax*bz,z=ax*by-ay*bx,l=Math.hypot(x,y,z);if(!(l>1e-9))continue;volume+=x*w[p]+y*w[p+1]+z*w[p+2];n[i]=x/l;n[i+1]=y/l;n[i+2]=z/l;a[i/3]=l/2;all+=l/2;
  const key=Math.round(x/l*50)*10201+Math.round(y/l*50)*101+Math.round(z/l*50);let b=bins.get(key);if(!b)bins.set(key,b=[0,0,0,0]);b[0]+=x/2;b[1]+=y/2;b[2]+=z/2;b[3]+=l/2}
 if(!all)return null;const out=volume<0?-1:1,groups=[...bins.values()].map(b=>({n:unit(b.slice(0,3)).map(v=>v*out),a:b[3]})).sort((a,b)=>b.a-a.a),tries=[[0,0,-1]];
 for(const n of[...groups.slice(0,60).map(g=>g.n),[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1]])if(tries.length<40&&!tries.some(t=>dotp(t,n)>.9998))tries.push(n);
 let best=null;for(const d of tries){
  let low=-Infinity,high=Infinity,base=0,hang=0;for(const{w}of parts)for(let i=0;i<w.length;i+=3){const h=w[i]*d[0]+w[i+1]*d[1]+w[i+2]*d[2];if(h>low)low=h;if(h<high)high=h}
  for(const{w,f,n,a}of parts)for(let i=0;i<f.length;i+=3){if((n[i]*d[0]+n[i+1]*d[1]+n[i+2]*d[2])*out<.999)continue;const p=f[i]*3;if(w[p]*d[0]+w[p+1]*d[1]+w[p+2]*d[2]>low-.05)base+=a[i/3]}
  for(const g of groups){const k=dotp(g.n,d);if(k>.72)hang+=g.a*k}const tall=low-high,score=10*Math.max(0,hang-base)/all+.3*Math.min(30,tall/Math.sqrt(base+1e-6))+(tall>options.bed.height?50:0)-(d===tries[0]?.1:0);if(!best||score<best.score)best={d,score}}
 return best.d;
}
/** Put the best side down: the given models, or everything on the plate. */
function autoPlace(list=[]){
 if(!ready()||busyJob||mode!=='model')return;const all=itemsOn(),items=list.length?list:all;if(!items.length||isLocked())return;let turned=0;
 for(const item of items){const d=bestSide(item);if(d&&d[2]>-.99996){standOn(item,d);turned++}}
 if(!turned)return toast(items.length===1?'This model already has its best side down.':'All models already have their best side down.');
 const text=turned===1?'1 model turned':turned+' models turned';if(!problems().size){commit();toast(text);return}
 if(items.length===all.length){arrange();if(!problems().size)toast(text+' and the plate arranged')}else{if(placeItems(items,all.filter(i=>!items.includes(i)),false))toast('Not everything fits on this plate. What is left over waits beside it.');commit()}
}
const sub=(a,b)=>a.map((v,i)=>v-b[i]),dotp=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2],cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]],unit=a=>{const l=Math.hypot(...a)||1;return a.map(v=>v/l)};
// Which of the model's own axes points along a plate axis; exact while it is turned in 90° steps.
const ownAxis=(item,world)=>{const rest=[0,1,2].map(r=>Math.abs(item.turn[r][world]));return rest.indexOf(Math.max(...rest))};
let uniform=true;
function scaleTo(world,factor){const own=ownFrame();for(const i of chosen()){if(uniform)i.scale=i.scale.map(v=>clamp(v*factor,.001,1000));else{const a=own?world:ownAxis(i,world);i.scale[a]=clamp(i.scale[a]*factor,.001,1000)}}commit()}

// ---- handles on the model: arrows, rings and boxes to drag, as in OrcaSlicer ----
const SPACE=[[1,0,0],[0,1,0],[0,0,1]],AXIS_INK=[[.88,.1,.12],[.04,.72,.1],[.17,.34,1]],CORNER_INK=[.1,.78,.8],HEIGHT_INK=[.95,.84,.08];
const add3=(p,d,k=1)=>[0,1,2].map(c=>p[c]+d[c]*k),byTurn=(p,m)=>[0,1,2].map(c=>p[0]*m[0][c]+p[1]*m[1][c]+p[2]*m[2][c]);
let grip=null,byObject=false;
/** How far along the line p + t·d the pointer is; null when looking along that line. */
const along=(e,p,d)=>{const{eye,ray}=view.ray(e),w=sub(eye,p),b=dotp(ray,d),k=1-b*b;return k<.004?null:(dotp(w,d)-b*dotp(w,ray))/k};
/** Around what is selected: {low, high}. */
function heldBox(withTower=false){
 const t=thePart();if(t){const b=view.partBox(t.item.n,t.index);return b&&{low:b[0],high:b[1]}}
 const boxes=chosen().map(i=>{const f=footprint(i),z=i.z||0;return[[i.x-f.w/2,i.y-f.d/2,z],[i.x+f.w/2,i.y+f.d/2,z+f.h]]});if(withTower&&selected.has(TOWER)&&ui.tower&&towerNeeded()){const b=towerBox();boxes.push([[b[0],b[1],0],[b[2],b[3],5]])}
 return boxes.length?{low:[0,1,2].map(c=>Math.min(...boxes.map(b=>b[0][c]))),high:[0,1,2].map(c=>Math.max(...boxes.map(b=>b[1][c])))}:null;
}
/** A model that lies at an angle is scaled along its own directions, as are all in "Object coordinates". */
const straight=item=>item.turn.every(r=>r.every(v=>Math.abs(v)<1e-4||Math.abs(v)>.9999));
const ownFrame=()=>{const items=chosen();return!thePart()&&items.length===1&&(byObject||!straight(items[0]))?items[0]:null};
const ownFoot=item=>view.foot(objectOf(item).id,item.scale.map((s,r)=>[0,1,2].map(c=>c===r?s:0)));
const ownMiddle=item=>{const f=ownFoot(item);return byTurn([f.mid[0],f.mid[1],f.low+f.h/2],item.turn)};
const sizesOf=item=>{if(ownFrame()!==item)return sizeOf(item);const f=ownFoot(item);return[f.w,f.d,f.h]};
/** The box that the scale handles sit on: its middle, directions and half sizes. */
function scaleBox(){
 const own=ownFrame();if(own){const f=ownFoot(own),whole=footprint(own),m=ownMiddle(own);return{c:[own.x-whole.mid[0]+m[0],own.y-whole.mid[1]+m[1],(own.z||0)-whole.low+m[2]],axes:own.turn,half:[f.w/2,f.d/2,f.h/2]}}
 const b=heldBox();return b&&{c:middle(b.low,b.high),axes:SPACE,half:b.high.map((v,c)=>(v-b.low[c])/2)};
}
/** One ring per direction, each with a handle that turns it. */
function ringGrips(out,frames){
 for(const f of frames){const on=grip?.id===f.id;if(grip&&!on)continue;const g=on?grip.frame:f,v=cross(g.n,g.u),t=on?grip.angle:0,dir=a=>add3(g.u.map(k=>k*Math.cos(a)),v,Math.sin(a)),at=(a,r)=>add3(g.c,dir(a),r*g.r);
  out.rings.push({id:f.id,ink:f.ink,points:Array.from({length:73},(_,i)=>at(i*Math.PI/36,1))});out.lines.push({points:[g.c,at(t,1.15)],ink:f.ink});out.grips.push({id:f.id,kind:'twist',at:at(t,1.15),dir:cross(g.n,dir(t)),ink:f.ink,frame:f});
  if(on){const marks=[];for(let i=0;i<72;i++)marks.push(at(i*Math.PI/36,1),at(i*Math.PI/36,i%2?1.05:1.1));for(let i=0;i<8;i++)marks.push(at(i*Math.PI/4,1/3),at(i*Math.PI/4,2/3));out.lines.push({points:marks,ink:f.ink,px:1},{points:[g.c,at(0,1.15)],ink:f.ink,px:1});const arc=[],n=Math.ceil(Math.abs(t)/.09);for(let i=0;i<n;i++)arc.push(at(t*i/n,1.15),at(t*(i+1)/n,1.15));if(n)out.lines.push({points:arc,ink:[1,.5,.1],px:3})}}
}
/** What to draw over the model for the tool in use: {lines, rings, grips}. */
function grips(){
 if(!active||mode!=='model'||editing||!ready()||busyJob&&(partAt||tool==='cut'))return null;const out={lines:[],rings:[],grips:[]},shown=(id,at,dir)=>grip?grip.id===id:!dir||Math.abs(dotp(view.ray0(at),dir))<.97;
 if(tool==='cut'){const i=cutItem();if(!i||!cut||cut.adding)return null;const f=footprint(i),r=Math.hypot(f.w,f.d,f.h)/2+5,c=cutPoint(),[u,v,n]=cut.axes;ringGrips(out,[{id:'cutu',c,r,n:u,u:v.map(k=>-k),ink:AXIS_INK[0]},{id:'cutv',c,r,n:v,u:n,ink:AXIS_INK[1]},{id:'cutn',c,r,n,u,ink:AXIS_INK[2]}]);
  const tip=add3(c,n,r*.5);if(shown('height',tip,n)){const at=tip;out.lines.push({points:[c,at],ink:HEIGHT_INK});out.grips.push({id:'height',kind:'cube',at,axes:cut.axes,dir:n,ink:HEIGHT_INK})}return out}
 if(tool==='move'){const b=heldBox(true);if(!b)return null;const c=middle(b.low,b.high);for(let a=0;a<(chosen().length||thePart()?3:2);a++){const id='move'+a,at=[...c];at[a]=b.high[a];if(!shown(id,at,SPACE[a]))continue;at[a]+=20*view.perPixel(at);out.lines.push({points:[c,at],ink:AXIS_INK[a],dash:7});out.grips.push({id,kind:'arrow',at,dir:SPACE[a],ink:AXIS_INK[a],axis:a})}return out}
 if(tool==='rotate'){const b=heldBox();if(!b)return null;const c=middle(b.low,b.high),r=Math.hypot(...sub(b.high,b.low))/2+5;ringGrips(out,[[0,-1,0],[0,0,1],[1,0,0]].map((u,a)=>({id:'turn'+a,c,r,n:SPACE[a],u,ink:AXIS_INK[a]})));return out}
 if(tool!=='scale')return null;const b=scaleBox();if(!b)return null;const at=(x,y,z)=>[x,y,z].reduce((p,k,a)=>add3(p,b.axes[a],k*b.half[a]),b.c),foot=at(0,0,-1),corner=[[-1,-1],[1,-1],[1,1],[-1,1]],put=(id,p,ink,more)=>{const dir=more.scales.length>1?unit(sub(p,foot)):b.axes[more.scales[0]].map(v=>v*more.sign[more.scales[0]]);if(!shown(id,p,dir))return;
  // A side that points up moves twice as far, because the bottom stays on the plate.
  const a=more.scales[0],half=b.half[a],reach=more.scales.length>1?Math.hypot(...sub(p,foot)):half*Math.max(.5,1+dir[2]*Math.abs(dir[2]));out.grips.push({id,kind:'cube',at:p,axes:b.axes,dir,reach,twice:more.scales.length>1?reach*2:half*2,ink,...more})};
 corner.forEach(([x,y],i)=>{const[p,q]=corner[(i+1)%4];out.lines.push({points:[at(x,y,-1),at(p,q,-1)],ink:AXIS_INK[i%2?0:1],dash:7});put('corner'+i,at(x,y,-1),CORNER_INK,{sign:[x,y,0],scales:[0,1,2]})});
 if(thePart()||chosen().length<2||chosen().every(straight)){for(const s of[-1,1]){put('x'+s,at(s,0,-1),AXIS_INK[0],{sign:[s,0,0],scales:[0]});put('y'+s,at(0,s,-1),AXIS_INK[1],{sign:[0,s,0],scales:[1]})}put('top',at(0,0,1),AXIS_INK[2],{sign:[0,0,1],scales:[2]})}
 return out;
}
/** Where the pointer is around a ring: {angle, far: distance from the middle in ring sizes}. A ring seen from the side is a line, so there one ring size along that line is one radian, whatever part was grabbed. */
function aroundRing(e,g){
 const{c,n,u,r}=g.frame;if(g.flat==null){const to=unit(sub(view.ray(e).eye,c)),lean=dotp(to,n);g.flat=Math.abs(lean)<.12;if(g.flat){const near=add3(c,unit(add3(to,n,-lean)),r),way=cross(n,unit(sub(near,c))),q=view.screen(...near),w=view.screen(...add3(near,way,r*.02));g.pull=[(w[0]-q[0])/.02,(w[1]-q[1])/.02]}}
 if(g.flat){const k=g.pull[0]**2+g.pull[1]**2;return k>1?{angle:((e.clientX-g.x)*g.pull[0]+(e.clientY-g.y)*g.pull[1])/k,far:0}:null}
 const p=view.onPlane(e,c,n);if(!p)return null;const d=sub(p,c);return{angle:Math.atan2(dotp(d,cross(n,u)),dotp(d,u)),far:Math.hypot(...d)/r};
}
function gripDown(e,g){
 const t=thePart(),items=chosen(),start=items.map(i=>({i,x:i.x,y:i.y,z:i.z||0,turn:i.turn,scale:[...i.scale]})),base={...g,x:e.clientX,y:e.clientY,start,part:t,angle:0,moved:false};
 if(g.kind==='twist'){const from=aroundRing(e,base);if(!from)return false;grip={...base,from:from.angle,axes:cut?.axes,pos0:cut?.pos,side0:cut?.side,tilt0:cut&&{...cut.tilt}}}
 else{const from=along(e,g.at,g.dir);if(from==null)return false;grip={...base,from,box:tool==='scale'?scaleBox():null,pos:cut?.pos,tower:selected.has(TOWER)&&ui.tower&&towerNeeded()?{...ui.tower}:null}}
 return true;
}
function gripMove(e){
 const g=grip;if(!g)return;const say=text=>{$id('slHint').textContent=text},preview=d=>{view.partShift={n:g.part.item.n,index:g.part.index,d:[0,0,0],...d};g.change=d;view.draw()};
 if(g.kind==='twist'){
  const now=aroundRing(e,g);if(!now)return;let turn=now.angle-g.from;turn=Math.atan2(Math.sin(turn),Math.cos(turn));
  // As in OrcaSlicer: 45° steps in the inner zone and 5° steps on the scale. Whole degrees elsewhere, or exact with Shift.
  const step=now.far>1/3&&now.far<2/3?45:now.far>.93&&now.far<1.1?5:e.shiftKey?0:1;if(step)turn=Math.round(turn*180/Math.PI/step)*step*Math.PI/180;g.angle=turn;g.moved=true;const words=tidy(turn*180/Math.PI)+'°';
  if(g.id.startsWith('cut')){cut.axes=multiply(g.axes,turning(g.frame.n,turn));tiltFromAxes(g);syncPanel();say(words);return}
  if(g.part)preview({matrix:turning(g.frame.n,turn)});else{turnItems(g.start,g.frame.n,turn,g.frame.c);scene()}
  const field=$id('slGizmo').querySelector('input[data-value=turn'+'XYZ'[g.id[4]]+']');if(field)field.value=tidy(turn*180/Math.PI);say(words);return}
 const t=along(e,g.at,g.dir);if(t==null)return;let d=t-g.from;g.moved=true;
 if(g.id==='height'){if(e.shiftKey)d=Math.round(d);cut.pos=+clamp(g.pos+d,cut.low,cut.high).toFixed(2);syncPanel();view.draw();say('Height '+tidy(cutPoint()[2])+' mm');return}
 if(g.kind==='arrow'){if(e.shiftKey)d=Math.round(d);const a=g.axis,b=options.bed;d=+d.toFixed(3);
  if(g.part)preview({move:SPACE[a].map(k=>k*d),d:SPACE[a].map(k=>k*d)});
  else{for(const s of g.start){if(a===0)s.i.x=clamp(s.x+d,b.x-40,b.x+b.width+40);else if(a===1)s.i.y=clamp(s.y+d,b.y-40,b.y+b.depth+40);else{s.i.z=clamp(s.z+d,.1-footprint(s.i).h,0)}}if(g.tower&&a<2){const k=a?'y':'x';ui.tower[k]=g.tower[k]+d}scene();gizmoValues()}
  if(a===2&&!g.part){const z=g.start[0].i.z;say(z<-.005?tidy(-z)+' mm under the plate':'On the plate')}else say('XYZ'[a]+' '+(d>0?'+':'')+tidy(d)+' mm');return}
 // Scale: the opposite side moves too, unless Ctrl keeps it where it is. The bottom stays on its height.
 const{box}=g,keep=(e.ctrlKey||e.metaKey)&&g.id!=='top',scales=keep&&g.scales.length>1?[0,1]:g.scales,reach=keep?g.twice:g.reach;let k=1+d/reach;if(e.shiftKey)k=Math.round(k/.05)*.05;
 const least=Math.max(...scales.map(a=>.1/Math.max(.1,box.half[a]*2)),...g.start.flatMap(s=>s.scale.map(v=>.001/v))),most=Math.min(...g.start.flatMap(s=>s.scale.map(v=>1000/v)),1000);k=clamp(k,least,most);
 const by=[0,1,2].map(a=>scales.includes(a)?k:1),push=keep?[0,1].reduce((p,a)=>add3(p,box.axes[a],g.sign[a]*box.half[a]*(by[a]-1)),[0,0,0]):[0,0,0];
 if(g.part)preview({matrix:by.map((v,r)=>[0,1,2].map(c=>c===r?v:0)),move:[push[0],push[1],(by[2]-1)*box.half[2]],d:[push[0],push[1],(by[2]-1)*box.half[2]]});
 else{const own=ownFrame();for(const s of g.start){s.i.scale=[...s.scale];if(own)s.i.scale=s.scale.map((v,a)=>v*by[a]);else if(scales.length===3)s.i.scale=s.scale.map(v=>v*k);else for(const a of scales){const r=ownAxis(s.i,a);s.i.scale[r]=s.scale[r]*by[a]}
   if(own){const whole=footprint(s.i),m=ownMiddle(s.i);s.i.x=box.c[0]+push[0]+whole.mid[0]-m[0];s.i.y=box.c[1]+push[1]+whole.mid[1]-m[1]}else{s.i.x=box.c[0]+(s.x-box.c[0])*by[0]+push[0];s.i.y=box.c[1]+(s.y-box.c[1])*by[1]+push[1]}}scene();gizmoValues()}
 say(tidy(k*100)+'% · '+box.half.map((h,a)=>(h*2*by[a]).toFixed(1)).join(' × ')+' mm');
}
/** Stop a drag half-way: everything goes back to where it was. */
function gripCancel(){
 const g=grip;if(!g)return;grip=null;view.partShift=null;for(const s of g.start){Object.assign(s.i,{x:s.x,y:s.y,turn:s.turn,scale:[...s.scale]});if(s.z)s.i.z=s.z;else delete s.i.z}if(g.tower)ui.tower={...ui.tower,...g.tower};
 if(cut&&tool==='cut'){if(g.kind==='twist'){cut.axes=g.axes;cut.pos=g.pos0;cut.side=g.side0;cut.tilt=g.tilt0;aimCut()}else if(g.pos!=null)cut.pos=g.pos}
 if(ready())scene();$id('slHint').textContent='';render();view.draw();
}
function gripUp(){
 const g=grip;grip=null;if(!g)return;if(!g.moved){view.draw();return}if(tool==='cut'){render();return}
 if(!g.part){commit();return}const{matrix,move}=g.change||{};if(busyJob||!matrix&&!move){view.partShift=null;view.draw();return}changePart(g.part,{...matrix?{matrix}:{},...move?{move:move.map(v=>+v.toFixed(4))}:{}}).then(()=>{view.partShift=null;view.draw()});
}
/** Turn models; several together also go round their middle when they turn on the plate. */
function turnItems(start,axis,angle,c){
 const m=turning(axis,angle),cos=Math.cos(angle),sin=Math.sin(angle)*Math.sign(axis[2]);for(const s of start){s.i.turn=multiply(s.turn,m);if(c&&start.length>1&&Math.abs(axis[2])>.999){const x=s.x-c[0],y=s.y-c[1];s.i.x=c[0]+x*cos-y*sin;s.i.y=c[1]+x*sin+y*cos}}
}
/** Keep a sunken model partly above the plate; nothing floats. */
function seat(item){const h=footprint(item).h,z=clamp(item.z||0,.1-h,0);if(z>-.005||h<.2)delete item.z;else item.z=+z.toFixed(3)}

// Lay on face: the flat sides of the smallest convex shape around a model. It can only rest on those.
let layMode='hull',layOver=null,facet=null;const hulls=new WeakMap(),sidesOf=new WeakMap();
/** Convex hull: triangles {v: three point numbers, n, d, next: the face behind each edge}. Null for something flat.
 * Points sit on a grid of 65536 steps, so every "above this face?" is exact in whole numbers and the shape can never tear. */
function convexHull(P){
 const low=[0,1,2].map(c=>P.reduce((m,p)=>Math.min(m,p[c]),Infinity)),size=Math.max(...[0,1,2].map(c=>P.reduce((m,p)=>Math.max(m,p[c]),-Infinity)-low[c]));if(!(size>0))return null;
 const Q=[],home=[],known=new Set();P.forEach((p,i)=>{const[x,y,z]=p.map((v,c)=>Math.round((v-low[c])/size*65535)),k=(x*65536+y)*65536+z;if(!known.has(k)){known.add(k);Q.push([x,y,z]);home.push(i)}});
 const top=f=>{let best=0,at=-1;for(let i=0;i<Q.length;i++){const v=f(Q[i]);if(v>best){best=v;at=i}}return at},long=v=>dotp(v,v),a=0,b=top(p=>long(sub(p,Q[a])));if(b<0)return null;const c=top(p=>long(cross(sub(p,Q[a]),sub(Q[b],Q[a]))));if(c<0)return null;const flat=cross(sub(Q[b],Q[a]),sub(Q[c],Q[a])),d=top(p=>Math.abs(dotp(sub(p,Q[a]),flat)));if(d<0)return null;
 const make=(a,b,c)=>({v:[a,b,c],n:cross(sub(Q[b],Q[a]),sub(Q[c],Q[a])),next:[],out:[],on:true,mark:0,most:0,far:-1}),above=(f,i)=>{const p=Q[i],o=Q[f.v[0]];return f.n[0]*(p[0]-o[0])+f.n[1]*(p[1]-o[1])+f.n[2]*(p[2]-o[2])};
 const share=(list,faces)=>{for(const i of list)for(const f of faces){const h=above(f,i);if(h>0){f.out.push(i);if(h>f.most){f.most=h;f.far=i}break}}};
 const first=(dotp(sub(Q[d],Q[a]),flat)>0?[[a,c,b],[a,b,d],[b,c,d],[c,a,d]]:[[a,b,c],[b,a,d],[c,b,d],[a,c,d]]).map(t=>make(...t));for(const f of first)for(let k=0;k<3;k++)f.next[k]=first.find(g=>g!==f&&g.v.includes(f.v[k])&&g.v.includes(f.v[(k+1)%3]));
 share(Q.map((_,i)=>i),first);let faces=first,tick=0;const todo=[...first];
 while(todo.length){const f=todo.pop();if(!f.on||!f.out.length)continue;const p=f.far,seen=[f],rim=[];f.mark=++tick;
  for(let i=0;i<seen.length;i++)for(let k=0;k<3;k++){const h=seen[i].next[k];if(h.mark===tick)continue;if(above(h,p)>0){h.mark=tick;seen.push(h)}else rim.push([seen[i].v[k],seen[i].v[(k+1)%3],h])}
  const from=new Map(),made=rim.map(([a,b,h])=>{const g=make(a,b,p);g.next[0]=h;h.next[h.v.findIndex((v,i)=>v===b&&h.v[(i+1)%3]===a)]=g;from.set(a,g);return g});for(const g of made){const h=from.get(g.v[1]);g.next[1]=h;h.next[2]=g}
  for(const g of seen)g.on=false;for(const g of seen){share(g.out,made);g.out=[]}for(const g of made)faces.push(g),todo.push(g);if(tick%2000===0)faces=faces.filter(g=>g.on)}
 return{faces:faces.filter(f=>f.on),points:Q.map((q,i)=>P[home[i]]),unit:size/65535};
}
/** Flat sides of an object: [{n, points}] in its own coordinates. Facets that leave one plane by less than a hair are one side, so a scanned model rests on its base too. */
function flatSides(o){
 if(hulls.has(o))return hulls.get(o);const P=[];for(const{v}of view.parts(o.id))for(let i=0;i<v.length;i+=3)P.push([v[i],v[i+1],v[i+2]]);const hull=P.length>3?convexHull(P):null,list=[];
 if(hull){const at=hull.points,rows=hull.faces.map(f=>{const[a,b,c]=f.v.map(i=>at[i]),n=cross(sub(b,a),sub(c,a)),size=Math.hypot(...n);f.area=size;f.flat=size?n.map(v=>v/size):unit(f.n);return f}).sort((a,b)=>b.area-a.area),used=new Set(),hair=Math.max(hull.unit*3,Math.min(.06,hull.unit*65535*6e-4));
  for(const f of rows){if(used.has(f))continue;used.add(f);const n=f.flat,base=dotp(n,at[f.v[0]]),group=[f];for(let i=0;i<group.length;i++)for(const g of group[i].next)if(!used.has(g)&&(dotp(g.flat,n)>.9998||g.area<f.area*.02)&&g.v.every(k=>dotp(n,at[k])-base>-hair)){used.add(g);group.push(g)}list.push({n,points:group.flatMap(g=>g.v.map(k=>at[k]))})}}
 hulls.set(o,list);return list;
}
/** The patches to click, as OrcaSlicer draws them: at least 5 mm², a little smaller than the side, with round corners. */
function patchesOf(item){
 const o=objectOf(item),key=JSON.stringify(matrixOf(item));if(!sidesOf.has(o))sidesOf.set(o,new Map());const kept=sidesOf.get(o),known=kept.get(key);if(known)return known;const m=matrixOf(item),list=[];
 for(const side of flatSides(o)){
  const n=unit(byTurn(side.n.map((v,r)=>v/item.scale[r]),item.turn)),u=unit(cross(n,Math.abs(n[2])<.9?[0,0,1]:[1,0,0])),v=cross(n,u),world=side.points.map(p=>byTurn(p,m)),level=dotp(world[0],n),flat=world.map(p=>[dotp(p,u),dotp(p,v)]).sort((a,b)=>a[0]-b[0]||a[1]-b[1]);
  const half=pts=>{const h=[];for(const p of pts){while(h.length>1&&(h.at(-1)[0]-h.at(-2)[0])*(p[1]-h.at(-2)[1])-(h.at(-1)[1]-h.at(-2)[1])*(p[0]-h.at(-2)[0])<=1e-9)h.pop();h.push(p)}h.pop();return h};let ring=[...half(flat),...half([...flat].reverse())];const N=ring.length;if(N<3)continue;
  const area=ring.reduce((s,p,i)=>{const q=ring[(i+1)%N];return s+p[0]*q[1]-q[0]*p[1]},0)/2;if(area<5)continue;const way=(a,b)=>{const x=b[0]-a[0],y=b[1]-a[1],l=Math.hypot(x,y)||1;return[x/l,y/l]};if(ring.some((p,i)=>{const a=way(p,ring[(i+N-1)%N]),b=way(p,ring[(i+1)%N]);return a[0]*b[0]+a[1]*b[1]>Math.cos(Math.PI/180)}))continue;
  const c=[0,1].map(k=>ring.reduce((s,p)=>s+p[k],0)/N);ring=ring.map(p=>p.map((v,k)=>v*.9+c[k]*.1));
  if(N<=60){const K=10,out=Array(2*K*N),mix=(a,b,r)=>[a[0]*r+b[0]*(1-r),a[1]*r+b[1]*(1-r)],near=ring.map((p,j)=>{out[j*2*K]=p;return[j?j*2*K-K:(N-1)*2*K+K,j*2*K+K]});for(let i=0;i<K;i++){for(let j=0;j<N;j++){if(!i)out[j*2*K+K]=mix(out[j*2*K],out[((j+1)%N)*2*K],.5);else{const r=.2+.3/(K-1)*i;out[near[j][0]]=mix(out[j*2*K],out[near[j][0]-1],r);out[near[j][1]]=mix(out[j*2*K],out[near[j][1]+1],r)}}for(let j=0;j<N;j++)out[2*K*j]=mix(out[2*K*j],mix(out[near[j][0]],out[near[j][1]],.5),.8);for(const q of near){q[0]++;q[1]--}}ring=out.filter(Boolean)}
  list.push({own:side.n,normal:n,area,points:ring.map(p=>[0,1,2].map(k=>u[k]*p[0]+v[k]*p[1]+n[k]*(level+.1)))})}
 list.sort((a,b)=>b.area-a.area);list.length=Math.min(254,list.length);if(kept.size>8)kept.clear();kept.set(key,list);return list;
}
/** Patches in view: {n, normal, points or faces, at, hot}. */
function patches(){
 if(tool!=='lay'||mode!=='model'||editing||!ready())return[];if(layMode==='facet')return facet?[facet]:[];
 return chosen().flatMap(i=>{const at=view.placeOf(i.n);return at?patchesOf(i).map((p,k)=>({...p,n:i.n,at,id:i.n+'/'+k,hot:layOver===i.n+'/'+k})):[]});
}
const layPointer={
 layMove(e,hit){
  if(layMode==='hull'){const p=view.pickPatch(e),id=p?.id??null;if(id!==layOver){layOver=id;view.draw()}return!!p}
  const item=hit&&itemsOn().find(i=>i.n===hit.n);if(!item){if(facet){facet=null;view.draw()}return false}const{faces,normal}=flatFace(hit,item);facet={n:hit.n,own:hit.normal,normal,faces,at:[0,0,0],hot:true};view.draw();return true},
 /** Returns false when the click was not on something to lay down or select. */
 lay(e,hit){
  if(editing)return true;if(layMode==='facet'){if(!hit)return false;layFlat(itemsOn().find(i=>i.n===hit.n),hit.normal);return true}
  const p=view.pickPatch(e);if(p){layFlat(itemsOn().find(i=>i.n===p.n),p.own);return true}if(!hit)return false;if(!selected.has(hit.n)){selected=new Set([hit.n]);partAt=null;layOver=null;render()}return true},
};

function renderGizmo(){drawGizmo();const box=$id('slGizmo');$id('slStage').style.setProperty('--gizmo',box.hidden?'0px':box.offsetHeight+8+'px')}
function drawGizmo(){
 const box=$id('slGizmo'),items=chosen(),onTower=selected.has(TOWER)&&towerNeeded();box.hidden=mode==='layers'||!tool||!ready()&&!(tool==='shape'&&options);box.classList.toggle('slmake',!!MODEL_TOOLS[tool]);if(box.hidden)return;
 const number=(axis,key,unitText,change)=>{const i=el('input',{type:'text',inputMode:'decimal',autocomplete:'off'});i.dataset.value=key;i.setAttribute('aria-label',axis+' '+unitText);i.onchange=()=>{const v=Number(i.value.replace(',','.'));if(Number.isFinite(v)&&i.value.trim()!=='')change(v);gizmoValues(true)};i.onkeydown=e=>{if(e.key==='Enter')i.blur()};return[i,el('em',{textContent:unitText})]},axisName=a=>el('b',{className:'slaxis'+a,textContent:a}),button=(t,f)=>{const b=el('button',{type:'button',textContent:t});b.onclick=f;return b},note=t=>el('p',{textContent:t});
 box.classList.toggle('slpaint',painting());if(painting()){(marking()?drawMarkPanel:drawPaintPanel)(box);return}if(MODEL_TOOLS[tool]){drawModelPanel(box);return}
 const part=['move','rotate','scale'].includes(tool)&&thePart(),own=tool==='scale'&&ownFrame(),fixed=items.length!==1||!straight(items[0]),key=tool+(items.length||onTower?1:0)+(items.length?'':'t')+(uniform?'u':'')+layMode+(tool==='lay'?items.map(i=>i.n+':'+patchesOf(i).length).join():'')+(own?'o':'')+(fixed?'f':'')+(part?JSON.stringify([part.item,part.index,model.seq,busyJob]):'');if(box.dataset.key===key){if(!part)gizmoValues();return}box.dataset.key=key;if(part){partGizmo(box,{number,axisName,button,note});return}
 const letters=()=>el('div',{className:'trio head'},el('span'),...['X','Y','Z'].map(axisName)),trio=(label,unitText,f)=>el('div',{className:'trio'},el('span',{textContent:label}),...['X','Y','Z'].map(f),el('em',{textContent:unitText}));
 if(tool==='lay')box.replaceChildren(el('div',{className:'line'},el('span',{textContent:'Mode'}),mk.choice('Mode',[['hull','Convex hull','Flat sides the model can rest on'],['facet','Triangular facet','Any flat spot on the model']],layMode,v=>{layMode=v;layOver=facet=null;render();view.draw()})),note(layMode==='facet'?'Click any flat spot on a model to lay it on the plate.':!items.length?'Click a model to see the sides it can rest on.':items.some(i=>patchesOf(i).length)?'Click a white patch to lay that side on the plate.':'This model has no flat side to rest on. Try Triangular facet.'));
 else if(!items.length&&!(tool==='move'&&onTower))box.replaceChildren(note('Select a model on the plate first.'));
 else if(tool==='move')box.replaceChildren(letters(),trio('Position','mm',(a,n)=>{const i=number(a,'xyz'[n],'mm',v=>shift(...[0,1,2].map(k=>k===n?v:null)))[0];if(n===2)i.disabled=!items.length;return i}),el('div',{className:'line'},button('Centre',()=>{const c=bedCentre(),b=chosen();if(!b.length)return;const mx=b.reduce((s,i)=>s+i.x,0)/b.length,my=b.reduce((s,i)=>s+i.y,0)/b.length;for(const i of b){i.x+=c[0]-mx;i.y+=c[1]-my}commit()}),button('Onto the plate',()=>{for(const i of chosen())delete i.z;commit()})),note('Drag an arrow, or the model itself. Z below 0 sinks a model into the plate; that part is not printed.'));
 else if(tool==='rotate')box.replaceChildren(...['X','Y','Z'].map((a,n)=>{const axis=[0,0,0];axis[n]=1;const [field,u]=number(a,'turn'+a,'°',v=>{spinBy(axis,v)});field.placeholder='0';return el('div',{className:'line'},axisName(a),button('−90',()=>spinBy(axis,-90)),field,u,button('+90',()=>spinBy(axis,90)))}),el('div',{className:'line'},button('Reset rotation',()=>{for(const i of chosen())i.turn=identity();commit()})),note('Drag a ring or its handle. It turns in 5° steps on the scale, 45° steps further in, and single degrees elsewhere. Hold Shift to turn freely.'));
 else if(tool==='scale'){const lock=el('input',{type:'checkbox',checked:uniform});lock.onchange=()=>{uniform=lock.checked};const along_=el('select',{disabled:fixed},...[['world','World coordinates'],['own','Object coordinates']].map(([v,t])=>el('option',{value:v,textContent:t,selected:(v==='own')===!!own})));along_.setAttribute('aria-label','Directions');if(fixed&&own)along_.title='A model that lies at an angle is scaled along its own directions.';along_.onchange=()=>{byObject=along_.value==='own';render()};box.replaceChildren(along_,letters(),trio('Scale','%',(a,n)=>number(a,'scale'+n,'%',v=>{const i=chosen()[0];if(v>0)scaleTo(n,v/100/i.scale[ownFrame()?n:ownAxis(i,n)])})[0]),trio('Size','mm',(a,n)=>number(a,'size'+n,'mm',v=>{const now=sizesOf(chosen()[0])[n];if(v>0&&now>0)scaleTo(n,v/now)})[0]),el('div',{className:'line'},el('label',{className:'slswitch'},lock,'Uniform scale'),button('Reset',()=>{for(const i of chosen())i.scale=[1,1,1];commit()})),note('Drag a colored box for one direction, or a corner for all. Ctrl keeps the other side in place, Shift goes in 5% steps.'))}
 else if(tool==='clone'){const field=el('input',{type:'number',min:1,max:99,value:1});field.setAttribute('aria-label','Number of copies');const go=()=>cloneItems(clamp(Math.round(+field.value)||1,1,99));field.onkeydown=e=>{if(e.key==='Enter')go()};box.replaceChildren(el('div',{className:'line'},el('span',{textContent:'Copies to add'}),field,button('Add',go)))}
 gizmoValues(true);
}
const sizeOf=item=>{const f=footprint(item);return[f.w,f.d,f.h]};
function shift(x,y,z){const items=chosen(),at=items[0]||ui.tower,dx=x==null?0:x-at.x,dy=y==null?0:y-at.y;for(const i of items){i.x+=dx;i.y+=dy;if(z!=null)i.z=Math.min(0,z)}if(selected.has(TOWER)&&ui.tower){ui.tower.x+=dx;ui.tower.y+=dy}commit()}
function gizmoValues(force){const first=chosen()[0],at=first||ui.tower;for(const i of $id('slGizmo').querySelectorAll('input[data-value]')){if(!force&&document.activeElement===i)continue;const k=i.dataset.value;i.value=k==='x'||k==='y'||k==='z'?tidy(at?.[k]??0):!first||k.startsWith('turn')?'':k.startsWith('size')?tidy(sizesOf(first)[+k[4]]):tidy(first.scale[ownFrame()?+k[5]:ownAxis(first,+k[5])]*100)}}

function openMenu(n,x,y,tools=false){
 if(mode==='layers'||!ready()||n===TOWER)return;const menu=$id('slMenu'),row=(t,f)=>{const b=el('button',{type:'button',textContent:t});b.setAttribute('role','menuitem');b.onclick=()=>{closeMenu();f()};return b};
 const rows=()=>modelRows().map(r=>Array.isArray(r)?row(...r):r);if(tools&&chosen().length)menu.replaceChildren(...rows());
 else if(n==null)menu.replaceChildren(row('Add model…',()=>$id('slAdd').click()),row('Add shape…',()=>{make.role='new';setTool('shape')}),row('Arrange all',arrange),row('Select all',()=>{selected=new Set(itemsOn().map(i=>i.n));render()}));
 else{if(!selected.has(n)){selected=new Set([n]);render()}const colors=el('div',{className:'slmenucolors'},el('span',{textContent:'Color'}));for(const s of options.slots.filter(s=>s.loaded)){const b=el('button',{type:'button',title:spoolNote(s)},badge(s.label,s.color));b.setAttribute('role','menuitem');b.setAttribute('aria-label','Print in '+s.label);b.onclick=()=>{closeMenu();recolor(chosen(),s)};colors.append(b)}
  const plates=el('div',{className:'slmenucolors slmirror slmenuplates'},el('span',{textContent:'Move to plate'}));for(let p=1;p<=ui.sheets+1;p++){if(p===ui.at)continue;const fresh=p>ui.sheets,b=row(fresh?'+':String(p),()=>moveToSheet(p)),name=ui.titles?.[p];b.title=fresh?'Move to a new plate':'Move to plate '+p+(name?' – '+name:'');b.setAttribute('aria-label',b.title);plates.append(b)}
  menu.replaceChildren(colors,row('Paint colors…',()=>setTool('paint')),row('Paint supports…',()=>setTool('supports')),row('Paint seam…',()=>setTool('seam')),...chosen().some(recolored)?[row('Restore original colors',()=>originalColors(chosen()))]:[],row('Clone',()=>cloneItems(1)),...rows(),row('Centre on plate',()=>{const c=bedCentre();for(const i of chosen())[i.x,i.y]=c;commit()}),row('Lay on face…',()=>setTool('lay')),row('Settings for this object',()=>setScope('objects')),plates,row('Reset rotation and scale',()=>{for(const i of chosen()){i.turn=identity();i.scale=[1,1,1]}commit()}),row('Delete',removeSelected))}
 menu.hidden=false;menu.style.left=menu.style.top='0';menu.style.left=Math.min(x,innerWidth-menu.offsetWidth-8)+'px';menu.style.top=Math.min(y,innerHeight-menu.offsetHeight-8)+'px';
}
// ---- printer picker ----
const printerRow=p=>{const picture=modelPicture(p.profile,p);picture.alt='';return[picture,el('span',{className:'who'},el('span',{textContent:p.name}),el('small',{textContent:profileNames[p.profile]||''}))]};
function openPrinters(open){if(!built)return;const list=$id('slPrinters');list.hidden=!open;$id('slPrinter').setAttribute('aria-expanded',String(open));if(open)(list.querySelector('[aria-selected=true]')||list.firstElementChild)?.focus()}
function renderPrinters(){
 const button=$id('slPrinter'),rows=slicable(),key=JSON.stringify([ui.printer,rows.map(p=>[p.id,p.name,p.profile,p.photo_url])]);button.disabled=busyJob;if(busyJob)openPrinters(false);if(button.dataset.key===key)return;button.dataset.key=key;
 const now=printer();button.replaceChildren(...now?printerRow(now):['No printer set up for slicing'],icon('down'));button.setAttribute('aria-label','Printer: '+(now?.name||'none'));
 $id('slPrinters').replaceChildren(...rows.map(p=>{const b=el('button',{type:'button',tabIndex:-1},...printerRow(p));b.dataset.printer=p.id;b.setAttribute('role','option');b.setAttribute('aria-selected',String(p.id===ui.printer));b.onclick=()=>{openPrinters(false);$id('slPrinter').focus();if(p.id===ui.printer)return;ui.printer=p.id;ui.colors={};ui.filaments={};ui.filamentFor={};ui.filamentSettings={};options=null;save();render();loadOptions()};return b}));
}
function closeMenu(){if(built)$id('slMenu').hidden=true}

function setScope(value){scope=value;if(value==='objects'&&!chosen().length&&itemsOn().length===1)selected=new Set([itemsOn()[0].n]);render();processForm?.build()}

window.hideSlicer=()=>{if(!active)return;if(tool)setTool('');active=false;++epoch;++optionsRun;document.body.classList.remove('slicing');closeMenu();$id('slicerView').hidden=true;for(const d of $id('slicerView').querySelectorAll('dialog[open]'))d.close()};
/** The project this browser was working on. */
function loadDraft(){
 if(!ui){ui=freshUi();try{const draft=JSON.parse(localStorage.getItem(DRAFT));if(draft?.v===2){ui={...ui,...draft,split:!draft.sheets};if(!draft.rev&&!draft.preset&&!Object.keys(draft.settings||{}).length&&/^0\.20.* Standard/.test(draft.process))ui.process=''; // never chose one: take the default
  // R3D PETG on the textured plate became the Q2's default: move drafts that only held the old defaults.
  if((draft.rev||0)<3&&draft.profile==='qidi-q2'){ui.plate='';for(const [id,name] of Object.entries(ui.filaments))if(/^Generic PETG @/.test(name)&&!Object.keys(ui.filamentSettings[id]||{}).length)delete ui.filaments[id]}ui.rev=3;
  sliced=draft.sliced||''}else if(draft?.objects)Object.assign(ui,{project:draft.project,printer:draft.printer||'',colors:draft.colors||{},filaments:draft.filaments||{},process:draft.process||'',plate:draft.plate||'',old:{objects:draft.objects,settings:draft.settings}})}catch{}}
}
window.showSlicer=async()=>{
 closeSidebar();homeActive=false;settingsActive=true; // true: coming back to this tab must not restart a printer's status and camera
 ++homeEpoch;++pollGeneration;clearTimeout(homeTimer);releaseHomeCameras();if(statusStream)statusStream.close();statusStream=null;streamConnected=false;$id('video').removeAttribute('src');
 for(const id of ['homeView','detailView','settingsView','libraryView','error'])$id(id).hidden=true;$id('slicerView').hidden=false;document.body.classList.add('slicing');text('connection','Slicer');
 for(const link of document.querySelectorAll('#sidebarNav a')){if(link.id==='sidebarSlicer')link.setAttribute('aria-current','page');else link.removeAttribute('aria-current')}
 const first=!active;active=true;build();if(first)window.scrollTo({top:0});
 loadDraft();
 const id=/^#slice=([0-9a-f]{32})$/.exec(location.hash)?.[1]||null;
 if(id&&id!==ui.project){shelve();const kept=shelf()[id]?.ui;ui=kept?.v===2?{...freshUi(),...kept,project:id}:{...freshUi(),printer:ui.printer,project:id};sliced=kept?.sliced||'';selected=new Set();partAt=null}
 if(!id&&ui.project)window.history.replaceState(null,'','#slice='+ui.project);
 if(project!==ui.project){standDown();project=ui.project;model=null;projectState=null;meshSeq=previewSeq=0;preview=null;dropMeshes(true);view.clear();forget();setMode('model')}
 if(!printerList.some(p=>p.id===ui.printer&&slicable().includes(p)))ui.printer=(slicable().find(p=>p.id===selectedPrinter)||slicable()[0])?.id||'';
 fit();render();loadOptions();if(project)follow();
};

let optionsRun=0,optionsFailed=false,shownFor='';const pages=new Map();
async function loadOptions(){
 const run=++optionsRun,wanted=ui.printer;if(!wanted)return;
 try{const profile=printer().profile,[value,layout]=await Promise.all([api('/api/slicer/options?printer='+encodeURIComponent(wanted)),pages.get(profile)||api('/api/slicer/settings?printer='+encodeURIComponent(wanted))]);if(run!==optionsRun||!active)return;pages.set(profile,layout);await loadProfiles();if(run!==optionsRun||!active)return;
  const rebuild=page!==layout||!processForm,back=options?.offline&&!value.offline&&shownFor===wanted,same=shownFor===wanted&&!rebuild;if(back){ui.colors={};ui.filaments={};ui.filamentFor={};ui.filamentSettings={}}shownFor=wanted;options=value;page=layout;if(optionsFailed){optionsFailed=false;showError('')}
  if(!options.processes.some(p=>p.id===ui.process))useProfile(defaultId());
  if(rebuild){$id('slProcessForm').replaceChildren();processForm=createForm($id('slProcessForm'),'process',{
    value:k=>scope==='objects'?objectValue(k):globalValue(k),own:k=>scope==='objects'?ownKeys().includes(k):ui.settings[k]!=null,rules:processRules,advanced:()=>$id('slAdvanced').checked,allowed:settable,locked:()=>scope==='objects'&&(!chosen().length||!!thePart()&&!partTakes(thePart())),
    set(k,v){const set=scope==='objects'?putOwn:(key,value)=>put(ui.settings,key,value,processBase(key));set(k,v);if(v!==null)correct(scope==='objects'?objectValue:globalValue,(key,value)=>{if(settable(key))set(key,value)},k);commit()}});processForm.build()}
  settle();if(same&&!back&&lastSnapshot)lastSnapshot=snapshot();else forget();save();render();if(mode==='layers'&&!fresh())setMode('model');
  // An offline printer is asked again until its spools are known.
  if(value.offline)setTimeout(()=>{if(run===optionsRun&&active)loadOptions()},15000);
 }catch(e){if(run!==optionsRun||!active)return;optionsFailed=true;showError('Could not read the printer’s filaments: '+e.message+' Retrying…');render();setTimeout(()=>{if(run===optionsRun&&active)loadOptions()},4000)}
}

// Follow the current job until it ends, then load whatever it produced.
async function follow(){
 const run=++epoch,id=project;let wait=250;
 for(;;){
  let value;try{value=await api('/api/slicer/project?id='+id);if(run===epoch&&/^Could not reach|fetch/i.test($id('slError').textContent))showError('')}catch(e){if(run!==epoch)return;if(/expired/i.test(e.message)){project=ui.project=null;model=null;sliced='';view.clear();window.history.replaceState(null,'','#slice');save();render();toast(e.message);return}showError(e.message);await new Promise(r=>setTimeout(r,3000));if(run!==epoch)return;continue}
  if(run!==epoch)return;projectState=value;const job=value.job;busyJob=['queued','running'].includes(job.state);progress(job);
  if(!busyJob){
   if(job.state==='error'){showError(/conflict/i.test(job.error||'')?'The models, their supports or the prime tower would run into each other. Press Arrange (A) or move them further apart, then slice again.':job.error);if(job.kind==='inspect'){const bad=value.sources.find(s=>s.file===job.reading)||value.sources.at(-1),left=await api('/api/slicer',{action:'remove',project:id,file:bad.file}).catch(()=>null);if(run!==epoch)return;if(left){toast('Removed '+bad.name+': '+job.error);if(left.project){showError('');continue}ui.unsaved=false;$id('slNew').onclick();showError(bad.name+': '+job.error);return}}}
   if(!(job.kind==='inspect'&&job.state!=='done'))await loadModel(run);if(run!==epoch)return;
   if(job.kind==='slice'&&job.state==='done')await loadPreview(run);if(run===epoch)render();return;
  }
  render();await new Promise(r=>setTimeout(r,wait));wait=Math.min(1200,wait*1.2);if(run!==epoch)return;
 }
}
function progress(job){$id('slProgress').hidden=!busyJob;$id('slCancel').hidden=!busyJob;if(busyJob){$id('slBarValue').value=job.progress||0;$id('slMessage').textContent=(job.message||(job.kind==='inspect'?'Reading the model…':'Slicing…'))}}
const binary=async path=>{const r=await fetch(path);if(!r.ok)throw Error((await r.json().catch(()=>({}))).error||'Could not load the 3D view');return r.arrayBuffer()};
async function loadModel(run){
 if(model&&model.seq===meshSeq&&projectState.job.kind==='slice')return;
 try{const value=await api('/api/slicer/model?id='+project);if(run!==epoch)return;if(value.seq!==meshSeq){const data=await binary('/api/slicer/mesh?id='+project);if(run!==epoch)return;const before=model;model=value;meshSeq=value.seq;
   if(before)for(const c of before.colors){const now=model.colors.find(x=>x.id===c.id);if(!now||now.name!==c.name||now.hex!==c.hex)delete ui.colors[c.id]}
   dropMeshes();view.load(model,data)}
  await loadProfiles();if(run!==epoch)return;if(ready()){const had=itemsOn().length;settle();const now=snapshot();if(!lastSnapshot||!had){past=[];future=[]}else if(now!==lastSnapshot)past.push(lastSnapshot);lastSnapshot=now;render();if(!had||!before_(run))view.look('fit')}save();
 }catch(e){if(run===epoch)showError(e.message)}
}
let fitted=0;const before_=run=>{const same=fitted===project;fitted=project;return same};
async function loadPreview(run){
 const seq=projectState.job.seq,result=projectState.job.result;if(previewSeq===seq||!result.preview)return;
 try{const data=await binary('/api/slicer/preview?id='+project);if(run!==epoch)return;previewSeq=seq;const size=new DataView(data).getUint32(0,true);preview=JSON.parse(new TextDecoder().decode(new Uint8Array(data,4,size)));
  if(result.tower&&ui.tower&&sliced&&ready()&&sliced===signature()){const [a,b,c,d]=result.tower;ui.towerSize={n:usedSlots().length,dx:+(a-ui.tower.x).toFixed(2),dy:+(b-ui.tower.y).toFixed(2),w:c-a,d:d-b};save()}
  view.loadPaths(new Uint16Array(data,4+size),preview,toolColors());$id('slLayer').max=preview.layers.length;$id('slLayer').value=preview.layers.length;$id('slSingle').setAttribute('aria-pressed','false');showLayer(preview.layers.length);if(fresh())setMode('layers');
 }catch(e){if(run===epoch)toast(e.message)}
}
const toolColors=()=>{const list=Array(32).fill(NEUTRAL);for(const s of projectState?.plan?.slots||[])list[s.tool]=s.color||NEUTRAL;return list};

function setMode(value){mode=value==='layers'&&preview&&fresh()?'layers':'model';if(mode==='layers'){if(tool)stopModelTool();tool='';view.tool='';view.marks=false;closeMenu()}view.mode=mode;const layers=mode==='layers';$id('slWork').classList.toggle('previewing',layers);$id('slModel').setAttribute('aria-selected',String(!layers));$id('slLayers').setAttribute('aria-selected',String(layers));$id('slLayerBar').hidden=$id('slResult').hidden=!layers;$id('slToolbar').hidden=layers;legend();if(ready())renderGizmo();hint();alerts();
 centre();view.draw()}
function legend(){const box=$id('slLegend');box.hidden=mode!=='layers'||view.colorBy!=='feature';if(box.hidden){view.hidden=0;return}box.replaceChildren();preview.features.forEach((name,i)=>{const share=view.shares[i];if(!share)return;const check=el('input',{type:'checkbox',checked:!(view.hidden>>i&1)});check.onchange=()=>{view.hidden^=1<<i;view.draw()};box.append(el('label',{},check,dot(FEATURE_COLORS[i]),el('span',{textContent:name}),el('small',{textContent:share<.001?'<0.1%':(share*100).toFixed(1)+'%'})))})}
function showLayer(n){const row=preview.layers[n-1],single=$id('slSingle').getAttribute('aria-pressed')==='true';view.first=single?row[1]:0;view.limit=n<preview.layers.length?preview.layers[n][1]:preview.count;const out=$id('slLayerText');out.replaceChildren(String(n),el('br'),row[0].toFixed(2));out.title='Layer '+n+' of '+preview.layers.length+', '+row[0].toFixed(2)+' mm';view.draw()}
function hint(){
 const canvas=$id('slCanvas'),box=$id('slHint');canvas.classList.toggle('laying',tool==='lay'||painting());if(!ready()){box.textContent='';return}
 if(mode==='layers'){box.textContent=preview?.reduced?'Large print: inner lines are hidden in this preview.':'';return}
 const items=chosen();if(items.length===1){const o=objectOf(items[0]);box.textContent=o.name+' · '+sizeOf(items[0]).map(v=>v.toFixed(1)).join(' × ')+' mm · '+o.triangles.toLocaleString()+' triangles'}else box.textContent=items.length?items.length+' models selected':!itemsOn().length&&ui.sheets>1?'This plate is empty. Add a model, or right-click one on another plate to move it here.':'';
}
let trouble=new Map();
function alerts(){
 const box=$id('slAlerts');box.replaceChildren();if(mode==='layers'||!ready())return;const out=itemsOn().filter(i=>trouble.get(i.n)==='out'),touch=itemsOn().filter(i=>trouble.get(i.n)==='touch'),say=(t,bad)=>box.append(el('p',{className:bad?'bad':'',textContent:t}));
 if(out.length)say((out.length===1?objectOf(out[0]).name+' is':out.length+' models are')+' outside the print area ('+Math.round(options.bed.width)+' × '+Math.round(options.bed.depth)+' × '+Math.round(options.bed.height)+' mm).',true);
 if(trouble.get(TOWER)==='out')say('The prime tower is outside the plate.',true);const near=oneByOne(itemsOn().length);if(near&&!touch.length&&crowded(itemsOn(),near))say('Models are too close to print one by one. Use Arrange, or keep them '+near+' mm apart.');if(touch.length>1||trouble.get(TOWER)==='touch')say(trouble.get(TOWER)==='touch'?'A model may touch the prime tower.':'Some models overlap.');
}

function scene(){
 if(!ready())return;const items=itemsOn();view.colorOf=colorOf;trouble=problems();const s=towerNeeded()&&ui.tower?towerShape():null;
 view.setScene(options.bed,items.map(i=>({n:i.n,id:objectOf(i).id,matrix:matrixOf(i),x:i.x,y:i.y,z:i.z||0,state:trouble.get(i.n),as:i.as,skin:(checkMarks(i),skinOf(i))})),s&&{x:ui.tower.x+s.dx,y:ui.tower.y+s.dy,w:s.w,d:s.d,h:Math.max(5,...items.map(i=>footprint(i).h)),state:trouble.get(TOWER)},{title:titleOf()||'Untitled',number:String(ui.at).padStart(2,'0'),on:{lock:!!setupOf().locked,settings:ownSetup()},off:{remove:ui.sheets<2,front:ui.at<2,orient:!items.length||!!setupOf().locked,arrange:!items.length||!!setupOf().locked}});alerts();queueThumbs();
}
function render(){
 if(!active)return;if(partAt&&!(ready()&&thePart()))partAt=null;const has=!!model,ok=ready();view.part=partAt;if(!editing)view.partShift=null;
 renderPrinters();renderSheets();
 $id('slDrop').hidden=has||!!project||uploading||tool==='shape';$id('slNew').hidden=!project;$id('slSaveFile').hidden=!projectState?.library;$id('slSaveFile').disabled=!ui.unsaved||!ok||uploading;$id('slOpen').disabled=uploading||busyJob;const name=$id('slName');name.hidden=!project||!projectState;if(document.activeElement!==name&&projectState)name.value=projectState.name;
 $id('slFilamentPanel').hidden=!options;$id('slProcessPanel').hidden=!options||!page;
 const note=$id('slPrinterNote');note.hidden=!!options&&!options.offline&&options.ready;note.textContent=!options?'Reading the printer’s filaments…':!options.ready?'The slicing service is not running on the server.':'This printer is offline, so its spools are unknown. You can still slice and download; pick each material below.';
 if(options){const plate=$id('slPlate');plate.replaceChildren(...options.plates.map(p=>el('option',{value:p.id,textContent:p.name,selected:p.id===ui.plate})));plate.disabled=options.plates.length<2;renderFilaments();renderProcess()}else $id('slPlate').replaceChildren();
 if(ok){if(towerNeeded()&&!ui.tower){placeTower();lastSnapshot=lastSnapshot&&snapshot()}scene();renderGizmo()}else drawGizmo();
 const some=chosen().length>0;for(const id of ['slDelete','slClone'])$id(id).disabled=!some;for(const id of ['slOrient','slArrange','slMove','slRotate','slScale','slLay','slPaint','slCut','slBoolean','slMeasure'])$id(id).disabled=!ok||!itemsOn().length;for(const id of ['slText','slSvg','slMore'])$id(id).disabled=!ok;$id('slShape').disabled=!options||uploading;$id('slUndo').disabled=editing||!past.length;$id('slRedo').disabled=editing||!future.length;$id('slAdd').disabled=uploading||busyJob;
 for(const [id,n] of [['slMove','move'],['slRotate','rotate'],['slScale','scale'],['slLay','lay'],['slPaint','paint'],['slSupports','supports'],['slSeam','seam'],['slShape','shape'],['slCut','cut'],['slBoolean','boolean'],['slText','text'],['slSvg','svg'],['slMeasure','measure'],['slClone','clone']])$id(id).setAttribute('aria-pressed',String(tool===n));
 const isFresh=fresh(),missing=!ok||!usedColors().length||usedColors().some(c=>!slotOf(ui.colors[c.id])?.loaded),blocked=[...trouble.values()].includes('out');
 const go=$id('slGo');go.disabled=busyJob||missing||blocked||!options.ready||uploading||isFresh;go.textContent=busyJob&&projectState?.job.kind==='slice'?'Slicing…':'Slice plate'+(ui.sheets>1?' '+ui.at:'');go.classList.toggle('primary',!isFresh);
 const print=$id('slPrint');print.textContent='Print plate'+(ui.sheets>1?' '+ui.at:'');print.disabled=!isFresh||!!options.offline;print.classList.toggle('primary',isFresh);$id('slSend').disabled=!isFresh||!!options.offline;
 renderResult();hint();view.selected=selected;view.draw();renderSend();
}
function renderSheets(){
 const box=$id('slSheets'),many=ui.sheets>1;box.hidden=!ready()||!ui.items.length&&!many;$id('slStage').classList.toggle('sheets',!box.hidden);$id('slStage').classList.toggle('many',!box.hidden&&many);centre();if(box.hidden)return;
 const count=new Map();for(const i of ui.items)if(objectOf(i))count.set(i.p,(count.get(i.p)||0)+1);const key=JSON.stringify([ui.at,ui.sheets,[...count],busyJob,ui.titles]);if(box.dataset.key===key)return;box.dataset.key=key;
 const at=box.querySelector('.tabs')?.scrollTop||0,tabs=el('div',{className:'tabs'});for(let p=1;p<=ui.sheets;p++){const n=count.get(p)||0,b=el('button',{type:'button',title:'Plate '+p+(titleOf(p)?' · '+titleOf(p):'')+(n?' · '+n+(n===1?' model':' models'):' · empty')});b.setAttribute('aria-label',b.title);b.setAttribute('aria-pressed',String(p===ui.at));if(!n)b.classList.add('empty');b.append(el('img',{className:'thumb',alt:'',src:n&&thumbs.get(p)?.url||BLANK}),el('span',{className:'name',textContent:p+(titleOf(p)?' '+titleOf(p):'')}));b.onclick=()=>showSheet(p);tabs.append(b)}
 const add=el('button',{type:'button',className:'slib',title:'Add a plate',disabled:busyJob},icon('plus'));add.setAttribute('aria-label',add.title);add.onclick=addSheet;
 const label=el('button',{type:'button',className:'slib',title:'Rename plate '+ui.at,disabled:mode!=='model'},icon('pencil'));label.setAttribute('aria-label',label.title);label.onclick=renameSheet;
 const drop=el('button',{type:'button',className:'slib',title:'Remove plate '+ui.at,disabled:busyJob},icon('trash'));drop.setAttribute('aria-label',drop.title);drop.onclick=removeSheet;
 box.replaceChildren(el('span',{textContent:many?'Plates':'Plate 1'+(titleOf()?' · '+titleOf():'')}),...many?[tabs]:[],label,add,...many?[drop]:[]);
 const now=tabs.children[ui.at-1];if(!many||!now)return;tabs.scrollLeft=now.offsetLeft-tabs.offsetLeft-tabs.clientWidth/2+now.offsetWidth/2;
 const top=now.offsetTop-tabs.offsetTop;tabs.scrollTop=clamp(at,top+now.offsetHeight-tabs.clientHeight,top);
}
// Small pictures of the plates, drawn one at a time once nothing has moved for a moment.
const BLANK='data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%221%22 height=%221%22/%3E',thumbs=new Map();let thumbTimer=0,drawing=false;
const thumbKey=p=>JSON.stringify([project,ui.colors,options.slots.map(s=>s.color),itemsOn(p).map(i=>[i.key,matrixOf(i),i.x,i.y,i.z||0,i.as,i.paint?.key,!i.paint||!!skins.get(i.paint.key)])]);
function queueThumbs(wait=500){if(drawing)return;clearTimeout(thumbTimer);if(ui.sheets>1)thumbTimer=setTimeout(drawThumb,wait)}
function drawThumb(){
 if(!active||!ready()||ui.sheets<2||mode!=='model'||innerWidth<=980)return;if(session||document.hidden)return queueThumbs(1500);
 for(let p=1;p<=ui.sheets;p++){if(!itemsOn(p).length)continue;const key=thumbKey(p);if(thumbs.get(p)?.key===key)continue;
  const shown=ui.at;let data;drawing=true;try{goSheet(p);scene();data=view.picture(160)}finally{goSheet(shown);scene();drawing=false}
  if(!data)return;const url='data:image/png;base64,'+data;thumbs.set(p,{key,url});const img=$id('slSheets').querySelectorAll('.thumb')[p-1];if(img)img.src=url;return queueThumbs(40)}
}
/** Floating panels cover the right side, so the plate moves left to stay in the middle of what is free. */
function centre(){const bar=$id('slToolbar');bar.classList.remove('tight');if(bar.scrollWidth>bar.clientWidth)bar.classList.add('tight');const wide=innerWidth>980,shift=wide?(mode==='layers'?145:0)+($id('slStage').classList.contains('many')?59:0):0;if(view&&view.shift!==shift){view.shift=shift;view.draw()}}
/** The loaded spools as buttons, with the one this model colour prints from marked. */
/** Dropdown rows for one model colour. */
function spoolRows(c,after=()=>{}){
 return options.slots.filter(s=>s.loaded).map(s=>({spool:s,on:ui.colors[c.id]===s.id,note:s.external?'External spool':options.filaments.find(f=>f.id===(ui.filaments[s.id]??s.preset))?.name||spoolNote(s),pick:()=>{
  ui.colors[c.id]=s.id;oneSource(s);commit();after()}}));
}
function renderFilaments(){
 const used=ok_()?usedSlots():[];
 // The external spool only takes up room here while it is what prints, or is all there is.
 const loaded=options.slots.filter(s=>s.loaded),box=loaded.some(s=>!s.external);
 $id('slProfiles').replaceChildren(...loaded.filter(s=>!s.external||!box||used.includes(s.id)).map(s=>{
  const f=options.filaments.find(f=>f.id===(ui.filaments[s.id]??s.preset)),other=otherType(s),pick=el('button',{type:'button',className:'slpick'+(other?' other':'')},el('span',{textContent:f?.name||'Choose a profile'}),icon('down'));pick.setAttribute('aria-label','Filament profile for '+s.label+': '+(f?.name||'none'));
  pick.dataset.spools='filament:'+s.id;pick.setAttribute('aria-haspopup','menu');pick.setAttribute('aria-expanded',String(spoolsOpen('filament:'+s.id)));pick.onclick=()=>openFilamentMenu(pick,s);const edit=el('button',{type:'button',className:'slib'+(Object.keys(ui.filamentSettings[s.id]||{}).length?' changed':''),title:'Filament settings for '+s.label},icon('pencil'));edit.setAttribute('aria-label',edit.title);edit.onclick=()=>openFilament(s);
  const row=el('div',{className:'slspoolcell',title:[f?.name,s.external?'external spool':[s.vendor,s.name].filter(Boolean).join(' ')].filter(Boolean).join(' · ')+(other?'. The printer says this spool is '+s.material:'')},badge(s.label,s.color),pick,edit);if(used.length&&!used.includes(s.id))row.classList.add('idle');return row}));
}
const ok_=()=>ready()&&objectsByKey.size>0;
function openFilament(s){
 editingSlot=s.id;ui.filaments[s.id]??=s.preset;const name=options.filaments.find(f=>f.id===ui.filaments[s.id])?.name||s.material;$id('slFilamentTitle').replaceChildren(badge(s.label,s.color),name);$id('slFilamentForm').replaceChildren();
 filamentForm=createForm($id('slFilamentForm'),'filament',{value:filamentValue,own:k=>ui.filamentSettings[editingSlot]?.[k]!=null,rules:filamentRules,advanced:()=>$id('slAdvanced').checked,set(k,v){put(ui.filamentSettings[editingSlot]??={},k,v,filamentBase(k));commit()}});filamentForm.build();$id('slFilamentDialog').showModal();
}
function renderProcess(){
 const objects=scope==='objects',select=$id('slProcess'),own=savedPreset(),changed=Object.keys(ui.settings).length>0;$id('slGlobal').setAttribute('aria-pressed',String(!objects));$id('slObjectsTab').setAttribute('aria-pressed',String(objects));
 const star=changed?' *':'',group=(label,rows)=>{const g=el('optgroup',{label});g.append(...rows);return g},rows=options.processes.map(p=>el('option',{value:p.id,textContent:p.name+(!own&&p.id===ui.process?star:''),selected:!own&&p.id===ui.process}));for(const o of rows)if(o.value===defaultId())o.textContent+=' (default)';
 const mine=list=>list.map(p=>el('option',{value:p.id,textContent:p.name+(p.id===defaultId()?' (default)':'')+(p===own?star:''),selected:p===own})),files=fileProfiles.rows;
 select.replaceChildren(...options.saved.length||files.length?[...files.length?[group('From the 3MF',mine(files))]:[],...options.saved.length?[group('My profiles',mine(options.saved))]:[],group('Printer profiles',rows)]:rows);
 const current=ui.preset||ui.process,standard=current===defaultId(),pin=$id('slDefault');pin.hidden=$id('slProfileLabel').hidden=objects;pin.disabled=!!own?.file;pin.setAttribute('aria-pressed',String(standard));pin.title=own?.file?'Save this profile first, then you can make it the default':standard?'New projects start with this profile':'Use as the default profile';pin.setAttribute('aria-label',pin.title);
 const source=$id('slSource');source.hidden=objects||!files.length;if(!source.hidden){
  const seg=el('div',{className:'slseg'}),button=(id,label)=>{const b=el('button',{type:'button',textContent:label});b.dataset.profile=id;b.setAttribute('aria-pressed',String(current===id));return b};seg.setAttribute('role','group');seg.setAttribute('aria-label','Print profile to use');seg.append(button(defaultId(),'Default profile'),...files.map(f=>{const b=button(f.id,files.length>1?f.file:'3MF profile');b.title='“'+f.name+'”'+(f.exact?'':' for '+(f.printer||'another printer')+': only basics such as supports, infill and walls are used');return b}));
  source.replaceChildren(seg)}
 $id('slProcess').hidden=$id('slSavePreset').hidden=objects;$id('slDeletePreset').hidden=objects||!own||!!own.file;$id('slResetAll').disabled=objects?!ownKeys().length:!changed;$id('slResetAll').classList.toggle('changed',!$id('slResetAll').disabled);
 const list=$id('slObjectList');list.hidden=!objects;if(objects&&ok_()){
  const totals=new Map(),seen=new Map();for(const i of itemsOn())totals.set(i.key,(totals.get(i.key)||0)+1);
  const rows=itemsOn().map(i=>{const o=objectOf(i),n=(seen.get(i.key)||0)+1;seen.set(i.key,n);const row=el('div',{className:'slitem'+(trouble.get(i.n)==='out'?' bad':'')},...swatches(i),el('span',{className:'name',textContent:o.name+(totals.get(i.key)>1?' ('+n+')':''),title:o.name}));if(Object.keys(i.settings||{}).length)row.append(el('small',{textContent:Object.keys(i.settings).length+' changed'}));row.setAttribute('aria-selected',String(selected.has(i.n)));row.onclick=e=>{if(e.ctrlKey||e.metaKey||e.shiftKey)selected.has(i.n)?selected.delete(i.n):selected.add(i.n);else selected=new Set([i.n]);partAt=null;render()};
   const x=el('button',{type:'button',className:'slib',title:'Delete from the plate'},icon('trash'));x.setAttribute('aria-label',x.title);x.onclick=e=>{e.stopPropagation();selected=new Set([i.n]);removeSelected()};row.append(x);return[row,...markRows(i),...selected.size===1&&selected.has(i.n)?partRows(i):[]]}).flat();
  const spare=spareObjects();if(spare.length){rows.push(el('div',{className:'slrow'},el('span',{textContent:'Not on a plate',style:'flex:1'})));for(const o of spare){const add=el('button',{type:'button',className:'slib',title:'Put on the plate'},icon('add'));add.setAttribute('aria-label','Put '+o.name+' on the plate');add.onclick=()=>{const i=newItem(keyOf(o),partsOf(o));placeItems([i],itemsOn(),false);ui.items.push(i);selected=new Set([i.n]);commit()};const row=el('div',{className:'slitem',style:'opacity:.75'},el('span',{className:'name',textContent:o.name}),add),source=projectState?.sources[o.source];
   if(source&&!ui.items.some(i=>objectOf(i)?.source===o.source)&&model.objects.find(x=>x.source===o.source)===o){const x=el('button',{type:'button',className:'slib',title:'Remove '+source.name+' from the project',disabled:busyJob},icon('trash'));x.setAttribute('aria-label',x.title);x.onclick=()=>removeSource(source);row.append(x)}rows.push(row)}}
  rows.push(el('p',{className:'slwarn',style:'color:var(--muted)',textContent:thePart()?partTakes(thePart())?'Changes below apply only to the part “'+thePart().p.name+'”.'+(thePart().p.subtype==='modifier_part'?' Layer height counts for the whole model, from the bottom to the top of this part.':''):'This kind of part has no print settings.':chosen().length?'Changes below apply only to the selected '+(chosen().length>1?chosen().length+' models.':'model.'):'Select a model to give it its own settings.'}));list.replaceChildren(...rows)}
 const form=[scope,scope==='objects'&&thePart()?.p.subtype].join();if(processForm&&form!==formFor){formFor=form;processForm.build()}else processForm?.refresh();
}
/** Model colours printed from one spool. Only right while the slice matches the page. */
const colorsOn=s=>s?usedColors().filter(c=>ui.colors[c.id]===s.slot):[];
const slotRow=(f,extra)=>{const s=projectState.plan.slots.find(x=>x.tool===f.slot);return el('div',{className:'slused'},el('span',{},...colorsOn(s).map(c=>{const d=dot(c.hex);d.title=c.name;return d}),badge(s?.label||'?',s?.color||f.color),s?.preset||f.type),el('span',{textContent:extra}))};
function renderResult(){
 if(!fresh())return;const r=projectState.job.result;$id('slTime').textContent=duration(r.seconds);$id('slGrams').textContent=r.grams.toFixed(1)+' g';$id('slCount').textContent=r.layers||'—';
 $id('slUsed').replaceChildren(...r.filaments.map(f=>slotRow(f,f.grams.toFixed(1)+' g · '+f.meters.toFixed(1)+' m')));$id('slWarnings').replaceChildren(...r.warnings.map(w=>el('p',{className:'slwarn',textContent:'⚠ '+w})));
}

// ---- colours of objects ----
function swatches(item){
 const ids=itemColors(item),shown=ids.slice(0,4).map(id=>{const slot=slotOf(ui.colors[id]),key='object:'+item.n+':'+id,b=el('button',{type:'button',className:'slswatch',title:'Change color'},badge(slot?.label||'?',slot?.color||colorOf(id)));
  b.dataset.spools=key;b.setAttribute('aria-haspopup','menu');b.setAttribute('aria-expanded',String(spoolsOpen(key)));b.setAttribute('aria-label','Color of '+objectOf(item).name+': '+(slot?.label||'none')+'. Change');
  b.onclick=e=>{e.stopPropagation();openSpools(b,key,'Color of '+objectOf(item).name,options.slots.filter(s=>s.loaded).map(s=>({spool:s,on:s===slot,note:spoolNote(s),pick:()=>recolor([item],s,id)})),'No spools are loaded.')};return b});
 if(ids.length>4)shown.push(el('small',{textContent:'+'+(ids.length-4)}));return shown;
}
/** The project colour that stands for a spool, made when it is first needed. */
function spoolColor(slot,item){
 const same=ui.extra.find(e=>ui.colors[e.id]===slot.id&&shownAs(item,e.id)===e.id);if(same)return same.id;
 const busy=new Set(ui.items.flatMap(i=>[...rawColors(i),...Object.entries(i.as||{}).flat().map(Number)]));let c=ui.extra.find(e=>!busy.has(e.id));
 if(!c){const id=Math.max(32,...ui.extra.map(e=>e.id))+1;if(id>63){toast('This project uses too many colors.');return null}c={id};ui.extra.push(c)}
 c.name='Color '+(c.id-32);c.hex=slot.color||null;ui.colors[c.id]=slot.id;return c.id;
}
/** Print objects from another spool: one of their colours, or the whole object except what is painted on it. */
function recolor(items,slot,from=null){
 if(busyJob)return toast('Wait until slicing is done.');if(!items.length)return;
 for(const i of items){const old=from==null?[...new Set(solids(objectOf(i)).map(p=>shownAs(i,p.color)))]:[from],to=spoolColor(slot,i);if(to==null)return;const as={...i.as};for(const id of rawColors(i))if(old.includes(shownAs(i,id))){if(id===to)delete as[id];else as[id]=to}if(Object.keys(as).length)i.as=as;else delete i.as}
 oneSource(slot);commit();
}
/** The external spool and the box cannot feed the same print: move the plate's other colours to the source just picked. */
function oneSource(slot){
 delete ui.standIn;const used=usedColors(),other=used.filter(c=>{const s=slotOf(ui.colors[c.id]);return s&&!!s.external!==!!slot.external});if(!other.length)return;
 if(slot.external){for(const c of other)ui.colors[c.id]=slot.id;toast('The external spool cannot be combined with the box, so this whole plate now prints in one color.');return}
 const pool=options.slots.filter(s=>s.loaded&&!s.external);for(const c of other)delete ui.colors[c.id];
 for(const c of other)if(!c.hex)ui.colors[c.id]=slot.id;spreadColors(other.filter(c=>c.hex),pool,used.filter(c=>!other.includes(c)).map(c=>({...c,hex:c.hex||slotOf(ui.colors[c.id]).color||NEUTRAL})));
 toast('The external spool cannot be combined with the box, so the rest of this plate now prints from '+[...new Set(other.map(c=>slotOf(ui.colors[c.id]).label))].join(' and ')+'.');
}
/** The colours an object has in its file, and whether the page shows something else. */
const fileColors=item=>{const o=objectOf(item);return o?[...new Set([...solids(o).map(p=>p.color),...solids(o).flatMap(p=>p.groups.map(g=>g[0]))])]:[]};
const recolored=item=>{const ids=fileColors(item),slots=ids.map(id=>ui.colors[id]);return!!(item.paint||item.as)||new Set(slots).size<Math.min(ids.length,options.slots.filter(s=>s.loaded&&!s.external).length)};
/** Back to the colours in the file: no painting, no swaps, and each colour on its own spool again. */
function originalColors(items){
 if(busyJob)return toast('Wait until slicing is done.');const box=options.slots.some(s=>s.loaded&&!s.external);
 for(const i of items){delete i.paint;delete i.as;if(recolored(i))for(const id of fileColors(i))delete ui.colors[id]}
 autoMap();const first=items.flatMap(fileColors).map(id=>slotOf(ui.colors[id])).find(s=>s&&!s.external===box);if(first)oneSource(first);commit();
}
/** Spools to paint with. The external spool is alone in a print, so it only counts when there is no box. */
const paintSpools=()=>{const loaded=options.slots.filter(s=>s.loaded),box=loaded.filter(s=>!s.external);return box.length?box:loaded};
const pickSpool=slot=>{if(marking())return;if(tool==='paint'){if(!paintSpools().includes(slot))return;brush.slot=slot.id;brush.erase=false;render();return}const t=thePart();if(t){if(!partTakes(t))return toast('This kind of part has no color.');const id=busyJob?null:spoolColor(slot,t.item);if(id!=null)changePart(t,{color:id})}else if(chosen().length)recolor(chosen(),slot)};

// ---- colour painting ----
// A face holds one colour (0 = the part's own) or a split tree like OrcaSlicer's: [sides, special side, child, child, …].
// Paintings never change once stored: every stroke makes a new one, so undo only has to go back to the old key.
// The same tools paint supports and seams, as OrcaSlicer does: 1 enforces, 2 blocks, 0 leaves it to the settings. Each has its own brush.
const CHANNELS=['paint','supports','seam'],BRUSHES={paint:{slot:null,kind:'circle',size:6,height:null,angle:30,gap:1,erase:false,remap:false,help:false},
 supports:{kind:'circle',radius:1,angle:30,gap:0,act:'enforce',lock:'',only:false,over:0,help:false},seam:{kind:'circle',radius:1,act:'enforce',lock:'',help:false}};
const MARKS={supports:{title:'Support painting',kinds:['circle','sphere','fill','gap'],enforce:'Enforce supports',block:'Block supports',icon:'supports'},seam:{title:'Seam painting',kinds:['circle','sphere'],enforce:'Enforce seam',block:'Block seam',icon:'seam'}};
const MARK_COLORS=['#a3a3a3','#80ff80','#ff8080'],ACTS={erase:0,enforce:1,block:2};
let brush=BRUSHES.paint;const marking=()=>MARKS[tool],painting=()=>tool==='paint'||!!marking(),toolKinds=()=>marking()?.kinds||Object.keys(PAINT_TOOLS),brushRadius=()=>brush.radius??brush.size/2;
let meshes=new Map(),skins=new Map(),paintings=new Map(),stored=new Set(),paintTimer=0,storing=null,session=null,stroke=null;
function dropMeshes(all){session=null;stroke=null;if(view)view.live=view.cursor=view.glow=null;meshes=new Map();for(const s of skins.values())s?.free?.();skins=new Map();if(all){paintings=new Map();stored=new Set();clearTimeout(paintTimer)}}
function decodeTree(code,colors){let i=code.length;const next=()=>parseInt(code[--i],16),node=()=>{const v=next(),sides=v&3;if(sides){const kids=[];for(let k=0;k<=sides;k++)kids.push(node());return[sides,v>>2,...kids.reverse()]}let n=v>>2;if(n===3){n=next();n=n===15?next()+18:n+3}return n?colors(n):0};return node()}
function encodeTree(tree,places){const out=[],node=t=>{if(typeof t!=='number'){out.push(t[0]|t[1]<<2);for(let i=t.length-1;i>1;i--)node(t[i]);return}const n=t?places.get(t):0;if(n<3)out.push(n<<2);else if(n<18)out.push(12,n-3);else out.push(12,15,n-18)};node(tree);let text='';for(let i=out.length-1;i>=0;i--)text+=out[i].toString(16).toUpperCase();return text}
const treeColors=(tree,into)=>{if(typeof tree==='number')into.add(tree);else for(let i=2;i<tree.length;i++)treeColors(tree[i],into)};
const middle=(a,b)=>[(a[0]+b[0])/2,(a[1]+b[1])/2,(a[2]+b[2])/2];
/** The triangles a split makes, in the order OrcaSlicer stores them. */
function pieces(sides,special,t){const a=t[special],b=t[(special+1)%3],c=t[(special+2)%3];if(sides===1){const m=middle(b,c);return[[a,b,m],[m,c,a]]}if(sides===2){const m=middle(a,b),n=middle(a,c);return[[a,m,n],[m,b,n],[b,c,n]]}const m=middle(a,b),n=middle(b,c),o=middle(c,a);return[[a,m,o],[m,b,n],[n,c,o],[m,n,o]]}
const faceOf=(v,f,n)=>[0,1,2].map(k=>{const i=f[n*3+k]*3;return[v[i],v[i+1],v[i+2]]});

/** An object's own triangles, with the paint its file came with. */
function meshOf(o){
 if(!meshes.has(o.id))meshes.set(o.id,Promise.all(o.parts.map(async(p,index)=>{if(p.subtype!=='normal_part')return null;
  const data=await binary('/api/slicer/part?id='+project+'&object='+o.id+'&part='+index),size=new DataView(data).getUint32(0,true),head=JSON.parse(new TextDecoder().decode(new Uint8Array(data,4,size))),v=new Float32Array(data,4+size,head.vertices*3),f=new Uint32Array(data,4+size+head.vertices*12,head.faces*3);
  return{index,color:p.color,mirrored:!!head.mirrored,v,f,own:Object.fromEntries(CHANNELS.map(c=>{const s=new Uint8Array(head.faces),t=new Map();for(const [face,code] of Object.entries(head[c]||{})){const tree=decodeTree(code,n=>n);if(typeof tree==='number')s[face]=tree;else t.set(+face,tree)}return[c,{s,t}]}))}})).then(rows=>{const parts=rows.filter(Boolean);parts.painted=Object.fromEntries(CHANNELS.map(c=>[c,parts.some(p=>p.own[c].t.size||p.own[c].s.some(Boolean))]));return parts}).catch(e=>{meshes.delete(o.id);throw e}));
 return meshes.get(o.id);
}
/** The painting on an item: one {s, t} per solid part. */
async function paintingOf(item,mesh,channel='paint'){
 const key=item[channel]?.key;if(!key)return mesh.map(p=>p.own[channel]);if(paintings.has(key))return paintings.get(key);
 const value=await api('/api/slicer/paint?id='+project+'&key='+key),colors=n=>value.palette[n-1]||0,rows=mesh.map(p=>{const s=new Uint8Array(p.f.length/3),t=new Map(),row=value.parts[p.index];if(row){for(let i=0;i<row.runs.length;i+=3)s.fill(colors(row.runs[i+2]),row.runs[i],row.runs[i]+row.runs[i+1]);for(const [face,code] of Object.entries(row.trees))t.set(+face,decodeTree(code,colors))}return{s,t}});
 paintings.set(key,rows);stored.add(key);return rows;
}
/** What the 3D view draws for a painted item; null until it is loaded. */
function skinOf(item){
 const key=item.paint?.key;if(!key||session?.n===item.n&&session.key===key)return null;if(skins.has(key))return skins.get(key);skins.set(key,null);const all=skins;
 (async()=>{const mesh=await meshOf(objectOf(item)),rows=await paintingOf(item,mesh);if(skins!==all)return;const skin=view.makeSkin(mesh);rows.forEach((r,i)=>skin.update(i,r));skins.set(key,skin);if(active&&ready())scene()})().catch(e=>{if(skins!==all)return;skins.delete(key);
  if(/not saved/.test(e.message))lostPainting(key);else setTimeout(()=>{if(skins===all&&active&&ready())scene()},5000)});
 return null;
}
function lostPainting(key){for(const i of ui.items)for(const c of CHANNELS)if(i[c]?.key===key)delete i[c];toast('The last painting was not saved before the page closed.');save();render()}
/** Painted supports and seams are not drawn on the plate, so ask once if the server has them. */
const asked=new Set();
function checkMarks(item){for(const c of CHANNELS.slice(1)){const key=item[c]?.key,id=project;if(!key||stored.has(key)||paintings.has(key)||asked.has(key))continue;asked.add(key);
 api('/api/slicer/paint?id='+id+'&key='+key).then(()=>{if(id===project)stored.add(key)},e=>{if(id!==project)return;if(/not saved/.test(e.message)&&!paintings.has(key))lostPainting(key);else asked.delete(key)})}}
function tidySkins(){const live=new Set(ui.items.map(i=>i.paint?.key));for(const [key,skin] of skins)if(skin&&!live.has(key)){skin.free();skins.delete(key)}
 if(paintings.size>60){const text=JSON.stringify(ui.items)+past.join()+future.join();for(const key of paintings.keys())if(!text.includes(key))paintings.delete(key)}}

/** Saves the paintings in use on the server. One save runs at a time. */
function storePaint(){
 clearTimeout(paintTimer);const id=project,run=async()=>{for(const key of new Set(ui.items.flatMap(i=>CHANNELS.map(c=>i[c]?.key)).filter(Boolean))){if(id!==project||stored.has(key)||!paintings.has(key))continue;
  const[item,channel]=ui.items.flatMap(i=>CHANNELS.map(c=>[i,c])).find(([i,c])=>i[c]?.key===key),used=[...item[channel].used],places=new Map(used.map((c,i)=>[c,i+1])),mesh=await meshOf(objectOf(item)),parts={};
  paintings.get(key).forEach((row,i)=>{const runs=[],trees={},s=row.s;for(let f=0;f<s.length;){let e=f+1;while(e<s.length&&s[e]===s[f])e++;if(s[f])runs.push(f,e-f,places.get(s[f]));f=e}for(const [face,tree] of row.t)trees[face]=encodeTree(tree,places);parts[mesh[i].index]={runs,trees}});
  const keep=[...new Set(ui.items.flatMap(i=>CHANNELS.map(c=>i[c]?.key)).filter(Boolean))].join(),value=await api('/api/slicer/paint?id='+id+'&key='+key+'&keep='+keep,{palette:used,parts});if(id===project)stored=new Set(value.keys)}};
 return storing=(storing||Promise.resolve()).catch(()=>{}).then(run);
}

// A session holds the item being painted: its corners as they stand on the plate and which faces touch.
function prepare(part,matrix){
 const {v,f}=part,w=new Float32Array(v.length),n=f.length;for(let i=0;i<v.length;i+=3)for(let c=0;c<3;c++)w[i+c]=v[i]*matrix[0][c]+v[i+1]*matrix[1][c]+v[i+2]*matrix[2][c];
 if(!part.near){ // neighbours across each edge, with equal corners counted as one
  const bits=new Uint32Array(v.buffer,v.byteOffset,v.length),mix=(a,b,c)=>{let h=Math.imul(a,73856093)^Math.imul(b,19349663)^Math.imul(c,83492791);h^=h>>>15;h=Math.imul(h,0x2c1b3c6d);return(h^h>>>12)>>>0},room=k=>{let size=16;while(size<k*2)size*=2;return new Int32Array(size).fill(-1)};
  const same=new Uint32Array(v.length/3),spots=room(same.length);for(let i=0;i<same.length;i++){let h=mix(bits[i*3],bits[i*3+1],bits[i*3+2])&spots.length-1;while(spots[h]>=0){const j=spots[h];if(bits[j*3]===bits[i*3]&&bits[j*3+1]===bits[i*3+1]&&bits[j*3+2]===bits[i*3+2])break;h=h+1&spots.length-1}if(spots[h]<0)spots[h]=i;same[i]=spots[h]}
  const near=new Int32Array(n).fill(-1),edges=room(n);for(let e=0;e<n;e++){const at=e-e%3,a=same[f[e]],b=same[f[at+(e+1)%3]],low=Math.min(a,b),high=Math.max(a,b);let h=mix(low,high,0)&edges.length-1;for(;;){const o=edges[h];if(o<0){edges[h]=e;break}const from=o-o%3,x=same[f[o]],y=same[f[from+(o+1)%3]];if(Math.min(x,y)===low&&Math.max(x,y)===high&&near[o]<0){near[o]=at/3;near[e]=from/3;break}h=h+1&edges.length-1}}
  part.near=near}
 return{part,w,seen:new Int32Array(n/3),stamp:0};
}
const placeKey=item=>JSON.stringify(matrixOf(item));
/** Get an item ready for painting. Safe to call often: it only does what has changed. */
async function openSession(item){
 const ch=tool,key=item[ch]?.key||'',place=placeKey(item);if(session?.n===item.n&&session.key===key&&session.place===place)return;
 if(session?.n===item.n&&session.opening===key+place)return;const old=session?.n===item.n&&!session.opening?session:null;if(!old)closeSession();
 const mine=session={n:item.n,ch,key:null,opening:key+place,skin:old?.skin,rows:old?.rows,sides:old?.sides};
 try{const mesh=await meshOf(objectOf(item));if(session!==mine)return;const rows=await paintingOf(item,mesh,ch);if(session!==mine)return;
  mine.mesh=mesh;if(!old||old.place!==place)mine.sides=mesh.map(p=>prepare(p,matrixOf(item)));const fresh_=!mine.skin;mine.skin??=view.makeSkin(mesh);rows.forEach((r,i)=>{if(fresh_||mine.rows?.[i]!==r)mine.skin.update(i,r)});mine.rows=rows;mine.key=key;mine.place=place;delete mine.opening;view.live={n:item.n,skin:mine.skin,...ch==='paint'?{}:{colors:MARK_COLORS}};render();
 }catch(e){if(session===mine){session=null;if(/not saved/.test(e.message))lostPainting(key);else toast(e.message);if(tool===ch)setTool('')}}
}
function closeSession(){const s=session;session=null;stroke=null;if(view)view.live=view.cursor=view.glow=null;if(!s?.skin)return;if(s.ch==='paint'&&s.key&&!skins.get(s.key))skins.set(s.key,s.skin);else s.skin.free()}
function startPainting(){
 if(chosen().length!==1){const first=chosen()[0]||itemsOn()[0];selected=new Set(first?[first.n]:[])}const item=chosen()[0];brush.erase=false;if(marking()){brush.act='enforce';if(tool==='supports'){brush.over=item?autoAngle(item):0;markSlope()}return}if(!item)return;
 const spools=paintSpools(),mine=itemColors(item).map(c=>ui.colors[c]);if(!spools.some(s=>s.id===brush.slot)||mine.includes(brush.slot))brush.slot=(spools.find(s=>!mine.includes(s.id))||spools[0])?.id??null;
}
const settingOf=(item,key)=>item?.settings?.[key]??processValue(key);
/** The overhang angle automatic supports start at, or 0 when there are none. */
const autoAngle=item=>settingOf(item,'enable_support')==='1'&&String(settingOf(item,'support_type')).includes('(auto)')?clamp(parseFloat(settingOf(item,'support_threshold_angle'))||0,0,90):0;
const markSlope=()=>{view.slope=tool==='supports'?-Math.cos(brush.over*Math.PI/180):null};
/** With 'only on overhangs', faces must look down further than this. */
const downLimit=()=>tool==='supports'&&brush.only&&brush.over>0?-Math.cos(Math.min(brush.over+1,90)*Math.PI/180):null;
function stopPainting(){if(stroke)painter.paintEnd(false);closeSession()}

// Shapes that cut triangles: test = 1 all inside, -1 all outside, 0 in between.
const away2=(p,a,d,l)=>{const x=p[0]-a[0],y=p[1]-a[1],z=p[2]-a[2],k=l?clamp((x*d[0]+y*d[1]+z*d[2])/l,0,1):0;return(x-d[0]*k)**2+(y-d[1]*k)**2+(z-d[2]*k)**2};
const centreOf=t=>[0,1,2].map(i=>(t[0][i]+t[1][i]+t[2][i])/3),roundOf=(t,c)=>Math.sqrt(Math.max(...t.map(p=>(p[0]-c[0])**2+(p[1]-c[1])**2+(p[2]-c[2])**2)));
/** Everything within r of the line from a along d. */
function capsule(a,d,r,fine=clamp(r/5,.1,.5)){const l=dotp(d,d);fine*=fine;return{test(t){if(t.every(p=>away2(p,a,d,l)<=r*r))return 1;const c=centreOf(t);return away2(c,a,d,l)>(r+roundOf(t,c))**2?-1:0},centre:t=>away2(centreOf(t),a,d,l)<=r*r,long:(p,q)=>(p[0]-q[0])**2+(p[1]-q[1])**2+(p[2]-q[2])**2>fine}}
/** Everything between two heights. */
const band=(low,high,fine)=>({low,high,test(t){const a=Math.min(t[0][2],t[1][2],t[2][2]),b=Math.max(t[0][2],t[1][2],t[2][2]);return a>=low-1e-4&&b<=high+1e-4?1:b<=low+1e-4||a>=high-1e-4?-1:0},centre(t){const z=(t[0][2]+t[1][2]+t[2][2])/3;return z>low&&z<high},long:(p,q)=>Math.abs(p[2]-q[2])>fine});
/** Give the part of a face inside a shape a new state, splitting triangles along its edge. */
function cutTree(shape,tree,t,state){
 const how=shape.test(t);if(how)return how>0?state:tree;
 let sides,special,kids;if(typeof tree==='number'){if(tree===state)return tree;
  const long=[0,1,2].filter(i=>shape.long(t[(i+1)%3],t[(i+2)%3]));if(!long.length)return shape.centre(t)?state:tree;
  sides=long.length;special=sides===1?long[0]:sides===2?3-long[0]-long[1]:0;kids=Array(sides+1).fill(tree)}else{[sides,special,...kids]=tree}
 return joined(tree,sides,special,kids,pieces(sides,special,t).map((p,i)=>cutTree(shape,kids[i],p,state)));
}
const joined=(tree,sides,special,kids,now)=>typeof now[0]==='number'&&now.every(x=>x===now[0])?now[0]:typeof tree!=='number'&&now.every((x,i)=>x===kids[i])?tree:[sides,special,...now];
/** Give the marked leaves of a split face a new state. */
function repaint(tree,marks,state){let n=0;const go=t=>{if(typeof t==='number')return marks[n++]?state:t;const[sides,special,...kids]=t;return joined(t,sides,special,kids,kids.map(go))};return go(tree)}
const normalOf=t=>cross(sub(t[1],t[0]),sub(t[2],t[0]));

// A cell is a whole face (leaf -1) or one leaf of a split face. Cells know which cells they touch, so a fill can stop at another colour.
const CELLS=new WeakMap();
function cells(tree){
 const known=CELLS.get(tree);if(known)return known;const tri=[],state=[],grow=(t,p)=>{if(typeof t==='number'){tri.push(p);state.push(t);return{p,i:tri.length-1}}return{p,kids:pieces(t[0],t[1],p).map((q,n)=>grow(t[n+2],q))}},root=grow(tree,[[0,0,0],[1,0,0],[0,1,0]]);
 const weights=([a,b,c],u,v)=>{const ux=b[0]-a[0],uy=b[1]-a[1],vx=c[0]-a[0],vy=c[1]-a[1],x=u-a[0],y=v-a[1],k=ux*vy-uy*vx,s=(x*vy-y*vx)/k,t=(ux*y-uy*x)/k;return[1-s-t,s,t]};
 const find=(u,v)=>{let node=root;while(node.kids){let best=-Infinity,next=node.kids[0];for(const kid of node.kids){const m=Math.min(...weights(kid.p,u,v));if(m>best){best=m;next=kid}}node=next}return node.i};
 const links=tri.map(()=>[]),rims=tri.map(()=>[]),border=[[],[],[]],along=[p=>p[0],p=>p[1],p=>1-p[1]],on=[p=>p[1]===0,p=>p[0]+p[1]===1,p=>p[0]===0];
 tri.forEach((p,i)=>{for(let k=0;k<3;k++){const a=p[k],b=p[(k+1)%3],c=p[(k+2)%3],edge=on.findIndex(f=>f(a)&&f(b));
  if(edge>=0){const x=along[edge](a),y=along[edge](b),lo=Math.min(x,y),hi=Math.max(x,y);rims[i].push([edge,lo,hi,k]);border[edge].push({leaf:i,lo,hi});continue}
  const u=a[0]+(b[0]-a[0])*.38,v=a[1]+(b[1]-a[1])*.38,x=u+(u-c[0])*1e-5,y=v+(v-c[1])*1e-5,j=find(x,y);if(j===i)continue;if(!links[i].some(l=>l[0]===j))links[i].push([j,k]);
  if(!links[j].some(l=>l[0]===i)){const m=weights(tri[j],x,y);links[j].push([i,(m.indexOf(Math.min(...m))+1)%3])}}});
 const made={tri,state,links,rims,border,find};CELLS.set(tree,made);return made;
}
/** Visit the cells next to one: visit(face, leaf, which of this cell's edges, shared share of the face's edge, face edge or -1). */
function nextTo(side,row,face,leaf,visit){
 const{near,f,v}=side.part,tree=row.t.get(face),across=(k,lo,hi,edge)=>{const g=near[face*3+k];if(g<0)return;const other=row.t.get(g);if(!other){visit(g,-1,edge,hi-lo,k);return}
  let to=0;while(to<2&&near[g*3+to]!==face)to++;const a=f[face*3+k]*3,b=f[g*3+to]*3,same=v[a]===v[b]&&v[a+1]===v[b+1]&&v[a+2]===v[b+2],low=same?lo:1-hi,high=same?hi:1-lo;
  for(const r of cells(other).border[to]){const shared=Math.min(high,r.hi)-Math.max(low,r.lo);if(shared>1e-9)visit(g,r.leaf,edge,shared,k)}};
 if(!tree){for(let k=0;k<3;k++)across(k,0,1,k);return}
 const c=cells(tree);for(const[j,edge]of c.links[leaf])visit(face,j,edge,1,-1);for(const[k,lo,hi,edge]of c.rims[leaf])across(k,lo,hi,edge);
}
const stateAt=(row,face,leaf)=>leaf<0?row.s[face]:cells(row.t.get(face)).state[leaf];
function cellTriangle(side,row,face,leaf){const t=faceOf(side.w,side.part.f,face);if(leaf<0)return t;return cells(row.t.get(face)).tri[leaf].map(([u,v])=>[0,1,2].map(i=>t[0][i]+(t[1][i]-t[0][i])*u+(t[2][i]-t[0][i])*v))}
function normalsOf(side){
 if(side.normals)return side.normals;const{w,part:{f}}=side,out=side.normals=new Float32Array(f.length),sign=side.part.mirrored?-1:1;
 for(let i=0;i<f.length;i+=3){const a=f[i]*3,b=f[i+1]*3,c=f[i+2]*3,x=w[b]-w[a],y=w[b+1]-w[a+1],z=w[b+2]-w[a+2],p=w[c]-w[a],q=w[c+1]-w[a+1],r=w[c+2]-w[a+2],nx=y*r-z*q,ny=z*p-x*r,nz=x*q-y*p,l=Math.hypot(nx,ny,nz);if(l>1e-12){out[i]=nx/l*sign;out[i+1]=ny/l*sign;out[i+2]=nz/l*sign}}return out;
}
/** The connected cells of one colour around a cell, up to edges sharper than the limit (a cosine, or null). */
function flood(side,row,face,leaf,same,limit=null){
 const whole=new Uint8Array(row.s.length),split=new Map(),list=[[face,leaf]],normals=limit==null?null:normalsOf(side);
 const has=(g,l)=>l<0?whole[g]===1:!!split.get(g)?.[l],mark=(g,l)=>{if(l<0){whole[g]=1;return}let m=split.get(g);if(!m)split.set(g,m=new Uint8Array(cells(row.t.get(g)).state.length));m[l]=1};mark(face,leaf);
 for(let q=0;q<list.length;q++){const[at,part]=list[q];nextTo(side,row,at,part,(g,l)=>{if(has(g,l)||!same(stateAt(row,g,l)))return;
  if(normals&&g!==at){const a=at*3,b=g*3,d=normals[a]*normals[b]+normals[a+1]*normals[b+1]+normals[a+2]*normals[b+2];if(d<limit&&(normals[a]||normals[a+1]||normals[a+2])&&(normals[b]||normals[b+1]||normals[b+2]))return}
  mark(g,l);list.push([g,l])})}
 return{list,split,has};
}
const lookKey=()=>marking()?'':JSON.stringify([ui.colors,chosen()[0]?.as]);
/** What a state looks like on a part: the spool it prints from. */
const looks=part=>{if(marking())return v=>v;const known=new Map(),item=chosen()[0];return v=>{if(!known.has(v))known.set(v,ui.colors[shownAs(item,v||part.color)]??'c'+(v||part.color));return known.get(v)}};
/** What Smart fill covers for supports: whole faces, across any paint, up to edges sharper than the angle. */
function smoothAt(hit){
 const old=session.region,down=downLimit(),key=[hit.side,brush.angle,down].join();if(old?.key===key&&old.whole[hit.face])return old;
 const side=session.sides[hit.side],{near}=side.part,normals=normalsOf(side),limit=Math.cos(brush.angle*Math.PI/180)-1e-4,whole=new Uint8Array(side.part.f.length/3),faces=[],go=f=>{if(!whole[f]&&(down===null||normals[f*3+2]<down)){whole[f]=1;faces.push(f)}};go(hit.face);
 for(let q=0;q<faces.length;q++){const a=faces[q]*3;for(let k=0;k<3;k++){const g=near[a+k],b=g*3;if(g>=0&&clamp(normals[a]*normals[b]+normals[a+1]*normals[b+1]+normals[a+2]*normals[b+2],0,1)>=limit)go(g)}}
 return session.region={key,side:hit.side,whole,faces};
}
function regionAt(hit,rows){
 const side=session.sides[hit.side],row=rows[hit.side],tree=row.t.get(hit.face),leaf=tree?cells(tree).find(hit.u,hit.v):-1,old=session.region;if(old&&old.rows===rows&&old.look===lookKey()&&old.side===hit.side&&old.angle===brush.angle&&old.has(hit.face,leaf))return old;
 const look=looks(side.part),mine=look(stateAt(row,hit.face,leaf)),found=flood(side,row,hit.face,leaf,v=>look(v)===mine,brush.angle>=180?null:Math.cos(brush.angle*Math.PI/180)-1e-6);
 return Object.assign(found,{rows,look:lookKey(),side:hit.side,angle:brush.angle,start:stateAt(row,hit.face,leaf)});
}
/** The layers a Height range stroke covers at a hit, as heights above the plate. */
function layersAt(hit){
 const own=chosen()[0]?.settings||{},step=parseFloat(own.layer_height??processValue('layer_height'))||.2,first=parseFloat(processValue('initial_layer_print_height'))||step,z=hit.point[2]+hit.place[2]-(hit.up>.5?1e-3:-1e-3),n=z<first?0:Math.floor((z-first)/step+1e-6)+1,count=Math.max(1,Math.round(brush.height/step)),at=k=>k?first+(k-1)*step:0;
 return{low:at(n),high:at(n+count),step};
}
/** Visit every face a tool covers at a hit: visit(side, face, (tree, corners, state) => tree). */
function walk(hit,last,rows,visit){
 const side=session.sides[hit.side],{w,part}=side,f=part.f;
 if(brush.kind==='triangle'){visit(hit.side,hit.face,(tree,t,state)=>state);return}
 if(brush.kind==='fill'&&marking()){const r=smoothAt(hit);if(stroke){if(stroke.region===r)return;stroke.region=r}for(const face of r.faces)visit(hit.side,face,(tree,t,state)=>state);return}
 if(brush.kind==='fill'){const r=regionAt(hit,rows);if(stroke&&r.start===stroke.states[hit.side])return;for(const[face,leaf]of r.list)if(leaf<0)visit(hit.side,face,(tree,t,state)=>state);for(const[face,marks]of r.split)visit(hit.side,face,(tree,t,state)=>repaint(tree,marks,state));return}
 if(brush.kind==='height'){const{low,high,step}=layersAt(hit),shape=band(low-hit.place[2],high-hit.place[2],step/2);if(stroke){if(stroke.band===low)return;stroke.band=low}
  session.sides.forEach((s,index)=>{const g=s.part.f,v=s.w;for(let i=0;i<g.length;i+=3){const a=v[g[i]*3+2],b=v[g[i+1]*3+2],c=v[g[i+2]*3+2],lo=Math.min(a,b,c),hi=Math.max(a,b,c);if(hi<shape.low-1e-3||lo>shape.high+1e-3)continue;
   if(hi-lo<1e-3){const up=normalsOf(s)[i+2]>0;if(up?lo>shape.low+1e-3:lo<shape.high-1e-3)visit(index,i/3,(tree,t,state)=>state);continue}visit(index,i/3,(tree,t,state)=>cutTree(shape,tree,t,state))}});return}
 // Circle works on what the camera sees, flattened along the line of sight. Sphere reaches around corners.
 const round=brush.kind==='circle',ray=unit(sub(hit.point,hit.eye)),flat=p=>{const k=dotp(p,ray);return[p[0]-ray[0]*k,p[1]-ray[1]*k,p[2]-ray[2]*k]},r=brushRadius(),down=downLimit(),normals=down===null?null:normalsOf(side),near=last&&last.side===hit.side,from=near?last.point:hit.point,a=round?flat(from):from,shape=capsule(a,sub(round?flat(hit.point):hit.point,a),r,marking()?Math.min(r/5,.05):undefined);
 const queue=[hit.face],stamp=++side.stamp,seen=side.seen;seen[hit.face]=stamp;if(near&&seen[last.face]!==stamp){seen[last.face]=stamp;queue.push(last.face)}const starts=queue.length,flip=dotp(normalOf(faceOf(w,f,hit.face)),sub(hit.eye,hit.point))<0?-1:1;
 for(let q=0;q<queue.length;q++){const face=queue[q];if(normals&&!(normals[face*3+2]<down))continue;const t=faceOf(w,f,face);if(round&&q>=starts&&dotp(normalOf(t),sub(hit.eye,t[0]))*flip<0)continue;if(shape.test(round?t.map(flat):t)<0&&q>=starts)continue;
  visit(hit.side,face,(tree,t,state)=>cutTree(shape,tree,round?t.map(flat):t,state));for(let k=0;k<3;k++){const next=part.near[face*3+k];if(next>=0&&seen[next]!==stamp){seen[next]=stamp;queue.push(next)}}}
}
function rayHit(e){
 const s=session;if(!s?.skin||s.opening)return null;const place=view.placeOf(s.n);if(!place)return null;const {eye,ray}=view.ray(e),o=sub(eye,place);let best=null;
 s.sides.forEach(({w,part},side)=>{const f=part.f;for(let i=0;i<f.length;i+=3){const a=f[i]*3,b=f[i+1]*3,c=f[i+2]*3,ax=w[a],ay=w[a+1],az=w[a+2],e1x=w[b]-ax,e1y=w[b+1]-ay,e1z=w[b+2]-az,e2x=w[c]-ax,e2y=w[c+1]-ay,e2z=w[c+2]-az,px=ray[1]*e2z-ray[2]*e2y,py=ray[2]*e2x-ray[0]*e2z,pz=ray[0]*e2y-ray[1]*e2x,k=e1x*px+e1y*py+e1z*pz;if(k<1e-12&&k>-1e-12)continue;const tx=o[0]-ax,ty=o[1]-ay,tz=o[2]-az,u=(tx*px+ty*py+tz*pz)/k;if(u<0||u>1)continue;const qx=ty*e1z-tz*e1y,qy=tz*e1x-tx*e1z,qz=tx*e1y-ty*e1x,v=(ray[0]*qx+ray[1]*qy+ray[2]*qz)/k;if(v<0||u+v>1)continue;const t=(e2x*qx+e2y*qy+e2z*qz)/k;if(t>0&&(!best||t<best.t))best={t,u,v,side,face:i/3}}});
 if(!best)return null;best.point=o.map((v,i)=>v+ray[i]*best.t);best.eye=o;const {w,part}=s.sides[best.side];best.normal=unit(normalOf(faceOf(w,part.f,best.face)));best.up=best.normal[2]*(part.mirrored?-1:1);if(dotp(best.normal,ray)>0)best.normal=best.normal.map(v=>-v);best.ray=ray;best.place=place;return best;
}
/** Paint at a hit, or along the way from the one before. */
function apply(hit,last){
 const changed=session.sides.map(()=>[]);walk(hit,last,stroke.rows,(index,face,change)=>{const row=stroke.rows[index],side=session.sides[index],old=row.t.get(face)??row.s[face],now=change(old,faceOf(side.w,side.part.f,face),stroke.states[index]);if(now===old)return;if(typeof now==='number'){row.s[face]=now;row.t.delete(face)}else row.t.set(face,now);changed[index].push(face)});
 changed.forEach((list,i)=>{if(list.length){stroke.changed=true;session.skin.update(i,stroke.rows[i],list)}});
}

// ---- what the next click would paint ----
const glowColor=()=>marking()?brush.act==='erase'?'#ffffff':MARK_COLORS[ACTS[brush.act]]:brush.erase?'#ffffff':slotOf(brush.slot)?.color||NEUTRAL;
/** Triangles and outline of a set of cells. */
function glowCells(side,row,list,has,tri,edges){for(const[face,leaf]of list){const t=cellTriangle(side,row,face,leaf),open=[true,true,true];tri.push(...t[0],...t[1],...t[2]);nextTo(side,row,face,leaf,(g,l,k)=>{if(has(g,l))open[k]=false});for(let k=0;k<3;k++)if(open[k])edges.push(...t[k],...t[(k+1)%3])}}
function highlight(hit){
 const color=glowColor(),base=brush.kind+color,rows=session.rows,tri=[],edges=[];let key='';
 if(brush.kind==='fill'&&marking()){const r=smoothAt(hit);key=base+r.key+':'+r.faces[0];if(view.glow?.key===key)return;const side=session.sides[r.side],{near}=side.part;for(const face of r.faces){const t=faceOf(side.w,side.part.f,face);tri.push(...t[0],...t[1],...t[2]);for(let k=0;k<3;k++)if(!(near[face*3+k]>=0&&r.whole[near[face*3+k]]))edges.push(...t[k],...t[(k+1)%3])}}
 else if(brush.kind==='fill'){const r=regionAt(hit,rows);if(session.region===r&&view.glow?.key===base)return;session.region=r;key=base;glowCells(session.sides[r.side],rows[r.side],r.list,r.has,tri,edges)}
 else if(brush.kind==='triangle'){key=base+hit.side+':'+hit.face;if(view.glow?.key===key)return;const side=session.sides[hit.side],t=faceOf(side.w,side.part.f,hit.face);tri.push(...t.flat());for(let k=0;k<3;k++)edges.push(...t[k],...t[(k+1)%3])}
 else if(brush.kind==='height'){const{low,high}=layersAt(hit),a=low-hit.place[2],b=high-hit.place[2];key=base+low+':'+high;if(view.glow?.key===key)return;
  // Cut exactly at the two heights; only painting itself has to split triangles.
  const keep=(poly,z,up)=>{const out=[];poly.forEach((p,i)=>{const q=poly[(i+1)%poly.length],x=up?p[2]-z:z-p[2],y=up?q[2]-z:z-q[2];if(x>=0)out.push(p);if(x*y<0){const k=x/(x-y);out.push([p[0]+(q[0]-p[0])*k,p[1]+(q[1]-p[1])*k,z])}});return out};
  walk(hit,null,rows,(index,face)=>{const side=session.sides[index],t=faceOf(side.w,side.part.f,face),level=Math.max(t[0][2],t[1][2],t[2][2])-Math.min(t[0][2],t[1][2],t[2][2])<1e-3,poly=level?t:keep(keep(t,a,true),b,false);for(let i=2;i<poly.length;i++)tri.push(...poly[0],...poly[i-1],...poly[i]);if(!level)poly.forEach((p,i)=>{const q=poly[(i+1)%poly.length];if(p[2]===q[2]&&(Math.abs(p[2]-a)<1e-5||Math.abs(p[2]-b)<1e-5))edges.push(...p,...q)})})}
 else{const marked=(tree,t)=>{if(tree===-1)tri.push(...t[0],...t[1],...t[2]);else if(typeof tree!=='number')pieces(tree[0],tree[1],t).forEach((p,i)=>marked(tree[i+2],p))};walk(hit,null,rows,(index,face,change)=>{const side=session.sides[index],t=faceOf(side.w,side.part.f,face);marked(change(0,t,-1),t)})}
 view.setGlow(tri,edges,hit.place,color,key);
}
/** Small spots of one colour inside another: [{side, cells, area, state}], where state is the colour around them. */
function findGaps(){
 const s=session;if(!s?.rows||s.opening)return[];if(s.spots?.rows!==s.rows||s.spots.look!==lookKey()){const all=[];
  s.sides.forEach((side,index)=>{const row=s.rows[index];if(!row.t.size&&row.s.every(v=>v===row.s[0]))return;const look=looks(side.part),done=new Uint8Array(row.s.length),parts=new Map();
   const isDone=(g,l)=>l<0?done[g]:parts.get(g)?.[l],finish=(g,l)=>{if(l<0){done[g]=1;return}let m=parts.get(g);if(!m)parts.set(g,m=new Uint8Array(cells(row.t.get(g)).state.length));m[l]=1};
   const start=(face,leaf)=>{if(isDone(face,leaf))return;const mine=look(stateAt(row,face,leaf)),list=[[face,leaf]];finish(face,leaf);let area=0;for(let q=0;q<list.length;q++){const[at,l]=list[q];if(area<=GAP_MAX)area+=Math.hypot(...normalOf(cellTriangle(side,row,at,l)))/2;nextTo(side,row,at,l,(g,m)=>{if(!isDone(g,m)&&look(stateAt(row,g,m))===mine){finish(g,m);list.push([g,m])}})}if(area<=GAP_MAX)all.push({side:index,cells:list,area})};
   for(let face=0;face<row.s.length;face++){const tree=row.t.get(face);if(tree)cells(tree).state.forEach((_,leaf)=>start(face,leaf));else start(face,-1)}});
  s.spots={rows:s.rows,look:lookKey(),all}}
 return s.spots.all.filter(g=>g.area<=brush.gap).map(g=>{const side=s.sides[g.side],row=s.rows[g.side],mine=new Set(g.cells.map(c=>c.join())),around=new Map();
  for(const[face,leaf]of g.cells){const t=cellTriangle(side,row,face,leaf);nextTo(side,row,face,leaf,(h,l,k,share,edge)=>{if(mine.has(h+','+l))return;const line=edge<0?sub(t[(k+1)%3],t[k]):sub(faceOf(side.w,side.part.f,face)[(edge+1)%3],faceOf(side.w,side.part.f,face)[edge]),state=stateAt(row,h,l);around.set(state,(around.get(state)||0)+share*Math.hypot(...line))})}
  return{...g,state:[...around].sort((a,b)=>b[1]-a[1])[0]?.[0]}}).filter(g=>g.state!=null);
}
function showGaps(){
 const s=session;if(!s||s.opening||!view.placeOf(s.n))return;const key='gap'+brush.gap+lookKey();if(s.gaps?.rows===s.rows&&s.gaps.key===key&&view.glow?.key===key)return;const found=findGaps(),tri=[],edges=[];s.gaps={rows:s.rows,key,found};
 for(const g of found){const mine=new Set(g.cells.map(c=>c.join()));glowCells(s.sides[g.side],s.rows[g.side],g.cells,(f,l)=>mine.has(f+','+l),tri,edges)}view.setGlow(tri,edges,view.placeOf(s.n),'#ffd60a',key);
}
function fillGaps(){
 const item=chosen()[0],found=session?.gaps?.found;if(!item||!found?.length||busyJob)return;const rows=session.rows.map(r=>({s:r.s.slice(),t:new Map(r.t)}));
 for(const g of found){const row=rows[g.side],leaves=new Map();for(const[face,leaf]of g.cells){if(leaf<0){row.s[face]=g.state;continue}if(!leaves.has(face))leaves.set(face,[]);leaves.get(face).push(leaf)}
  for(const[face,list]of leaves){const from=session.rows[g.side].t.get(face),marks=(row.marks??=new Map()).get(face)||new Map();for(const leaf of list)marks.set(leaf,g.state);row.marks.set(face,marks);let n=0;const go=t=>{if(typeof t==='number'){const now=marks.get(n++);return now??t}const[sides,special,...kids]=t;return joined(t,sides,special,kids,kids.map(go))},now=go(from);if(typeof now==='number'){row.s[face]=now;row.t.delete(face)}else row.t.set(face,now)}}
 rows.forEach((r,i)=>{delete r.marks;session.skin.update(i,r)});usePainting(item,rows);commit();toast(found.length+(found.length===1?' gap filled':' gaps filled'));
}
let waiting=null,frameOn=0;
function paintFrame(){
 frameOn=0;const e=waiting;waiting=null;if(!e||!painting())return;const hit=rayHit(e),show=hit&&!(e.touch&&!stroke),ringed=brush.kind==='circle'||brush.kind==='sphere';
 view.cursor=show&&ringed?{at:hit.point.map((v,i)=>v+hit.place[i]),normal:hit.ray,r:brushRadius(),ball:brush.kind==='sphere'}:null;
 if(stroke){if(hit)apply(hit,stroke.last);stroke.last=hit}if(brush.kind!=='gap'){if(show&&!stroke)highlight(hit);else view.glow=null}view.draw()}
// What the 3D view calls while the paint tool is on.
const painter={
 paintDown(e,n){
  if(busyJob){toast('Wait until slicing is done.');return true}const item=itemsOn().find(i=>i.n===n);if(!item)return false;if(!selected.has(n)||selected.size>1){selected=new Set([n]);render();if(session?.n!==n||session.opening)return true}if(!session||session.opening)return true;if(brush.kind==='gap')return false;
  if(marking()){const state=e.button===2?2:e.shiftKey?0:ACTS[brush.act];stroke={before:JSON.stringify([ui.extra,ui.colors]),mark:state,from:[e.clientX,e.clientY],item,changed:false,last:null,rows:session.rows.map(r=>({s:r.s.slice(),t:new Map(r.t)})),states:session.mesh.map(()=>state)};this.paintMove(e);return true}
  const slot=slotOf(brush.slot),erase=brush.erase||e.shiftKey;if(!erase&&!slot?.loaded){toast('Choose a color first.');return true}const before=JSON.stringify([ui.extra,ui.colors]),color=erase?0:spoolColor(slot,item);if(color==null)return true;
  stroke={before,erase,slot,item,changed:false,last:null,rows:session.rows.map(r=>({s:r.s.slice(),t:new Map(r.t)})),states:session.mesh.map(p=>ui.colors[shownAs(item,p.color)]===slot?.id?0:color)};this.paintMove(e);return true},
 paintMove(e){const[x,y]=stroke?.from||[],lock=stroke&&['circle','sphere'].includes(brush.kind)?brush.lock:'';waiting={clientX:lock==='vertical'?x:e.clientX,clientY:lock==='horizontal'?y:e.clientY,touch:e.pointerType==='touch'};if(!frameOn)frameOn=requestAnimationFrame(paintFrame)},
 paintLeave(){if(!stroke&&(view.cursor||view.glow)&&brush.kind!=='gap'){waiting=null;view.cursor=view.glow=null;view.draw()}},
 /** Ctrl + wheel changes the size, height or angle of the tool in hand. */
 paintWheel(e){const p=toolSetting();if(!p||stroke)return;setBrush(p,brush[p.name]+(e.deltaY<0?1:-1)*(p.name==='angle'&&!marking()?5:p.step));this.paintMove(e)},
 paintEnd(keep){
  if(!stroke)return;if(keep&&waiting){cancelAnimationFrame(frameOn);paintFrame()}const s=stroke;stroke=null;waiting=null;
  if(!keep||!s.changed||!session){[ui.extra,ui.colors]=JSON.parse(s.before);if(session&&s.changed)session.rows.forEach((r,i)=>session.skin.update(i,r));view.draw();return}
  usePainting(s.item,s.rows);if(s.mark===undefined){if(!s.erase)oneSource(s.slot)}else if(s.mark===1&&session.ch==='supports')enforce(s.item);commit()}
};
function usePainting(item,rows){
 const ch=session.ch,seen=new Set(ch==='paint'?solids(objectOf(item)).map(p=>p.color):[]);let any=session.mesh.painted[ch];for(const r of rows){const here=new Set();for(const c of r.s)here.add(c);for(const t of r.t.values())treeColors(t,here);for(const c of here)if(c){seen.add(c);any=true}}
 session.rows=rows;if(!any){delete item[ch];session.key='';return}
 const key=[...crypto.getRandomValues(new Uint8Array(16))].map(v=>v.toString(16).padStart(2,'0')).join('');paintings.set(key,rows);item[ch]={key,used:[...seen]};session.key=key;tidySkins();clearTimeout(paintTimer);paintTimer=setTimeout(()=>storePaint().catch(e=>toast('Could not save the painting: '+e.message)),500);
}
function clearPainting(){const item=chosen()[0];if(!session||session.opening||!item||busyJob)return;const rows=session.rows.map(r=>({s:new Uint8Array(r.s.length),t:new Map()}));rows.forEach((r,i)=>session.skin.update(i,r));usePainting(item,rows);commit()}
const GAP_MAX=20,PAINT_TOOLS={
 circle:['Circle','C','Paint what you see inside the circle'],sphere:['Sphere','S','Paint everything inside the ball, also around corners'],triangle:['Triangle','T','Color one triangle of the model'],
 height:['Height range','H','Color all around the model between two heights, in whole layers'],fill:['Fill','F','Color a surface up to another color or a sharp edge'],gap:['Gap fill','G','Find small leftover spots and give them the color around them']};
/** The number that goes with the tool in hand. */
function toolSetting(){
 if(marking())return{fill:{name:'angle',label:'Smart fill angle',min:0,max:90,step:1,unit:'°'},gap:{name:'gap',label:'Gap area',min:0,max:5,step:.2,unit:'mm²'}}[brush.kind]||{name:'radius',label:'Brush size',min:.4,max:8,step:.2,unit:'mm',note:'Radius of the brush'};
 const step=Math.max(.04,parseFloat(chosen()[0]?.settings?.layer_height??processValue('layer_height'))||.2);brush.height??=step;
 return{circle:{name:'size',label:'Size',min:.5,max:40,step:.5,unit:'mm'},sphere:{name:'size',label:'Size',min:.5,max:40,step:.5,unit:'mm'},height:{name:'height',label:'Height',min:step,max:20,step,unit:'mm'},fill:{name:'angle',label:'Edge',min:1,max:180,step:1,unit:'°'},gap:{name:'gap',label:'Area',min:.1,max:GAP_MAX,step:.1,unit:'mm²'}}[brush.kind]||null;
}
function setBrush(p,value){if(!Number.isFinite(value))value=brush[p.name];brush[p.name]=+clamp(Math.round(value/p.step)*p.step,p.min,p.max).toFixed(3);const box=$id('slGizmo');for(const i of box.querySelectorAll('[data-brush="'+p.name+'"]'))if(i!==document.activeElement||i.type==='range')i.value=brush[p.name];if(p.name==='over'){markSlope();view.glow=null;view.draw()}else if(brush.kind==='gap')render();else view.glow=null}
function setBrushKind(kind){if(stroke)return;brush.kind=kind;view.cursor=view.glow=null;render()}
const pressed=(b,on)=>{b.setAttribute('aria-pressed',String(on));return b},group=(name,label)=>{const g=el('div',{className:name});g.setAttribute('role','group');g.setAttribute('aria-label',label);return g},title=t=>el('h3',{textContent:t}),named=(b,text)=>{b.title=text;b.setAttribute('aria-label',text);return b};
const toolRow=()=>{const tools=group(toolKinds().length<4?'tools few':'tools','Tool type');for(const kind of toolKinds()){const[label,letter,tip]=PAINT_TOOLS[kind],b=pressed(named(el('button',{type:'button'},icon('paint_'+kind)),label+' ('+letter+')'+(marking()?'':': '+tip)),brush.kind===kind);b.onclick=()=>setBrushKind(kind);tools.append(b)}return tools};
const numberLine=p=>{const range=el('input',{type:'range',min:p.min,max:p.max,step:p.step,value:brush[p.name]}),box=el('input',{type:'text',inputMode:'decimal',autocomplete:'off',value:brush[p.name]});for(const i of[range,box]){i.dataset.brush=p.name;i.setAttribute('aria-label',p.label)}range.oninput=()=>setBrush(p,+range.value);box.onchange=()=>{setBrush(p,parseFloat(box.value.replace(',','.')));box.value=brush[p.name]};box.onkeydown=e=>{if(e.key==='Enter')box.blur()};return el('div',{className:'line',title:p.note||''},el('span',{textContent:p.label}),range,box,el('em',{textContent:p.unit}))};
const anyPaint=()=>(session?.rows||[]).some(r=>r.t.size||r.s.some(Boolean));
const panelFoot=(...more)=>{const help=pressed(named(el('button',{type:'button',className:'slib'},icon('keyboard')),'Shortcuts'),!!brush.help);help.onclick=()=>{brush.help=!brush.help;render()};const done=el('button',{type:'button',textContent:'Done',title:'Stop painting (Esc)'});done.onclick=()=>setTool('');return el('div',{className:'foot'},help,...more,el('span',{className:'spacer'}),done)};
const gapButton=(gaps,off)=>{const go=el('button',{type:'button',className:'primary',textContent:gaps?'Fill '+gaps+(gaps===1?' gap':' gaps'):'No gaps this small',disabled:!gaps||off||busyJob});go.onclick=fillGaps;return go};
/** Support and seam painting, laid out like OrcaSlicer's own. */
function drawMarkPanel(box){
 const item=chosen()[0],mark=marking();if(item&&!stroke)openSession(item);const off=!session||!!session.opening,gap=brush.kind==='gap';box.classList.add('slpaint');if(gap&&item&&!off&&!stroke)showGaps();
 const gaps=gap?session?.gaps?.found?.length||0:0,painted=!off&&anyPaint(),auto=item?autoAngle(item):0,idle=tool==='supports'&&!!item&&painted&&settingOf(item,'enable_support')!=='1',key='mark'+JSON.stringify([tool,item?.n,brush.kind,brush.act,brush.lock,brush.only,brush.help,gaps,off,painted,auto,idle,busyJob]);if(box.dataset.key===key)return;box.dataset.key=key;
 if(!item){box.replaceChildren(title(mark.title),el('p',{textContent:'Click the model you want to paint.'}));return}
 const acts=group('acts','What the left mouse button does');for(const[act,text,tip]of[['enforce','Enforce',mark.enforce],['block','Block',mark.block+' (or use the right mouse button)'],['erase','Erase','Erase (E, or hold Shift)']]){const dot=el('i');dot.style.background=act==='erase'?'transparent':MARK_COLORS[ACTS[act]];const b=pressed(named(el('button',{type:'button'},dot,text),tip),brush.act===act);b.onclick=()=>{brush.act=act;view.glow=null;render()};acts.append(b)}
 const check=(text,on,set,tip='')=>{const i=el('input',{type:'checkbox',checked:on});i.onchange=()=>{set(i.checked);session&&(session.region=null);view.glow=null;render()};return el('label',{title:tip},i,text)},round=['circle','sphere'].includes(brush.kind),wide=line=>{line.classList.add('wide');return line};
 const locks=round?[['vertical','Vertical','Keep a stroke straight up and down'],...tool==='supports'?[['horizontal','Horizontal','Keep a stroke level']]:[]].map(([v,t,tip])=>check(t,brush.lock===v,on=>{brush.lock=on?v:''},tip)):[];
 const only=tool==='supports'&&!gap?[check('On highlighted overhangs only',brush.only,on=>{brush.only=on},'Paints only on the faces marked by “Highlight overhangs”')]:[];
 const over=tool==='supports'?[el('div',{className:'over'},wide(numberLine({name:'over',label:'Highlight overhangs',min:0,max:90,step:1,unit:'°',note:auto?'Automatic supports start at '+auto+'°':'No automatic supports'})))]:[];
 const warn=idle?[el('div',{className:'warn'},el('p',{textContent:'Supports are off for this model, so this painting does nothing.'}),(()=>{const b=el('button',{type:'button',textContent:'Turn on',disabled:busyJob});b.onclick=()=>{const has=t=>typeof t==='number'?t===1:t.slice(2).some(has);enforce(item,(session?.rows||[]).some(r=>r.s.includes(1)||[...r.t.values()].some(has)));commit()};return b})())]:[];
 const clear=el('button',{type:'button',textContent:'Erase all',title:tool==='supports'?'Remove all painted supports from this model':'Remove all painted seams from this model',disabled:!painted||busyJob});clear.onclick=clearPainting;
 const p=toolSetting(),touch=matchMedia('(pointer:coarse)').matches,keys_=gap?[[p.label,'Ctrl + wheel']]:[[mark.enforce,'Left button'],[mark.block,'Right button'],['Erase','Shift + left button'],[p.label,'Ctrl + wheel'],['Turn the view','Left drag beside the model'],['Move the view','Right drag beside the model'],['Tools',mark.kinds.map(k=>PAINT_TOOLS[k][1]).join(' ')]];
 box.replaceChildren(title(mark.title),...gap?[]:[acts],title('Tool type: '+(brush.kind==='fill'?'Smart fill':PAINT_TOOLS[brush.kind][0])),toolRow(),wide(numberLine(p)),...gap?[gapButton(gaps,off)]:[],...locks.length?[el('div',{className:'checks'},...locks)]:[],...only.length?[el('div',{className:'checks'},...only)]:[],...off?[el('p',{textContent:'Getting the model ready…'})]:[],...over,...warn,
  ...brush.help?[touch?el('p',{textContent:'Paint with one finger. Turn the view from the empty space; use two fingers to zoom.'}):el('dl',{},...keys_.flatMap(([a,b])=>[el('dt',{textContent:a}),el('dd',{textContent:b})]))]:[],panelFoot(clear));
}
function drawPaintPanel(box){
 const item=chosen()[0];if(item&&!stroke)openSession(item);const loaded=paintSpools(),waitingFor=!session||!!session.opening;box.classList.add('slpaint');if(brush.kind==='gap'&&item&&!waitingFor&&!stroke)showGaps();
 const gaps=brush.kind==='gap'?session?.gaps?.found?.length||0:0,key='paint'+JSON.stringify([loaded.map(s=>[s.id,s.label,s.color]),brush.slot,brush.kind,brush.erase,brush.remap,brush.help,gaps,item?[item.n,itemColors(item).map(c=>ui.colors[c])]:0,waitingFor,busyJob,!!item?.paint||!!session?.mesh?.painted?.paint,!!item&&recolored(item)]);if(box.dataset.key===key)return;box.dataset.key=key;
 if(!item){box.replaceChildren(el('p',{textContent:'Click the model you want to paint.'}));return}
 const spoolsRow=group('spools','Paint with');for(const s of loaded){const b=pressed(named(el('button',{type:'button'},badge(s.label,s.color)),'Paint with '+s.label+' · '+spoolNote(s)),!brush.erase&&brush.slot===s.id);b.onclick=()=>pickSpool(s);spoolsRow.append(b)}
 const rub=pressed(named(el('button',{type:'button',className:'rub'},icon('eraser')),'Erase: back to the object’s own color (E, or hold Shift)'),brush.erase);rub.onclick=()=>{brush.erase=!brush.erase;render()};spoolsRow.append(rub);
 const fold=el('button',{type:'button',className:'fold'},icon('right'),'Remap filaments');fold.setAttribute('aria-expanded',String(!!brush.remap));fold.onclick=()=>{brush.remap=!brush.remap;render()};
 const remap=el('div',{className:'remap',hidden:!brush.remap},...itemColors(item).map(id=>{const slot=slotOf(ui.colors[id]),name='remap:'+id,b=named(el('button',{type:'button',className:'slswatch',disabled:busyJob},badge(slot?.label||'?',slot?.color||colorOf(id)),icon('down')),'Change '+(slot?.label||'this color')+' on this model');b.dataset.spools=name;b.setAttribute('aria-haspopup','menu');b.onclick=()=>openSpools(b,name,'Change '+(slot?.label||'this color')+' to',loaded.map(s=>({spool:s,on:s===slot,note:spoolNote(s),pick:()=>recolor([item],s,id)})),'No spools are loaded.');return b}));
 const p=toolSetting(),setting=p?[numberLine(p)]:[];if(brush.kind==='gap')setting.push(gapButton(gaps,waitingFor));
 const clear=el('button',{type:'button',textContent:'Erase all',title:'Remove all painted colors, also those from the file',disabled:waitingFor||!(item.paint?anyPaint():session?.mesh?.painted?.paint)});clear.onclick=clearPainting;
 const original=el('button',{type:'button',textContent:'Original',title:'Bring back the colors this model has in its file',disabled:waitingFor||!recolored(item)});original.onclick=()=>originalColors([item]);
 const touch=matchMedia('(pointer:coarse)').matches,keys_=[['Paint','Left drag'],['Erase','Shift + drag'],['Turn the view','Right drag'],['Size, height or edge','Ctrl + wheel'],['Colors','1–'+loaded.length],['Tools','C S T H F G']];
 box.replaceChildren(title('Filaments'),spoolsRow,fold,remap,title('Tool type: '+PAINT_TOOLS[brush.kind][0]),toolRow(),...setting,el('p',{textContent:waitingFor?'Getting the model ready…':PAINT_TOOLS[brush.kind][2]+'.'}),
  ...brush.help?[touch?el('p',{textContent:'Paint with one finger. Turn the view from the empty space; use two fingers to zoom.'}):el('dl',{},...keys_.flatMap(([a,b])=>[el('dt',{textContent:a}),el('dd',{textContent:b})]))]:[],panelFoot(clear,original));
}

// ---- actions ----
function newProject(){++epoch;quitEdit();shelve();if(tool)setTool('');partAt=null;const {printer:p,profile,plate,filaments,filamentFor,filamentSettings}=ui;ui={...freshUi(),printer:p,profile,plate,filaments,filamentFor,filamentSettings};if(options)useProfile(defaultId());project=null;projectState=null;model=null;sliced='';meshSeq=previewSeq=0;preview=null;selected=new Set();forget();dropMeshes(true);view.clear();setMode('model');save()}
/** Show a project that just got its first or next model. The old plate stays until the new one exists. */
function adopt(id){if(id!==project){if(project)newProject();project=ui.project=id}}
// ---- modelling tools ----
// The server makes every change (cut, boolean, text…) as new objects beside the old ones. The page swaps the items, so undo only has to swap them back.
const PART_TYPES={normal_part:['Part','#9aa4b2'],negative_part:['Negative part','#8b8b95'],modifier_part:['Modifier','#e0a100'],support_blocker:['Support blocker','#e5484d'],support_enforcer:['Support enforcer','#3e8bff']};
const MODEL_TOOLS={shape:'Add shape',cut:'Cut',boolean:'Mesh boolean',text:'Text',svg:'SVG',measure:'Measure',simplify:'Simplify',range:'Height range modifier'};
let formFor='',partAt=null,editing=false,editRun=0; // partAt: the part being worked on, {n, index}. editRun: an edit belongs to the project it started in
let addRun=0,sending=''; // addRun: the same for files on their way to a project. sending: the upload the server is waiting for
const dropUpload=(id=sending)=>{if(id)api('/api/upload/cancel',{upload:id}).catch(()=>{});if(id===sending)sending=''};
const quitEdit=()=>{if(editing&&project)api('/api/slicer',{action:'edit-cancel',project}).catch(()=>{});++editRun;editing=busyJob=false};
/** Leave a project without leaving its work on the screen, or letting a late answer bring it back. */
const standDown=()=>{if(!built)return;quitEdit();++addRun;uploading=false;dropUpload();$id('slProgress').hidden=$id('slCancel').hidden=true;showError('')};
/** The selected part with its item, or null. */
function thePart(){const i=chosen()[0];if(!partAt||chosen().length!==1||i.n!==partAt.n)return null;const o=objectOf(i),p=o.parts[partAt.index];return p?{item:i,o,index:partAt.index,p}:null}
/** Settings parts came with, when this file was saved here for this kind of printer. */
function partsOf(o){if(!o||model.saved?.[o.source]?.profile!==printer()?.profile)return{};const ps={};o.parts.forEach((p,i)=>{const own=Object.entries(p.own||{}).filter(([k])=>partCan(p,k));if(own.length)ps[i]=Object.fromEntries(own)});return Object.keys(ps).length?{ps}:{}}
const partSettings=(item,index)=>item.ps?.[index]??objectOf(item).parts[index].settings??{};
/** Models of the files that are on no plate. Edited copies, and what they were made from, do not count. */
const spareObjects=()=>{const placed=new Set([...ui.items.map(i=>i.key),...ui.spent||[]]);return model.objects.filter(o=>{const k=keyOf(o);return!placed.has(k)&&!k.includes('.made:')&&!projectState?.sources[o.source]?.gone})};
const plural=(n,one,many=one+'s')=>n+' '+(n===1?one:many);
const near0=p=>{const c=bedCentre();return[p[0]-c[0],p[1]-c[1],p[2]].map(v=>+v.toFixed(5))};
/** This tab, so the server knows whose undo steps still need which files. */
let tabName='';const tabId=()=>{if(!tabName){try{tabName=sessionStorage.getItem('slicerTab')||''}catch{}if(!tabName){tabName=[...crypto.getRandomValues(new Uint8Array(8))].map(b=>b.toString(16).padStart(2,'0')).join('');try{sessionStorage.setItem('slicerTab',tabName)}catch{}}}return tabName};
const heldFiles=()=>[...new Set([...(JSON.stringify(ui.items)+past.join()+future.join()).matchAll(/"(\d+\.made):/g)].map(m=>m[1]))];
/** Run one change on the server. Returns its new objects, or null after telling the user what went wrong. */
async function edit(op,items,values={},message='Working on the model…'){
 if(!ready()||busyJob||editing||uploading)return null;const id=project,c=bedCentre(),run=++editRun,ours=()=>id===project&&run===editRun;if(painting())setTool('');editing=busyJob=true;const show=(p,m)=>{$id('slProgress').hidden=$id('slCancel').hidden=false;$id('slBarValue').value=p||0;$id('slMessage').textContent=m||message};show(5);render();
 try{
  await storePaint();let state=await api('/api/slicer',{action:'edit',project:id,printer:ui.printer,op,objects:items.map(i=>rowOf(i,c)),...values,keep_files:heldFiles(),tab:tabId()}),lost=0;
  for(let wait=100;['queued','running'].includes(state.edit?.state);wait=Math.min(700,wait*1.3)){show(state.edit.progress,state.edit.message);await new Promise(r=>setTimeout(r,wait));if(!ours())return null;try{state=await api('/api/slicer/project?id='+id);lost=0}catch(e){if(++lost>8)throw e}}
  if(!ours())return null;if(state.edit?.state!=='done')throw Error(state.edit?.state==='cancelled'?'Stopped. Nothing was changed.':state.edit?.error||'This change did not work.');
  const value=await api('/api/slicer/model?id='+id),data=await binary('/api/slicer/mesh?id='+id);if(!ours())return null;
  const same=model.objects.every((o,i)=>value.objects[i]?.parts[0].part===o.parts[0].part&&value.objects[i].name===o.name);projectState=state;model=value;meshSeq=value.seq;if(!same)dropMeshes();view.load(model,data);objectsByKey=new Map(model.objects.map(o=>[keyOf(o),o]));return state.edit.result;
 }catch(e){if(ours())toast(e.message);return null}
 finally{if(ours()){editing=busyJob=false;$id('slProgress').hidden=$id('slCancel').hidden=true;render()}}
}
/** Put the new objects on the plate in place of the old ones. */
function swapIn(old,result){
 const first=old[0],each=result.objects.length===old.length,c=bedCentre(),gone=new Set(old.map(i=>i.n)),added=result.objects.map((r,n)=>{const key=result.file+':'+r.index;if(!ui.known.includes(key))ui.known.push(key);for(const c of CHANNELS)if(r[c])stored.add(r[c].key);const o=objectsByKey.get(key),own=o?.parts.length===1?o.parts[0].settings||{}:{}; // a part on its own is a whole model: its settings show there
  return newItem(key,{p:first?.p??ui.at,x:c[0]+r.x,y:c[1]+r.y,...r.z<0?{z:r.z}:{},settings:{...(each?old[n]:first)?.settings,...own},...Object.keys(own).length?{ps:{0:{}}}:{},...Object.fromEntries(CHANNELS.filter(c=>r[c]).map(c=>[c,r[c]]))})});
 ui.spent=[...new Set([...(ui.spent||[]),...old.map(i=>i.key)])];ui.items=ui.items.filter(i=>!gone.has(i.n));ui.items.push(...added);return added;
}
/** One whole change: run it, swap, select the result, one undo step. */
async function change(op,items,values,after,message){
 const sheet=ui.at,result=await edit(op,items,values,message);if(!result)return null;if(ui.items.length-items.length+result.objects.length>MAX_ITEMS){toast('Up to '+MAX_ITEMS+' objects fit in one project.');return null}
 if(ui.at!==sheet)goSheet(sheet);const added=swapIn(items,result);selected=new Set(added.map(i=>i.n));partAt=null;after?.(added,result);commit();return added;
}
const oneModel=()=>{const items=chosen();if(items.length===1)return items[0];toast(items.length?'Select only one model for this.':'Select a model first.');return null};
/** Models that were put in the same place move apart; the first ones stay. */
function spread(items){const gap=Math.max(4,supportGap(items),oneByOne(2)),moved=items.filter((i,n)=>items.slice(0,n).some(j=>crosses(boxOf(i,gap),boxOf(j))));if(moved.length&&placeItems(moved,itemsOn().filter(i=>!moved.includes(i)),false))toast('Not everything fits on this plate. What is left over waits beside it.')}

async function splitModel(into){const item=oneModel();if(item)await change('split',[item],{into},(added,r)=>toast(into==='parts'?'Split into '+plural(objectOf(added[0]).parts.length,'part'):'Split into '+plural(added.length,'model')))}
async function joinParts(){const item=oneModel();if(item)await change('join',[item],{},()=>toast('The parts are one solid now'))}
async function assemble(){const items=ordered();if(items.length<2)return toast('Select two or more models first (Ctrl or Shift + click).');
 if(await change('assemble',items,{},added=>{partAt={n:added[0].n,index:0};if(!shareSettings(added[0],items))toast('Settings for whole models, such as supports, now follow “'+objectOf(items[0]).name+'”.')}))setScope('objects')}
/** One model made of several: what they all had stays on the model, the rest goes to the parts it came from. False when something had to go. */
function shareSettings(item,old){
 const sets=old.map(i=>i.settings||{}),all=Object.fromEntries(Object.entries(sets[0]).filter(([k,v])=>sets.every(s=>s[k]===v)||!page.options[k]?.part)),ps={};let at=0,kept=true;
 for(const i of old){const own=Object.fromEntries(Object.entries(i.settings||{}).filter(([k])=>!(k in all)&&page.options[k]?.part));if(Object.keys(i.settings||{}).some(k=>!page.options[k]?.part&&i.settings[k]!==all[k]))kept=false;
  objectOf(i).parts.forEach((p,n)=>{if(p.subtype==='normal_part')ps[at+n]={...own,...partSettings(i,n)};else if(i.ps?.[n])ps[at+n]=i.ps[n]});at+=objectOf(i).parts.length}
 item.settings=all;if(objectOf(item).parts.length===at)item.ps=ps;evenTrees(item);return kept;
}
async function mirrorModels(axis){
 const t=thePart(),items=chosen();if(!items.length)return toast('Select a model first.');if(!t){await change('mirror',items,{axis});return}
 toast('Mirror works on whole models. Split the model to objects to mirror one part.');
}
async function repairModels(){const items=chosen();if(!items.length)return toast('Select a model first.');const r=await edit('repair',items,{},'Checking the model…');if(!r)return;const{removed,turned,holes}=r.notes;if(!removed&&!turned&&!holes)return toast(items.length===1?'This model has no errors.':'These models have no errors.');selected=new Set(swapIn(items,r).map(i=>i.n));partAt=null;commit();toast('Repaired: '+[holes&&plural(holes,'triangle')+' added to close holes',turned&&plural(turned,'triangle')+' turned the right way',removed&&plural(removed,'bad or double triangle')+' removed'].filter(Boolean).join(', '))}
function convertUnits(factor){for(const i of chosen())i.scale=i.scale.map(v=>clamp(v*factor,.001,1000));commit()}
function scaleToFit(){const item=oneModel();if(!item)return;const f=footprint(item),b=options.bed,k=Math.min((b.width-10)/f.w,(b.depth-10)/f.d,(b.height-2)/f.h);item.scale=item.scale.map(v=>clamp(v*k,.001,1000));[item.x,item.y]=bedCentre();if(problems().get(item.n)==='out')item.scale=item.scale.map(v=>v*.9);commit()}
function fillPlate(){
 const item=oneModel();if(!item)return;const f=footprint(item),room=supportGap([item]),gap=Math.max(room?room/2+2:4,oneByOne(2)+1),taken=[...blockedBox(),...itemsOn().map(i=>boxOf(i,gap))];if(ui.tower&&towerNeeded())taken.push(towerBox(gap));const added=[];
 while(ui.items.length+added.length<MAX_ITEMS){const spot=freeSpot(f.w,f.d,taken,3,[item.x,item.y]);if(!spot)break;added.push(copyOf(item,{x:spot[0],y:spot[1]}));taken.push([spot[0]-f.w/2-gap,spot[1]-f.d/2-gap,spot[0]+f.w/2+gap,spot[1]+f.d/2+gap])}
 if(!added.length)return toast('There is no room for another copy.');ui.items.push(...added);selected=new Set([item.n,...added.map(i=>i.n)]);commit();toast(plural(added.length,'copy','copies')+' added');
}
/** An enforcer does nothing while supports are off, so turn them on for this model, only where it asks for them. */
function enforce(item,only=true){
 const g=k=>item.settings?.[k]??processValue(k);if(g('enable_support')==='1')return;put(item.settings??={},'enable_support','1',processValue('enable_support'));put(item.settings,'support_type',only?g('support_type').replace('(auto)','(manual)'):g('support_type').replace('(manual)','(auto)'),processValue('support_type'));
 evenTrees(item);toast(only?'Supports are on for this model now, only where the enforcers are.':'Supports are on for this model now, except where they are blocked.')}
/** The selected models as one STL file, as they stand on the plate. */
async function exportStl(){
 const items=chosen();if(!items.length)return toast('Select a model first.');try{const rows=[];for(const i of items){let place,o=objectOf(i),m=matrixOf(i),at=view.placeOf(i.n)||[0,0,0];
  if(o.parts.length>1){const r=await edit('join',[i],{},'Preparing the file…');if(!r)return;o=objectsByKey.get(r.file+':'+r.objects[0].index);m=identity();const c=bedCentre();at=null;place=[c[0]+r.objects[0].x,c[1]+r.objects[0].y]}
  const mesh=(await meshOf(o)).filter(Boolean);if(!at){const low=[1/0,1/0,1/0],high=[-1/0,-1/0,-1/0];for(const{v}of mesh)for(let k=0;k<v.length;k++){low[k%3]=Math.min(low[k%3],v[k]);high[k%3]=Math.max(high[k%3],v[k])}at=[place[0]-(low[0]+high[0])/2,place[1]-(low[1]+high[1])/2,-low[2]]}for(const{v,f,mirrored}of mesh)for(let k=0;k<f.length;k+=3)rows.push((mirrored?[2,1,0]:[0,1,2]).map(j=>{const a=f[k+j]*3;return[0,1,2].map(c=>v[a]*m[0][c]+v[a+1]*m[1][c]+v[a+2]*m[2][c]+at[c])}))}
  saveBlob(stlFile(rows,(items.length===1?objectOf(items[0]).name:projectState.name).replace(/\.(stl|3mf|obj|step|stp)$/i,'')+'.stl'))}catch(e){toast(e.message)}
}
function stlFile(rows,name){const b=new ArrayBuffer(84+rows.length*50),d=new DataView(b);d.setUint32(80,rows.length,true);rows.forEach((t,i)=>{const at=84+i*50,n=unit(cross(sub(t[1],t[0]),sub(t[2],t[0])));[n,...t].forEach((p,j)=>p.forEach((c,k)=>d.setFloat32(at+j*12+k*4,c,true)))});return new File([b],name.replace(/[\/\\"]/g,'_'),{type:'model/stl'})}
function saveBlob(file){const url=URL.createObjectURL(file),a=el('a',{href:url,download:file.name});document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),5000)}

// ---- parts of a model ----
/** Painted supports and seams are listed under their model, as in OrcaSlicer. Clicking one opens its tool. */
const markRows=item=>Object.entries(MARKS).filter(([c])=>item[c]?item[c].used.length:objectOf(item).parts.some(p=>p.marks?.includes(c))).map(([c,m])=>{const row=el('div',{className:'slitem slmarkrow',title:'Edit '+m.title.toLowerCase()},icon(m.icon),el('span',{className:'name',textContent:m.title}));row.onclick=()=>{selected=new Set([item.n]);partAt=null;setTool(c)};return row});
async function changePart(t,values,keep=true){await change('parts',[t.item],{parts:[{part:t.index,...values}]},added=>{if(keep)partAt={n:added[0].n,index:t.index};if(values.subtype==='support_enforcer')enforce(added[0])})}
async function removePart(t){if(t.p.subtype==='normal_part'&&solids(t.o).length<2)return toast('This is the only solid part. Delete the whole model instead.');await changePart(t,{remove:true},false)}
function partRows(item){
 const o=objectOf(item);if(o.parts.length<2)return[];const t=thePart(),rows=o.parts.map((p,index)=>{
  const on=t?.item===item&&t.index===index,mark=el('i',{className:'sltype'}),row=el('div',{className:'slitem slpart'},mark,el('span',{className:'name',textContent:p.name,title:PART_TYPES[p.subtype]?.[0]+': '+p.name})),n=Object.keys(partSettings(item,index)).length;mark.style.background=PART_TYPES[p.subtype]?.[1];if(p.subtype==='normal_part')mark.style.background=colorOf(shownAs(item,p.color));
  if(n)row.append(el('small',{textContent:n+' changed'}));row.setAttribute('aria-selected',String(on));row.onclick=()=>{selected=new Set([item.n]);partAt=on?null:{n:item.n,index};render()};const x=el('button',{type:'button',className:'slib',title:'Delete this part',disabled:busyJob},icon('trash'));x.setAttribute('aria-label','Delete part '+p.name);x.onclick=e=>{e.stopPropagation();removePart({item,o,index,p})};row.append(x);return row});
 if(t?.item===item){const kind=el('select',{disabled:busyJob},...Object.entries(PART_TYPES).map(([id,[label]])=>el('option',{value:id,textContent:label,selected:id===t.p.subtype})));kind.setAttribute('aria-label','Type of this part');kind.onchange=()=>changePart(t,{subtype:kind.value});
  const name=el('button',{type:'button',className:'slib',title:'Rename this part',disabled:busyJob},icon('pencil'));name.setAttribute('aria-label',name.title);name.onclick=()=>{const v=prompt('Name of this part',t.p.name)?.trim();if(v&&v!==t.p.name)changePart(t,{name:v})};
  const box=el('div',{className:'slpartbox'},kind);if(['normal_part','modifier_part'].includes(t.p.subtype)){const c=t.p.color?shownAs(item,t.p.color):0,slot=slotOf(ui.colors[c]),b=el('button',{type:'button',className:'slswatch',title:'Color of this part',disabled:busyJob},slot?badge(slot.label,slot.color):el('small',{textContent:'No color'}));b.dataset.spools='part';b.setAttribute('aria-haspopup','menu');
   b.onclick=()=>openSpools(b,'part','Color of this part',[...t.p.subtype==='modifier_part'?[{on:!c,nodes:[el('span',{textContent:'Keep the color of the model'})],pick:()=>changePart(t,{color:0})}]:[],...options.slots.filter(s=>s.loaded).map(s=>({spool:s,on:s===slot,note:spoolNote(s),pick:()=>{const id=spoolColor(s,item);if(id!=null)changePart(t,{color:id})}}))],'No spools are loaded.');box.append(b)}box.append(name);rows.splice(t.index+1,0,box)}
 return rows;
}
/** Move, rotate and scale for one part. */
function partGizmo(box,{number,axisName,button,note}){
 const t=thePart(),at=view.partBox(t.item.n,t.index);if(!at)return;const[low,high]=at,mid=[(low[0]+high[0])/2,(low[1]+high[1])/2,low[2]],title=el('p',{textContent:(PART_TYPES[t.p.subtype]?.[0]||'Part')+': '+t.p.name}),line=(...n)=>el('div',{className:'line'},...n);
 const field=(a,value,unitText,f)=>{const[i,u]=number(a,'part',unitText,f),go=i.onchange;delete i.dataset.value;i.value=value;i.disabled=busyJob;i.onchange=()=>{go();if(!busyJob)i.value=value};return[i,u]};
 if(tool==='move')box.replaceChildren(title,line(...['X','Y','Z'].flatMap((a,n)=>[axisName(a),...field(a,tidy(mid[n]),'mm',v=>{const move=[0,0,0];move[n]=v-mid[n];if(Math.abs(move[n])>1e-4)changePart(t,{move})})])),note('Drag an arrow or the part itself, or type where it should be. Z is its lowest point.'));
 else if(tool==='rotate')box.replaceChildren(title,...['X','Y','Z'].map((a,n)=>{const axis=[0,0,0];axis[n]=1;const spin=d=>{if(d)changePart(t,{matrix:turning(axis,d*Math.PI/180)})},[i,u]=field(a,'','°',spin);i.placeholder='0';return line(axisName(a),button('−90',()=>spin(-90)),i,u,button('+90',()=>spin(90)))}));
 else if(tool==='scale')box.replaceChildren(title,...['X','Y','Z'].map((a,n)=>{const size=high[n]-low[n],to=k=>{if(!(k>0)||Math.abs(k-1)<1e-6)return;const m=identity();for(let i=0;i<3;i++)if(uniform||i===n)m[i][i]=clamp(k,.001,1000);changePart(t,{matrix:m})};return line(axisName(a),...field(a,tidy(size),'mm',v=>to(v/size)),...field(a,'100','%',v=>to(v/100)))}),line((()=>{const lock=el('input',{type:'checkbox',checked:uniform});lock.onchange=()=>{uniform=lock.checked};return el('label',{className:'slswitch'},lock,'Uniform scale')})()));
}

// ---- panels of the modelling tools ----
const makePanel={sync:[]};
const mk={
 row:(label,...nodes)=>el('div',{className:'line'},el('span',{textContent:label}),...nodes),
 button:(text,fn,o={})=>{const b=el('button',{type:'button',textContent:text,...o});b.onclick=fn;return b},
 number(label,store,key,{min=-1e4,max=1e4,step=.1,unit:u='mm',slider=false,then=()=>{},whole=false}={}){
  const box=el('input',{type:'text',inputMode:'decimal',autocomplete:'off'}),range=slider?el('input',{type:'range',min,max,step}):null,show=()=>{if(document.activeElement!==box)box.value=tidy(store[key]);if(range&&document.activeElement!==range)range.value=store[key]},set=v=>{if(Number.isFinite(v)){store[key]=whole?Math.round(clamp(v,min,max)):clamp(v,min,max);then()}};
  for(const i of[box,range])i?.setAttribute('aria-label',label);box.onchange=()=>{set(parseFloat(box.value.replace(',','.')));box.value=tidy(store[key]);if(range)range.value=store[key]};box.onkeydown=e=>{if(e.key==='Enter')box.blur()};if(range)range.oninput=()=>{set(+range.value);box.value=tidy(store[key])};makePanel.sync.push(show);show();return mk.row(label,...range?[range]:[],box,el('em',{textContent:u}))},
 choice(label,rows,value,pick){const g=el('div',{className:'slseg'});g.setAttribute('role','group');g.setAttribute('aria-label',label);for(const[v,t,tip]of rows){const b=el('button',{type:'button',textContent:t,title:tip||''});b.setAttribute('aria-pressed',String(v===value));b.onclick=()=>pick(v);g.append(b)}return g},
 trio(label,store,keys,unitText,then){const nodes=keys.map((k,n)=>{const i=el('input',{type:'text',inputMode:'decimal',autocomplete:'off'}),show=()=>{if(document.activeElement!==i)i.value=tidy(store[k])};i.setAttribute('aria-label',label+' '+'XYZ'[n]);i.onchange=()=>{const v=parseFloat(i.value.replace(',','.'));if(Number.isFinite(v)){store[k]=clamp(v,-360,360);then()}i.value=tidy(store[k])};i.onkeydown=e=>{if(e.key==='Enter')i.blur()};makePanel.sync.push(show);show();return i});return el('div',{className:'trio'},el('span',{textContent:label}),...nodes,el('em',{textContent:unitText}))},
 select(label,rows,value,pick){const s=el('select',{},...rows.map(([v,t])=>el('option',{value:v,textContent:t,selected:v===value})));s.setAttribute('aria-label',label);s.onchange=()=>pick(s.value);return mk.row(label,s)},
 check(text,value,pick){const i=el('input',{type:'checkbox',checked:value});i.onchange=()=>pick(i.checked);return el('label',{className:'slswitch'},i,text)},
 note:text=>el('p',{textContent:text}),
};
function syncPanel(){for(const f of makePanel.sync)f()}
function drawModelPanel(box){
 const item=chosen()[0],state={shape:make,cut:cut&&{...cut,pos:0,sizes:0,pins:cut.pins.length},boolean:bool,text:stamp,svg:{...stamp,svg:stamp.svg?.length},measure:{a:gauge.a,b:gauge.b},simplify:0,range:0}[tool],key=JSON.stringify([tool,state,chosen().map(i=>i.n),[...selected],busyJob,options.slots.map(s=>[s.id,s.color]),fonts?.length,lastSnapshot===stamp.after]);
 if(box.dataset.key===key){syncPanel();return}box.dataset.key=key;makePanel.sync=[];const head=el('h3',{textContent:MODEL_TOOLS[tool]}),close=el('button',{type:'button',className:'slib',title:'Close (Esc)'},icon('remove_x'));close.setAttribute('aria-label','Close');close.onclick=()=>setTool('');
 box.replaceChildren(el('div',{className:'slhead'},head,close),...{shape:shapePanel,cut:cutPanel,boolean:booleanPanel,text:stampPanel,svg:stampPanel,measure:measurePanel,simplify:simplifyPanel,range:rangePanel}[tool](item));
}
/** Get a tool ready, or say why it cannot start. */
function startModelTool(name){
 if(name==='cut'){startCut();if(cut)view.focus(cutMiddle())}if(name==='text'||name==='svg'){stamp.spot=stamp.after=null;stamp.kind=name;loadFonts()}if(name==='measure'){gauge.a=gauge.b=gauge.over=null}
 if(['simplify','range'].includes(name)&&chosen().length!==1&&itemsOn().length===1)selected=new Set([itemsOn()[0].n]);view.overlay=overlays[name]||null;view.clicks=!!overlays[name];
}
function stopModelTool(){view.overlay=null;view.clicks=false;view.clip=null;cut=null}

// Shapes
const SHAPES={cube:['Cube',[['x','Width'],['y','Depth'],['z','Height']]],cylinder:['Cylinder',[['d','Diameter'],['z','Height']]],sphere:['Sphere',[['d','Diameter']]],cone:['Cone',[['d','Bottom'],['top','Top'],['z','Height']]],disc:['Disc',[['d','Diameter'],['thin','Thickness']]],torus:['Torus',[['d','Diameter'],['tube','Thickness']]],prism:['Prism',[['sides','Sides'],['d','Diameter'],['z','Height']]]};
const make={kind:'cube',role:'new'},sizes={x:20,y:20,z:20,d:20,top:0,tube:5,sides:6,thin:1};
const shapeSpec=()=>({kind:make.kind,...Object.fromEntries(SHAPES[make.kind][1].map(([k])=>[k==='thin'?'z':k,sizes[k]]))});
function shapePanel(item){
 const grid=el('div',{className:'slkinds'}),roles=[['new','New model'],...Object.entries(PART_TYPES).map(([id,[label]])=>[id,label])],one=chosen().length===1;for(const[id,[label]]of Object.entries(SHAPES)){const b=el('button',{type:'button',title:label},icon('shape_'+id),el('small',{textContent:label}));b.setAttribute('aria-pressed',String(make.kind===id));b.onclick=()=>{make.kind=id;render()};grid.append(b)}
 return[grid,...SHAPES[make.kind][1].map(([k,label])=>mk.number(label,sizes,k,{min:k==='top'?0:k==='sides'?3:.1,max:k==='sides'?64:1000,unit:k==='sides'?'':'mm',whole:k==='sides'})),mk.select('Add as',roles,make.role,v=>{make.role=v;render()}),
  ...make.role!=='new'&&!one?[mk.note('Select the one model this belongs to.')]:make.role!=='new'?[mk.note({normal_part:'Becomes part of the selected model.',negative_part:'Cuts its shape out of the selected model.',modifier_part:'Gives this area of the selected model its own print settings or color.',support_blocker:'No supports are made here.',support_enforcer:'Supports are made here. If supports are off, they are turned on for this model, only where the enforcers are.'}[make.role])]:[],
  mk.button('Add '+SHAPES[make.kind][0].toLowerCase(),addShape,{className:'primary',disabled:busyJob||uploading||make.role!=='new'&&!one})];
}
async function addShape(){
 const spec=shapeSpec(),name=SHAPES[make.kind][0];if(make.kind==='torus'&&sizes.d<=sizes.tube*2.02)return toast('The ring must be wider than twice its thickness.');
 if(make.role==='new'){
  if(!model){if(!busyJob)addFiles([stlFile(lathe(spec),name+'.stl')]);return}
  const r=await edit('add',[],{shape:spec,name,at:[0,0,0],color:plainColor()});if(!r)return;const others=itemsOn(),added=swapIn([],r);placeItems(added,others,false);selected=new Set(added.map(i=>i.n));commit();return}
 const item=oneModel();if(!item)return;const f=footprint(item),tall={sphere:sizes.d,torus:sizes.tube,disc:sizes.thin}[make.kind]??sizes.z,role=make.role;
 if(await change('add',[item],{shape:spec,name,subtype:role,at:near0([item.x,item.y,Math.max(0,(f.h-tall)/2+(item.z||0))]),axes:identity()},added=>{partAt={n:added[0].n,index:objectOf(added[0]).parts.length-1};if(role==='support_enforcer')enforce(added[0])})){setScope('objects');setTool('move')}
}
const plainColor=()=>usedColors()[0]?.id||model.colors[0]?.id||1;
/** Triangles of a simple shape, for a project that has no model yet. */
function lathe({kind,x,y,z,d,top=0,tube,sides}){
 const r=d/2,arc=(n,f)=>Array.from({length:n+1},(_,i)=>f(i/n*Math.PI)),profile={cube:[[0,0],[.5,0],[.5,z],[0,z]],cylinder:[[0,0],[r,0],[r,z],[0,z]],disc:[[0,0],[r,0],[r,z],[0,z]],prism:[[0,0],[r,0],[r,z],[0,z]],cone:[[0,0],[r,0],[top/2,z],...top?[[0,z]]:[]],sphere:arc(32,a=>[r*Math.sin(a),r-r*Math.cos(a)]),torus:tube?arc(32,a=>[r-tube/2+tube/2*Math.sin(a*2),tube/2-tube/2*Math.cos(a*2)]):[]}[kind];
 const n=kind==='cube'?4:kind==='prism'?sides:96,rows=[],at=([q,h],i)=>{const a=(i%n+(kind==='cube'?.5:0))/n*2*Math.PI,c=Math.cos(a)*q,s=Math.sin(a)*q;return kind==='cube'?[c*Math.SQRT2*x,s*Math.SQRT2*y,h]:[c,s,h]};
 for(let k=0;k+1<profile.length;k++)for(let i=0;i<n;i++){const a=at(profile[k],i),b=at(profile[k],i+1),c=at(profile[k+1],i+1),e=at(profile[k+1],i);if(profile[k][0]>1e-9)rows.push([a,b,c]);if(profile[k+1][0]>1e-9)rows.push([a,c,e])}
 return rows;
}

// Cut
let cut=null;
/** Point the plane another way, through the same spot; mid is that spot, measured from the middle of the model. */
function aimAxes(axes,mid){const n=axes[2];cut.axes=axes;cut.pos=dotp(mid,n);cut.side=add3(mid,n,-cut.pos);aimCut()}
const cutSpot=()=>add3(cut.side,cut.axes[2],cut.pos);
/** The three angles shown in the panel for the way the plane is turned now. */
function tiltFromAxes(g){const[u,v,n]=cut.axes,[U,V,N]=cut.base,deg=a=>+(a*180/Math.PI).toFixed(2);g.mid??=add3(g.axes[2].map(k=>k*g.pos0),g.side0);Object.assign(cut.tilt,{u:deg(Math.atan2(-dotp(n,V),dotp(n,N))),v:deg(Math.asin(clamp(dotp(n,U),-1,1))),n:deg(Math.atan2(-dotp(v,U),dotp(u,U)))},Math.abs(dotp(n,U))>.99999?{u:deg(Math.atan2(dotp(v,N),dotp(v,V))),n:0}:{});aimAxes(cut.axes,g.mid)}
const cutKeep={mode:'plane',pin:{type:'plug',style:'prism',shape:'circle'}},pinSize={size:5,depth:5,gap:.2,deep_gap:.3,angle:0},groove={depth:5,width:12,flap:60,angle:0,gap:.1,deep_gap:.1},UP={X:[[0,1,0],[0,0,1],[1,0,0]],Y:[[0,0,1],[1,0,0],[0,1,0]],Z:[[1,0,0],[0,1,0],[0,0,1]]};
function startCut(){const i=chosen()[0]||itemsOn()[0];if(!i){cut=null;return}selected=new Set([i.n]);partAt=null;cut={n:i.n,mode:cutKeep.mode,pin:cutKeep.pin,base:UP.Z,axes:UP.Z,pos:0,side:[0,0,0],keep:{upper:true,lower:true},place:{upper:'keep',lower:'keep'},whole:false,pins:[],adding:false,tilt:{u:0,v:0,n:0}};aimCut()}
const cutItem=()=>ui.items.find(i=>i.n===cut?.n&&i.p===ui.at);
const cutMiddle=()=>{const i=cutItem(),f=footprint(i);return[i.x,i.y,f.h/2+(i.z||0)]};
const cutPoint=(a=0,b=0,h=0)=>{const c=cutMiddle(),[u,v,n]=cut.axes;return c.map((k,i)=>k+cut.side[i]+u[i]*a+v[i]*b+n[i]*(cut.pos+h))};
/** How far the plane can move, and keep it inside. */
function aimCut(){const i=cutItem();if(!i)return;const m=matrixOf(i),at=view.placeOf(i.n)||[0,0,0],c=cutMiddle(),n=cut.axes[2],q=m.map(r=>dotp(r,n)),base=dotp(sub(at,c),n);let low=Infinity,high=-Infinity;for(const{v}of view.parts(objectOf(i).id))for(let k=0;k<v.length;k+=3){const h=v[k]*q[0]+v[k+1]*q[1]+v[k+2]*q[2];if(h<low)low=h;if(h>high)high=h}const rim=Math.min(.05,(high-low)*.01);cut.low=low+base+rim;cut.high=high+base-rim;cut.pos=clamp(cut.pos,cut.low,cut.high);cutSection.key='';view.draw()}
const cutSection={key:'',parts:[]};
/** The outline where the plane meets the model, per part: [[x0,y0,z0,x1,y1,z1], …] in plate coordinates. */
function section(){
 const i=cutItem();if(!i)return[];const key=JSON.stringify([cut.axes,cut.pos,cut.side,i.x,i.y,i.key,matrixOf(i)]);if(cutSection.key===key)return cutSection.parts;const m=matrixOf(i),at=view.placeOf(i.n),n=cut.axes[2],q=m.map(r=>dotp(r,n)),d=dotp(sub(cutPoint(),at),n)+1e-5,out=(v,a)=>[0,1,2].map(c=>v[a]*m[0][c]+v[a+1]*m[1][c]+v[a+2]*m[2][c]+at[c]);
 cutSection.key=key;return cutSection.parts=view.parts(objectOf(i).id).map(({v,f})=>{const h=new Float32Array(v.length/3);for(let k=0;k<h.length;k++)h[k]=v[k*3]*q[0]+v[k*3+1]*q[1]+v[k*3+2]*q[2]-d;const rows=[];for(let k=0;k<f.length;k+=3){const s=[h[f[k]]>0,h[f[k+1]]>0,h[f[k+2]]>0];if(s[0]===s[1]&&s[1]===s[2])continue;const ends=[];for(let e=0;e<3;e++){if(s[e]===s[(e+1)%3])continue;const a=f[k+e],b=f[k+(e+1)%3],t=h[a]/(h[a]-h[b]),p=out(v,a*3),r=out(v,b*3);ends.push(p.map((x,c)=>x+(r[c]-x)*t))}rows.push([...ends[0],...ends[1]])}return rows});
}
function inSection(p){const[u,v]=cut.axes,x=dotp(p,u),y=dotp(p,v);return section().some(rows=>{let odd=false;for(const r of rows){const a=r.slice(0,3),b=r.slice(3),ay=dotp(a,v),by=dotp(b,v);if(ay>y===by>y)continue;const ax=dotp(a,u),bx=dotp(b,u);if(ax+(bx-ax)*(y-ay)/(by-ay)>x)odd=!odd}return odd})}
function cutPanel(){
 const i=cutItem();if(!i){if(itemsOn().length&&chosen().length===1){startCut();return cutPanel()}return[mk.note('Click the model you want to cut.')]}
 const turn=()=>{aimAxes(['u','v','n'].reduce((a,k,n)=>multiply(a,turning(unit(a[n]),cut.tilt[k]*Math.PI/180)),cut.base),cutSpot());render()},reset=()=>{cut.axes=cut.base;cut.tilt={u:0,v:0,n:0};cut.pos=0;cut.side=[0,0,0];cut.pins=[];aimCut();render()},height={get z(){return cutPoint()[2]},set z(v){const k=cut.axes[2][2];if(Math.abs(k)>.01)cut.pos=clamp(cut.pos+(v-cutPoint()[2])/k,cut.low,cut.high)}},still=!cut.pos&&!cut.pins.length&&!cut.tilt.u&&!cut.tilt.v&&!cut.tilt.n,flat=Object.keys(UP).find(a=>dotp(UP[a][2],cut.axes[2])>.99999),pick=v=>{cut.mode=cutKeep.mode=v;cut.adding=false;view.clip=null;render()};
 const nodes=[mk.choice('Kind of cut',[['plane','Planar'],['groove','Dovetail','The two parts slide together']],cut.mode,pick),el('div',{className:'line'},el('span',{textContent:'Direction'}),mk.choice('Cut across',['X','Y','Z'].map(a=>[a,a]),flat,a=>{cut.base=UP[a];reset()})),
  el('div',{className:'trio head'},el('span'),...['X','Y','Z'].map(a=>el('b',{className:'slaxis'+a,textContent:a}))),mk.trio('Rotation',cut.tilt,['u','v','n'],'°',turn),mk.number('Movement',cut,'pos',{min:+cut.low.toFixed(3),max:+cut.high.toFixed(3),step:.1,slider:true,then:()=>{view.draw();syncPanel()}}),...Math.abs(cut.axes[2][2])>.01?[mk.number('Height',height,'z',{then:()=>{view.draw();syncPanel()}})]:[]];
 if(cut.mode==='groove'){const o={then:()=>view.draw()};nodes.push(mk.number('Groove depth',groove,'depth',{min:.5,max:200,...o}),mk.number('Groove width',groove,'width',{min:1,max:500,...o}),mk.number('Flap angle',groove,'flap',{min:30,max:90,unit:'°',...o}),mk.number('Groove angle',groove,'angle',{min:0,max:30,unit:'°',...o}),mk.number('Tolerance',groove,'gap',{min:0,max:2,step:.05,then:()=>{groove.deep_gap=groove.gap}}))}
 else if(!cut.adding)nodes.push(mk.button(cut.pins.length?'Edit '+plural(cut.pins.length,'connector'):'Add connectors…',()=>{cut.adding=true;render()}));
 else{const p=cut.pin,set=(k,v)=>{cut.pin=cutKeep.pin={...p,[k]:v};render()},o={then:()=>view.draw()};
  nodes.push(mk.note('Click the cut surface to add a connector. Click a connector to remove it.'),mk.choice('Connector type',[['plug','Plug','A pin on the lower part'],['dowel','Dowel','A loose pin, printed separately'],['snap','Snap','A pin that clicks into place']],p.type,v=>set('type',v)),...p.type==='snap'?[]:[mk.select('Shape',[['circle','Circle'],['hexagon','Hexagon'],['square','Square'],['triangle','Triangle']],p.shape,v=>set('shape',v)),mk.select('Style',[['prism','Straight'],['frustum','Tapered']],p.style,v=>set('style',v))],
   mk.number('Size',pinSize,'size',{min:.5,max:200,...o}),mk.number('Depth',pinSize,'depth',{min:.5,max:200,...o}),mk.number('Tolerance',pinSize,'gap',{min:0,max:3,step:.05,then:()=>{pinSize.deep_gap=pinSize.gap+.1}}),el('div',{className:'line'},mk.button('Remove all',()=>{cut.pins=[];render()},{disabled:!cut.pins.length}),mk.button('Done',()=>{cut.adding=false;render()},{className:'primary'})));
  view.clip={n:i.n,at:[...cut.axes[2],dotp(cut.axes[2],cutPoint())+1e-3]};return nodes}
 view.clip=null;const after=(id,label,ink)=>{const dot=el('i'),ways=mk.choice('After the cut: '+label,[['keep','As it is','Keep orientation'],['cut','On cut','Place on cut'],['flip','Flip','Turn upside down']],cut.place[id],v=>{cut.place[id]=v;render()});dot.style.background=ink;for(const b of ways.children)b.disabled=!cut.keep[id];return el('div',{className:'after'},el('div',{className:'line'},mk.check(label,cut.keep[id],v=>{cut.keep[id]=v;render()}),...cut.mode==='plane'?[dot]:[]),ways)};
 nodes.push(...cut.whole?[]:[mk.note('After the cut'),after('upper','Object A (upper)','#00d9d9'),after('lower','Object B (lower)','#d900d9')],mk.check('Cut to parts (stays one model)',cut.whole,v=>{cut.whole=v;render()}),el('div',{className:'line'},mk.button('Perform cut',performCut,{className:'primary',disabled:busyJob||!cut.whole&&!cut.keep.upper&&!cut.keep.lower}),mk.button('Reset',reset,{disabled:still})));return nodes;
}
async function performCut(){
 const item=cutItem(),c=cut,values={axes:c.axes,at:near0(cutPoint()),keep:c.whole?{upper:true,lower:true}:c.keep,place:c.place,as_parts:c.whole,...c.mode==='groove'?{groove:{...groove}}:{connectors:c.pins.map(p=>({...c.pin,...pinSize,at:near0(cutPoint(...p))}))}};
 const added=await change('cut',[item],values,added=>spread([...added].reverse()),'Cutting the model…');if(added){setTool('');selected=new Set(added.map(i=>i.n));if(c.whole){partAt={n:added[0].n,index:0};setScope('objects')}else render()}
}
const flatten2=rows=>rows.flat();
const overlays={
 cut(){
  const i=cutItem();if(!i||!cut)return null;const f=footprint(i),[u,v,n]=cut.axes,half=Math.hypot(f.w,f.d,f.h)/2+6,q=(a,b,h=0)=>cutPoint(a,b,h),corner=[q(-half,-half),q(half,-half),q(half,half),q(-half,half)],lines=[],faces=[],dots=[],plane=document.documentElement.dataset.theme==='dark'?[.9,.9,.9]:[.45,.47,.5],ink=(c,a)=>[...c.map(x=>x*a),a];
  const ring=(a,b,h,r,sides,turn=0)=>Array.from({length:sides},(_,k)=>{const t=(k+.5*(sides<9))/sides*2*Math.PI+turn;return q(a+r*Math.cos(t),b+r*Math.sin(t),h)}),loop=p=>p.flatMap((a,k)=>[...a,...p[(k+1)%p.length]]);
  faces.push([[0,1,2,0,2,3].flatMap(k=>corner[k]),ink(plane,cut.adding?.1:.3)]);lines.push([loop(corner),ink(plane,.9)],[section().flatMap(flatten2),[1,.55,.1,1],.45]);
  if(cut.mode==='groove'){const top=groove.width/2,wide=groove.depth/Math.tan(groove.flap*Math.PI/180),t=Math.tan(groove.angle*Math.PI/180);for(const y of[-half,half]){const a=Math.max(.1,top+y*t);lines.push([[q(-half,y),q(-a,y),q(-a,y),q(-a-wide,y,-groove.depth),q(-a-wide,y,-groove.depth),q(a+wide,y,-groove.depth),q(a+wide,y,-groove.depth),q(a,y),q(a,y),q(half,y)].flat(),[1,1,1,.95],.4])}for(const s of[-1,1])for(const[d,h]of[[0,0],[wide,-groove.depth]])lines.push([[q(s*(Math.max(.1,top-half*t)+d),-half,h),q(s*(Math.max(.1,top+half*t)+d),half,h)].flat(),[1,1,1,.95],.4])}
  else for(const[a,b]of cut.pins){const sides={circle:28,hexagon:6,square:4,triangle:3}[cut.pin.type==='snap'?'circle':cut.pin.shape],r=pinSize.size/2/(sides<9?Math.cos(Math.PI/sides):1),hs=cut.pin.type==='dowel'?[-pinSize.depth,pinSize.depth]:[0,pinSize.depth];const ends=hs.map(h=>ring(a,b,h,r*(cut.pin.style==='frustum'&&cut.pin.type!=='snap'&&h?.7:1),sides));faces.push([ends[0].flatMap((p,k)=>[...q(a,b,hs[0]),...p,...ends[0][(k+1)%sides]]),[.9,.45,.1,.9]]);for(const e of ends)lines.push([loop(e),[1,.75,.3,1],.8]);lines.push([ends[0].flatMap((p,k)=>k%Math.ceil(sides/6)?[]:[...p,...ends[1][k]]),[1,.75,.3,1],.8])}
  return{faces,lines,dots};
 },
 text(){const s=stamp.spot,i=s&&ui.items.find(i=>i.n===s.n);if(!i)return null;const[u,v,n]=spotAxes(),[w,h]=stampSize(),q=(a,b)=>s.point.map((c,k)=>c+u[k]*a+v[k]*b+n[k]*.05),box=[q(-w/2,-h/2),q(w/2,-h/2),q(w/2,h/2),q(-w/2,h/2)];return{faces:[[[0,1,2,0,2,3].flatMap(k=>box[k]),[0,.35,.32,.35]]],lines:[[box.flatMap((p,k)=>[...p,...box[(k+1)%4]]),[0,.8,.72,1],.5],[[...q(-w/2,-h/2),...q(w/2,-h/2)],[1,1,1,1],.6]],dots:[[s.point,[0,.8,.72,1],4]]}},
 measure(){
  const lines=[],faces=[],dots=[],draw=(f,c)=>{if(!f)return;if(f.kind==='point')dots.push([f.p,c,6]);else if(f.kind==='edge'){lines.push([[...f.a,...f.b],c,.9]);dots.push([f.a,c,3],[f.b,c,3])}else{faces.push([f.faces,[...c.slice(0,3).map(v=>v*.5),.5]]);dots.push([f.p,c,4])}};
  draw(gauge.over,[1,1,1,1]);draw(gauge.a,[0,.8,.72,1]);draw(gauge.b,[1,.6,.15,1]);const r=gauge.a&&gauge.b&&compare(gauge.a,gauge.b);if(r?.line)lines.push([r.line.flat(),[1,1,1,1],1]);return{lines,faces,dots};
 },
};
overlays.svg=overlays.text;

// Mesh boolean
const bool={mode:'union',keep:false,swap:0};
/** Selected models in the order they were clicked. */
const ordered=()=>[...selected].map(n=>itemsOn().find(i=>i.n===n)).filter(Boolean);
function booleanPanel(){
 const items=ordered(),name=i=>objectOf(i).name,nodes=[mk.choice('Operation',[['union','Union'],['difference','Difference'],['intersection','Intersection']],bool.mode,v=>{bool.mode=v;render()})];
 if(items.length<2)return[...nodes,mk.note('Click the first model, then the others. They must overlap. Click a model again to leave it out.')];
 nodes.push(el('div',{className:'slab'},el('b',{textContent:'A'}),el('span',{textContent:name(items[0])}),el('b',{textContent:'B'}),el('span',{textContent:items.slice(1).map(name).join(', ')})),...items.length===2?[mk.button('Swap A and B',()=>{selected=new Set([items[1].n,items[0].n]);render()})]:[],mk.note({union:'A and B become one solid.',difference:'B is cut out of A.',intersection:'Only what A and B share is left.'}[bool.mode]),mk.check('Keep the original models',bool.keep,v=>{bool.keep=v;render()}),
  mk.button('Apply '+bool.mode,async()=>{const old=ordered(),r=await edit('boolean',old,{mode:bool.mode});if(!r)return;if(bool.keep){const before=new Set(itemsOn().map(i=>i.n)),added=swapIn([],r);for(const i of added)i.settings={...old[0].settings};ui.spent=ui.spent.filter(k=>!old.some(i=>i.key===k));placeItems(added,itemsOn().filter(i=>before.has(i.n)),false);selected=new Set(added.map(i=>i.n))}else selected=new Set(swapIn(old,r).map(i=>i.n));partAt=null;setTool('');commit()},{className:'primary',disabled:busyJob}));
 return nodes;
}

// Text and SVG
let fonts=null;
const stamp={kind:'text',text:'Text',font:'Kanit:style=Regular',align:'center',mode:'raise',follow:false,slot:null,spot:null,svg:null,svgName:'',ratio:1,after:null},letters={size:10,depth:1,bold:0,slant:0,spacing:1,leading:1,turn:0,width:30};
async function loadFonts(){if(fonts)return;try{fonts=(await api('/api/slicer/fonts')).fonts;if(!fonts.some(f=>f.value===stamp.font)&&fonts[0])stamp.font=(fonts.find(f=>/^(Kanit|Sarabun|DejaVu Sans)$/.test(f.family)&&/Regular|Book/.test(f.style))||fonts[0]).value;if(active)render()}catch{}}
const stampSize=()=>{if(stamp.kind==='svg')return[letters.width,letters.width*stamp.ratio];const rows=stamp.text.split('\n'),c=document.createElement('canvas').getContext('2d');c.font='100px "'+stamp.font.split(':')[0]+'",sans-serif';return[Math.max(1,...rows.map(r=>c.measureText(r).width))*letters.size*.0138*letters.spacing,letters.size*1.35+(rows.length-1)*letters.size*1.6*letters.leading]};
function spotAxes(){const n=stamp.spot.normal,up=Math.abs(n[2])<.95?[0,0,1]:[0,1,0],u=unit(cross(up,n));return multiply([u,cross(n,u),n],turning(n,letters.turn*Math.PI/180))}
function stampPanel(){
 const svg=stamp.kind==='svg',draw=()=>view.draw(),nodes=[],again=stamp.after&&stamp.after===lastSnapshot,flat=stamp.mode==='new',spot=stamp.spot&&ui.items.some(i=>i.n===stamp.spot.n&&i.p===ui.at);
 if(svg){const pick=mk.button(stamp.svg?stamp.svgName:'Choose an SVG file…',()=>{const f=el('input',{type:'file',accept:'.svg,image/svg+xml'});f.onchange=async()=>{const file=f.files[0];if(!file)return;if(file.size>1e6)return toast('Use an SVG up to 1 MB.');const text=await file.text(),root=new DOMParser().parseFromString(text,'image/svg+xml').documentElement,b=root.getAttribute('viewBox')?.trim().split(/[\s,]+/).map(Number);if(root.nodeName!=='svg')return toast('This is not an SVG drawing.');stamp.svg=text;stamp.svgName=file.name;const w=b?.[2]||parseFloat(root.getAttribute('width')),h=b?.[3]||parseFloat(root.getAttribute('height'));stamp.ratio=w>0&&h>0?h/w:1;render()};f.click()});nodes.push(pick,mk.number('Width',letters,'width',{min:1,max:500,then:draw}))}
 else{const t=el('textarea',{rows:2,maxLength:300,value:stamp.text});t.setAttribute('aria-label','Text');t.oninput=()=>{stamp.text=t.value;view.draw()};const font=el('select',{});font.setAttribute('aria-label','Font');for(const[thai,label]of[[true,'Thai and Latin'],[false,'Latin']]){const list=(fonts||[]).filter(f=>!!f.thai===thai);if(list.length){const g=el('optgroup',{label});g.append(...list.map(f=>el('option',{value:f.value,textContent:f.family+(f.style&&f.style!=='Regular'?' '+f.style:''),selected:f.value===stamp.font})));font.append(g)}}if(!font.options.length)font.append(el('option',{value:stamp.font,textContent:fonts?stamp.font.split(':')[0]:'Loading…'}));font.onchange=()=>{stamp.font=font.value;view.draw()};
  nodes.push(t,mk.row('Font',font),mk.number('Size',letters,'size',{min:1,max:500,then:draw}))}
 nodes.push(mk.number('Depth',letters,'depth',{min:.1,max:200}),mk.select('Add as',[['raise','Raised on the model'],['cut','Cut into the model'],['modifier','Color or settings only'],['new','Separate model']],stamp.mode,v=>{stamp.mode=v;render()}));
 if(!flat)nodes.push(mk.number('Turn',letters,'turn',{min:-360,max:360,unit:'°',then:draw}),mk.check('Follow the surface',stamp.follow,v=>{stamp.follow=v;render()}));
 if(stamp.mode!=='cut'){const g=el('div',{className:'spools'});g.setAttribute('role','group');g.setAttribute('aria-label','Color');for(const s of[null,...paintSpools()]){const b=el('button',{type:'button',title:s?'Print in '+s.label+' · '+spoolNote(s):'Same color as the model'},s?badge(s.label,s.color):el('small',{textContent:stamp.mode==='modifier'?'None':'Same'}));b.setAttribute('aria-label',b.title);b.setAttribute('aria-pressed',String(stamp.slot===(s?.id??null)));b.onclick=()=>{stamp.slot=s?.id??null;render()};g.append(b)}nodes.push(mk.row('Color',g))}
 if(!svg){const more=el('details',{open:!!stamp.more},el('summary',{textContent:'More'}),mk.number('Boldness',letters,'bold',{min:-2,max:5,step:.05,then:draw}),mk.number('Slant',letters,'slant',{min:-45,max:45,unit:'°'}),mk.number('Letter spacing',letters,'spacing',{min:.5,max:3,unit:'×',then:draw}),mk.number('Line spacing',letters,'leading',{min:.5,max:3,unit:'×',then:draw}),mk.select('Align',[['left','Left'],['center','Centre'],['right','Right']],stamp.align,v=>{stamp.align=v}));more.ontoggle=()=>{stamp.more=more.open};nodes.push(more)}
 nodes.push(...flat||again?[]:[mk.note(spot?'Click somewhere else to move it.':'Click the surface of a model where it should go.')],mk.button(again?'Update':svg?'Add drawing':'Add text',addStamp,{className:'primary',disabled:busyJob||svg&&!stamp.svg||!flat&&!again&&!spot}));
 return nodes;
}
async function addStamp(){
 const svg=stamp.kind==='svg',again=stamp.after&&stamp.after===lastSnapshot;if(!svg&&!stamp.text.trim())return toast('Enter some text first.');if(again){stamp.spot=stamp.last;travel(past,future)}
 const flat=stamp.mode==='new',item=flat?null:ui.items.find(i=>i.n===stamp.spot?.n),d=letters.depth,slot=stamp.mode==='cut'?null:paintSpools().find(s=>s.id===stamp.slot),color=slot?spoolColor(slot,item||{}):0;if(color==null||!flat&&!item)return;
 const deep=!flat&&stamp.mode!=='raise',shape={...svg?{kind:'svg',svg:stamp.svg,width:letters.width}:{kind:'text',text:stamp.text,font:stamp.font,size:letters.size,align:stamp.align,bold:letters.bold,slant:letters.slant,spacing:letters.spacing,leading:letters.leading},depth:flat?d:+(d+(deep?.5:.3)).toFixed(3)},name=(svg?stamp.svgName.replace(/\.svg$/i,''):stamp.text.replace(/\s+/g,' ').trim()).slice(0,40),spot=stamp.spot;
 if(flat){const r=await edit('add',[],{shape,name,at:[0,0,0],color:color||plainColor()});if(!r)return;const others=itemsOn(),added=swapIn([],r);placeItems(added,others,false);selected=new Set(added.map(i=>i.n));commit()}
 else if(!await change('add',[item],{shape,name,subtype:{raise:'normal_part',cut:'negative_part',modifier:'modifier_part'}[stamp.mode],axes:spotAxes(),at:near0(spot.point),sink:deep?d:.3,follow:stamp.follow,color})){if(again)travel(future,past);return}
 stamp.last=spot;stamp.spot=null;stamp.after=lastSnapshot;render();
}

// Measure
const gauge={a:null,b:null,over:null,timer:0};
const worldNormal=(item,n)=>unit([0,1,2].map(c=>[0,1,2].reduce((s,r)=>s+n[r]/item.scale[r]*item.turn[r][c],0)));
/** What the pointer is on: a corner, a real edge or a flat face. */
/** The whole flat face under the pointer: {faces, normal} on the plate. */
function flatFace(hit,item){
 const m=matrixOf(item),at=view.placeOf(hit.n),{v,f}=view.parts(objectOf(item).id).find(p=>p.index===hit.part),n=unit(hit.normal),world=p=>[0,1,2].map(c=>p[0]*m[0][c]+p[1]*m[1][c]+p[2]*m[2][c]+at[c]),flat=[],level=dotp(n,hit.tri[0]);
 for(let k=0;k<f.length&&flat.length<180000;k+=3){const a=f[k]*3;if(Math.abs(n[0]*v[a]+n[1]*v[a+1]+n[2]*v[a+2]-level)>=1e-3)continue;const g=[0,1,2].map(j=>{const a=f[k+j]*3;return[v[a],v[a+1],v[a+2]]});if(g.every(p=>Math.abs(dotp(n,p)-level)<1e-3)&&dotp(unit(cross(sub(g[1],g[0]),sub(g[2],g[0]))),n)>.999)flat.push(...g.flatMap(world))}
 const normal=worldNormal(item,hit.normal);return{normal,faces:flat.map((x,k)=>x+normal[k%3]*.03)};
}
function featureAt(e){
 const hit=view.pick(e);if(!hit)return null;const item=itemsOn().find(i=>i.n===hit.n),m=matrixOf(item),at=view.placeOf(hit.n),world=p=>[0,1,2].map(c=>p[0]*m[0][c]+p[1]*m[1][c]+p[2]*m[2][c]+at[c]),t=hit.tri.map(world),s=t.map(p=>view.screen(...p)),dist=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]),mouse=[e.clientX,e.clientY],{v,f}=view.parts(objectOf(item).id).find(p=>p.index===hit.part),n=unit(hit.normal);
 if(e.shiftKey)return{kind:'point',p:hit.point,n:hit.n};
 const match=(k,p)=>Math.abs(v[k]-p[0])+Math.abs(v[k+1]-p[1])+Math.abs(v[k+2]-p[2])<1e-4,bent=(p,q)=>{for(let k=0;k<f.length;k+=3){let a=-1,b=-1;for(let j=0;j<3;j++){if(match(f[k+j]*3,p))a=j;else if(match(f[k+j]*3,q))b=j}if(a<0||b<0)continue;const g=i=>[v[f[k+i]*3],v[f[k+i]*3+1],v[f[k+i]*3+2]],o=unit(cross(sub(g(1),g(0)),sub(g(2),g(0))));if(dotp(o,n)<.97)return true}return false};
 const edges=[0,1,2].map(j=>{const a=s[j],b=s[(j+1)%3],l=(b[0]-a[0])**2+(b[1]-a[1])**2,k=clamp(((mouse[0]-a[0])*(b[0]-a[0])+(mouse[1]-a[1])*(b[1]-a[1]))/(l||1),0,1);return{j,d:dist(mouse,[a[0]+(b[0]-a[0])*k,a[1]+(b[1]-a[1])*k])}}).sort((a,b)=>a.d-b.d),corner=[0,1,2].map(j=>({j,d:dist(mouse,s[j])})).sort((a,b)=>a.d-b.d)[0];
 if(corner.d<11&&[1,2].some(k=>bent(hit.tri[corner.j],hit.tri[(corner.j+k)%3])))return{kind:'point',p:t[corner.j],n:hit.n};
 for(const g of edges)if(g.d<8&&bent(hit.tri[g.j],hit.tri[(g.j+1)%3]))return{kind:'edge',a:t[g.j],b:t[(g.j+1)%3],n:hit.n};
 return{kind:'face',p:hit.point,...flatFace(hit,item),n:hit.n};
}
/** Distance and angle between two features: {rows: [[label, value]], line: [from, to]}. */
function compare(a,b){
 const mm=v=>tidy(v)+' mm',deg=v=>tidy(v)+'°',rows=[],len=v=>Math.hypot(...v),foot=(p,f)=>{if(f.kind==='point')return f.p;if(f.kind==='edge'){const d=unit(sub(f.b,f.a)),k=dotp(sub(p,f.a),d);return f.a.map((v,i)=>v+d[i]*k)}const k=dotp(sub(p,f.p),f.normal);return p.map((v,i)=>v-f.normal[i]*k)},apart=(p,q,label='Distance')=>{rows.push([label,mm(len(sub(q,p)))]);return[p,q]};
 if(a.kind!=='point'&&b.kind==='point'||a.kind==='face'&&b.kind==='edge')[a,b]=[b,a];
 if(a.kind==='point'){const q=foot(a.p,b),line=apart(a.p,q,b.kind==='point'?'Distance':'Shortest distance');rows.push(...['X','Y','Z'].map((k,i)=>[k,mm(Math.abs(q[i]-a.p[i]))]));return{rows,line}}
 const dir=f=>f.kind==='edge'?unit(sub(f.b,f.a)):f.normal,d=Math.min(1,Math.abs(dotp(dir(a),dir(b)))),same=a.kind===b.kind,angle=same?Math.acos(d)*180/Math.PI:90-Math.acos(d)*180/Math.PI;
 if(a.kind==='face'&&b.kind==='face'){const inner=180-Math.acos(clamp(dotp(a.normal,b.normal),-1,1))*180/Math.PI;if(angle>.05){rows.push(['Angle',deg(inner)]);return{rows}}}else if(angle>.05){rows.push(['Angle',deg(angle)]);return{rows}}
 const from=a.kind==='edge'?middle(a.a,a.b):a.p;rows.push(['Parallel','yes']);return{rows,line:apart(from,foot(from,b))};
}
function measurePanel(){
 const say=f=>f.kind==='point'?'Point '+f.p.map(tidy).join(', '):f.kind==='edge'?'Edge, '+tidy(Math.hypot(...sub(f.b,f.a)))+' mm long':'Flat face',list=el('dl',{}),put=(k,v)=>list.append(el('dt',{textContent:k}),el('dd',{textContent:v}));if(gauge.a)put('First',say(gauge.a));if(gauge.b)put('Second',say(gauge.b));if(gauge.a&&gauge.b)for(const[k,v]of compare(gauge.a,gauge.b).rows)put(k,v);
 return[...gauge.a?[list]:[],...gauge.b?[]:[mk.note(gauge.a?'Now click the second corner, edge or face.':'Click a corner, an edge or a face. Hold Shift for any point.')],...gauge.a?[mk.button('Start again',()=>{gauge.a=gauge.b=null;render()})]:[]];
}

// Simplify and height range
const fine={keep:50},layers={from:0,to:5};
function simplifyPanel(){
 const items=chosen();if(items.length!==1)return[mk.note('Select one model to simplify.')];const n=objectOf(items[0]).triangles,out=el('p',{}),show=()=>{out.textContent=n.toLocaleString()+' → about '+Math.max(4,Math.round(n*fine.keep/100)).toLocaleString()+' triangles'};show();
 return[mk.number('Keep',fine,'keep',{min:1,max:95,step:1,unit:'%',slider:true,then:show}),out,mk.button('Simplify',async()=>{const item=chosen()[0],r=await change('simplify',[item],{ratio:fine.keep/100},added=>toast(n.toLocaleString()+' → '+objectOf(added[0]).triangles.toLocaleString()+' triangles'),'Simplifying…');if(r)render()},{className:'primary',disabled:busyJob})];
}
function rangePanel(){
 const items=chosen();if(items.length!==1)return[mk.note('Select one model first.')];const tall=footprint(items[0]).h+(items[0].z||0);
 return[mk.note('Gives the layers between two heights their own print settings or color.'),mk.number('From',layers,'from',{min:0,max:tall}),mk.number('To',layers,'to',{min:0,max:+(tall+1).toFixed(2)}),mk.button('Add height range',async()=>{const item=chosen()[0],f=footprint(item),a=Math.min(layers.from,layers.to),b=Math.max(layers.from,layers.to);if(b-a<.1)return toast('Make the range at least 0.1 mm high.');
  if(await change('add',[item],{shape:{kind:'cube',x:+(f.w+4).toFixed(2),y:+(f.d+4).toFixed(2),z:+(b-a).toFixed(3)},name:'Height '+tidy(a)+'–'+tidy(b)+' mm',subtype:'modifier_part',at:near0([item.x,item.y,a]),axes:identity()},added=>{partAt={n:added[0].n,index:objectOf(added[0]).parts.length-1}})){setTool('');setScope('objects');toast('Now change the settings for these layers in the panel on the left.')}},{className:'primary',disabled:busyJob})];
}

/** Clicks and drags on the plate while one of these tools is open. */
const modelPointer={
 toolMove(e){if(tool!=='measure'||gauge.timer)return;gauge.timer=requestAnimationFrame(()=>{gauge.timer=0;if(tool!=='measure')return;gauge.over=featureAt(e);view.draw()})},
 toolClick(e,hit){
  if(busyJob)return;if(tool==='measure'){const f=featureAt(e);if(!f)return;if(!gauge.a||gauge.b){gauge.a=f;gauge.b=null}else gauge.b=f;render();return}
  if(tool==='text'||tool==='svg'){if(!hit)return;const item=itemsOn().find(i=>i.n===hit.n);stamp.spot={n:hit.n,point:hit.point,normal:worldNormal(item,hit.normal)};stamp.after=null;if(stamp.mode==='new')stamp.mode='raise';selected=new Set([hit.n]);partAt=null;render();return}
  if(tool!=='cut')return;if(!cut?.adding){if(hit&&hit.n!==cut?.n){selected=new Set([hit.n]);startCut();render()}return}
  const close=cut.pins.findIndex(p=>{const s=view.screen(...cutPoint(...p));return Math.hypot(s[0]-e.clientX,s[1]-e.clientY)<14});if(close>=0){cut.pins=cut.pins.filter((_,k)=>k!==close);render();return}
  const p=view.onPlane(e,cutPoint(),cut.axes[2]);if(!p||!inSection(p))return toast('Click inside the cut surface.');const d=sub(p,cutPoint());cut.pins=[...cut.pins,[+dotp(d,cut.axes[0]).toFixed(2),+dotp(d,cut.axes[1]).toFixed(2)]];render()},
 pickPart(n,index){const item=itemsOn().find(i=>i.n===n);if(busyJob||!item||objectOf(item).parts.length<2)return;selected=new Set([n]);partAt={n,index};setScope('objects')},
};
/** Menu rows that work on the selected models: [text, action] or a node. */
function modelRows(){
 const items=chosen(),one=items.length===1,o=one?objectOf(items[0]):null,solidParts=o?solids(o).length:0,rows=[];if(!items.length)return[];
 if(one)rows.push(['Add part…',()=>{make.role='normal_part';setTool('shape')}],['Cut…',()=>setTool('cut')],['Split to objects',()=>splitModel('objects')],['Split to parts',()=>splitModel('parts')]);if(o?.parts.length>1&&(solidParts>1||o.parts.some(p=>p.subtype==='negative_part')))rows.push(['Merge parts into one solid',joinParts]);
 if(items.length>1)rows.push(['Assemble into one model',assemble],['Mesh boolean…',()=>setTool('boolean')]);
 const mirror=el('div',{className:'slmenucolors slmirror'},el('span',{textContent:'Mirror'}));for(const[a,k]of[['X',0],['Y',1],['Z',2]]){const b=el('button',{type:'button',textContent:a});b.setAttribute('role','menuitem');b.setAttribute('aria-label','Mirror along '+a);b.onclick=()=>{closeMenu();mirrorModels(k)};mirror.append(b)}rows.push(mirror);
 if(one)rows.push(['Simplify…',()=>setTool('simplify')],['Height range modifier…',()=>setTool('range')]);rows.push(['Repair',repairModels]);if(one)rows.push(['Scale to fit the plate',scaleToFit],['Fill the plate with copies',fillPlate]);
 rows.push(['Convert from inches',()=>convertUnits(25.4)],['Convert from meters',()=>convertUnits(1000)],['Export as STL',exportStl]);return rows;
}
// ---- saving back to the Model library ----
/** The profile and changes worth keeping, or null while the printer's default is used as it is. */
function chosenProcess(){if((ui.preset||ui.process)===defaultId()&&!Object.keys(ui.settings).length)return null;return{preset:ui.preset,settings:{...savedPreset()?.settings,...ui.settings}}}
/** A short fingerprint of everything Save writes, to know whether there is anything to save. */
function editKey(){
 const text=JSON.stringify([ui.items.filter(objectOf).map(i=>[i.key,i.p,matrixOf(i),i.x.toFixed(1),i.y.toFixed(1),...i.z?[i.z.toFixed(2)]:[],Object.entries(i.settings||{}).sort(),...i.ps?[i.ps]:[],Object.entries(i.as||{}).map(([a,b])=>[a,b,b>32?ui.colors[b]:0]),i.paint?.key||'',...i.supports||i.seam?[i.supports?.key||'',i.seam?.key||'']:[]]),Object.entries(ui.titles||{}).filter(t=>t[1]),chosenProcess()&&[ui.process,chosenProcess()],...Object.keys(ui.setups||{}).length?[ui.setups]:[]]);
 let a=5381,b=52711;for(let i=0;i<text.length;i++){const c=text.charCodeAt(i);a=Math.imul(a,33)^c;b=Math.imul(b,31)^c}return text.length+'.'+(a>>>0)+'.'+(b>>>0)}
let saving=null; // {stage, progress, error}
const fileName=()=>projectState?.library?.name||'this file';
function openSave(){if(saving?.stage==='busy')return;saving={stage:'confirm'};renderSave();if(!$id('slSaveDialog').open)$id('slSaveDialog').showModal();$id('slSaveGo').focus()}
function renderSave(){
 const {stage,error,progress=0}=saving,box=$id('slSaveText'),busy=stage==='busy',say=(...rows)=>box.replaceChildren(...rows.filter(Boolean).map(([t,warn])=>el('p',{className:warn?'slwarn':'',textContent:t})));
 $id('slSaveTitle').textContent=busy?'Saving “'+fileName()+'”…':'Overwrite “'+fileName()+'”?';
 if(busy)say(['Please keep this page open.']);
 else{const off=model?spareObjects().filter(o=>o.printable).length:0,plates=new Set(ui.items.map(i=>i.p)).size,n=ui.items.length,loses=projectState?.library?.loses||[];
  say(['The file in the Model library is replaced with what you have here: '+n+(n===1?' model':' models')+' on '+plates+(plates===1?' plate':' plates')+'.'],off&&[off+(off===1?' model is not on a plate and is':' models are not on a plate and are')+' removed from the file.',true],loses.length&&['This file has things that cannot be kept: '+loses.join(', ')+'.',true])}
 $id('slSaveBar').hidden=!busy;$id('slSaveBar').value=progress;$id('slSaveCancel').hidden=busy;$id('slSaveGo').hidden=busy;$id('slSaveGo').textContent='Overwrite';$id('slSaveError').hidden=!error;$id('slSaveError').textContent=error||'';
}
/** A picture of each plate for the library and other slicers, without the plate itself. */
async function platePictures(sheets){
 const until=Date.now()+15000;while(Date.now()<until&&ui.items.some(i=>i.paint&&session?.key!==i.paint.key&&!skinOf(i)))await new Promise(r=>setTimeout(r,120));
 const shown=ui.at,was=view.mode,images={};view.mode='model';try{for(const p of sheets){goSheet(p);scene();images[p]=view.picture?.()||null}}finally{goSheet(shown);view.mode=was;scene()}return images}
async function saveFile(){
 const id=project;saving={stage:'busy',progress:0};renderSave();const still=()=>{if(project!==id)throw Error('Another project was opened')};
 try{
  const until=Date.now()+120000;while(!ready()){if(Date.now()>until)throw Error('This project did not load. Try again.');await new Promise(r=>setTimeout(r,200));still()}
  await storePaint();still();
  const sheets=Array.from({length:ui.sheets},(_,i)=>i+1).filter(p=>itemsOn(p).length);if(!sheets.length)throw Error('There is nothing on the plates to save.');
  const images=await platePictures(sheets);still();const c=bedCentre(),base=projectState.sources.findIndex(s=>s.file==='0.3mf'),key=editKey(),chosen=chosenProcess();
  const from=p=>{const old=new Set(itemsOn(p).map(i=>{const o=objectOf(i);return o.source===base?o.plate:0}));return old.size===1?[...old][0]:0};
  const spools={},colors={};for(const e of ui.extra){const hex=slotOf(ui.colors[e.id])?.color;if(/^#[0-9a-f]{6}$/i.test(hex||''))spools[e.id]=hex}for(const e of allColors()){const s=slotOf(ui.colors[e.id]);if(s&&/^#[0-9a-f]{6}$/i.test(s.color||''))colors[e.id]=[s.id,s.color]}
  const {save:made}=await api('/api/slicer',{action:'save',project:id,printer:ui.printer,process:ui.process,plate:ui.plate,settings:ui.settings,...chosen?{chosen}:{},spools,colors,
   plates:sheets.map(p=>({name:titleOf(p),from:from(p),image:images[p],setup:setupOf(p)})),objects:sheets.flatMap((p,n)=>itemsOn(p).map(i=>({...rowOf(i,c),sheet:n+1})))});
  for(let failed=0;;){await new Promise(r=>setTimeout(r,400));let now;try{now=(await api('/api/slicer/project?id='+id)).save;failed=0}catch(e){if(++failed>5)throw e;continue}still();
   if(now?.seq!==made.seq)throw Error('This project is being saved somewhere else. Try again.');if(now.state==='error')throw Error(now.error||'Could not save this project');if(now.state==='done')break;saving.progress=now.progress||0;renderSave()}
  await api('/api/slicer',{action:'save-commit',project:id,seq:made.seq});
  if(project===id){ui.savedKey=key;save()}saving=null;$id('slSaveDialog').close();toast('Saved “'+fileName()+'” in the Model library');render();
 }catch(e){saving={stage:'confirm',error:e.message};renderSave();if(!$id('slSaveDialog').open)$id('slSaveDialog').showModal()}
}
const picker={fresh:false,run:0};
/** fresh: open as a new project. Otherwise the model joins the current plate. */
function openPicker(fresh){
 if(uploading||busyJob)return;picker.fresh=fresh&&!!project;$id('slOpenTitle').textContent=project&&!fresh?'Add to this plate':'Open a model';
 $id('slOpenNote').textContent=(picker.fresh?'Opens as a new project in place of the current plate. ':'')+'3MF, STL, OBJ and STEP, up to 200 MB.';$id('slOpenSearch').value='';$id('slOpenFolder').replaceChildren(el('option',{value:'all',textContent:'All folders'}));$id('slOpenDialog').showModal();listSources();
}
async function listSources(offset=0){
 const run=++picker.run,list=$id('slOpenList'),q=$id('slOpenSearch').value.trim(),folder=$id('slOpenFolder').value;if(!offset)list.replaceChildren(el('p',{textContent:'Loading…'}));
 let value;try{value=await api('/api/library/sources?'+new URLSearchParams({q,folder,offset}))}catch(e){if(run===picker.run)list.replaceChildren(el('p',{textContent:'Could not read the Model library: '+e.message}));return}
 if(run!==picker.run)return;if(!offset)list.replaceChildren();else $id('slOpenMore')?.remove();
 const select=$id('slOpenFolder');select.replaceChildren(...[['all','All folders'],['unfiled','Unfiled'],...value.folders.map(f=>[f.id,f.name])].map(([id,name])=>el('option',{value:id,textContent:name})));select.value=folder;
 for(const f of value.files){const thumb=el('span',{className:'thumb'},icon('add')),img=el('img',{alt:'',loading:'lazy',src:'/api/library/preview?id='+encodeURIComponent(f.id)});img.onload=()=>thumb.replaceChildren(img);if(/\.3mf$/i.test(f.filename))thumb.append(img);img.onerror=()=>img.remove();
  const row=el('button',{type:'button',className:'slfile',title:f.filename},thumb,el('span',{className:'who'},el('b',{textContent:f.filename}),el('small',{textContent:[f.title,f.folder,f.bytes<1e6?Math.ceil(f.bytes/1e3)+' KB':(f.bytes/1e6).toFixed(1)+' MB'].filter(Boolean).join(' · ')})));row.onclick=()=>openSource(f);list.append(row)}
 if(value.has_more){const more=el('button',{type:'button',id:'slOpenMore',textContent:'Show more'});more.onclick=()=>{more.disabled=true;listSources(offset+value.files.length)};list.append(more)}
 if(!value.total)list.append(el('p',{textContent:q||folder!=='all'?'No 3D models match.':'No 3D models in the library yet.'}));
 if(value.sliced&&!value.has_more)list.append(el('p',{textContent:(value.sliced===1?'1 file is':value.sliced+' files are')+' not listed: already sliced, with no 3D model inside. Sliced files print from the Model library page.'}));
}
async function openSource(file){
 if(uploading||busyJob)return;const fresh=picker.fresh,run=++addRun;$id('slOpenDialog').close();uploading=true;++epoch;showError('');render();$id('slProgress').hidden=false;$id('slCancel').hidden=true;$id('slMessage').textContent='Opening '+file.filename;$id('slBarValue').value=0;
 try{const value=await api('/api/slicer',{action:'open',project:fresh?null:project,file:file.id});if(run===addRun)adopt(value.project)}catch(e){if(run===addRun){showError(e.message);toast(e.message)}}
 if(run===addRun)uploaded();
}
function uploaded(){uploading=false;$id('slProgress').hidden=true;save();if(project){window.history.replaceState(null,'','#slice='+project);if(active)follow()}else render()}
async function addFiles(files,fresh=false){
 files=files.filter(f=>{const sliced=/\.gcode\.3mf$/i.test(f.name);if(sliced)showError(f.name+' is already sliced and has no 3D model in it. Open the project 3MF saved from your slicer instead.');return !sliced});
 files=files.filter(f=>/\.(stl|obj|step|stp|3mf)$/i.test(f.name)||(toast(f.name+' is not a 3D model. Use STL, OBJ, STEP or 3MF.'),false));if(!files.length||uploading)return;
 uploading=true;++epoch;showError('');render();
 let target=fresh?null:project;const run=++addRun,ours=()=>run===addRun;
 try{for(const file of files){if(!file.size||file.size>LIMIT)throw Error(file.name+' must be between 1 byte and 200 MB');
   const label=()=>{$id('slProgress').hidden=false;$id('slCancel').hidden=true;$id('slMessage').textContent='Uploading '+file.name};label();$id('slBarValue').value=0;
   if(!ours())return;const job=await api('/api/upload/start',{slicer:true,project:target,filename:file.name,size:file.size});if(!ours()){dropUpload(job.upload);return}sending=job.upload;
   for(let offset=0;offset<file.size;){if(!ours())return;const size=Math.min(job.chunk,file.size-offset);for(let attempt=1;;attempt++){try{await uploadChunk(job.upload,file,offset,size,n=>{if(ours())$id('slBarValue').value=Math.round((offset+n)/file.size*100)});break}catch(e){if(!e.retry||attempt>=5)throw e;await new Promise(r=>setTimeout(r,2000*2**(attempt-1)))}}offset+=size}
   if(!ours())return;let result=await api('/api/upload/finish',{upload:job.upload});if(ours())sending='';while(result.state==='saving'){await new Promise(r=>setTimeout(r,300));result=await api('/api/upload/status?upload='+job.upload)}
   if(result.state!=='done')throw Error(result.error||'Could not read '+file.name);if(!ours())return;target=result.result.project;adopt(target)}
 }catch(e){if(!ours())return;dropUpload();showError(e.message);toast(e.message)}
 if(ours())uploaded();
}
async function removeSource(source){try{const value=await api('/api/slicer',{action:'remove',project,file:source.file});if(value.project){const state=await api('/api/slicer/project?id='+value.project);if(project===value.project&&state.sources.some(s=>s.file===source.file)){projectState=state;render();return}ui.known=ui.known.filter(k=>!k.startsWith(source.file+':'));sliced='';setMode('model');follow()}else{ui.unsaved=false;$id('slNew').onclick()}}catch(e){toast(e.message)}}
async function startSlice(){
 try{if(editing){await api('/api/slicer',{action:'edit-cancel',project});return}if(busyJob){await api('/api/slicer',{action:'cancel',project});return}
  if(!ready()||uploading)return;showError('');setMode('model');const body=request_(),mark=signature();$id('slGo').disabled=true;await storePaint();projectState=await api('/api/slicer',{action:'slice',...body});sliced=mark;save();follow();return true;
 }catch(e){showError(e.message);render()}
}
window.openInSlicer=async (file,printer='')=>{loadDraft();toast('Opening the model…');try{const value=await api('/api/slicer',{action:'open',file});standDown();shelve();ui={...freshUi(),printer:printer||ui?.printer||'',project:value.project};sliced='';save();location.hash='slice='+value.project}catch(e){toast(e.message)}};
// Copies the sliced file to the printer once; later calls reuse the copy.
async function send(note=t=>{$id('slSend').textContent=t}){
 const seq=projectState.job.seq;let value=await api('/api/slicer/project?id='+project);
 if(!(value.send?.seq===seq&&['done','sending'].includes(value.send.state)))value=await api('/api/slicer',{action:'send',project});note('Sending…');
 while(value.send?.state==='sending'){await new Promise(r=>setTimeout(r,800));value=await api('/api/slicer/project?id='+project)}
 if(value.send?.state!=='done')throw Error(value.send?.error||'Could not send the file');if(value.send.seq!==seq)throw Error('This project was sliced again. Try once more.');return value.send.filename;
}
// ---- Send print job ----
let job_=null; // the open window: {state, idle, error, options, timelapse, naming, busy}
const sendOpen=()=>!!job_&&$id('slicerPrint').open;
const REMEMBER='printCenterTimelapse:';
async function openPrint(){
 job_={state:'',idle:false,error:'',options:{},timelapse:recall(ui.printer),box:null,naming:false,busy:'',result:projectState.job.result};
 $id('slicerPrint').showModal();renderSend();await checkPrinter();
}
const printStates={standby:'Ready',complete:'Ready',cancelled:'Ready'};
/** What a printer is doing: {now, idle, text, error}. */
async function printerState(target){const live=await api('/api/status?printer='+encodeURIComponent(target.id)),now=live.status?.print_stats?.state;return{now,idle:!!printStates[now],text:printStates[now]||(now?now[0].toUpperCase()+now.slice(1):live.error?'Offline':'Not ready'),error:live.error}}
async function checkPrinter(){
 const mine=job_,target=printer(),check=mine.check={};mine.state='Checking…';mine.idle=false;mine.error='';renderSend();let found={},error='';
 try{const [live,extra]=await Promise.all([printerState(target),target.profile==='qidi-q2'?api('/api/slicer/start-options?printer='+encodeURIComponent(target.id)).catch(()=>({})):{}]);found={state:live.text,idle:live.idle,options:{...extra,...mine.options}};if(!live.idle)error=live.error||target.name+' is '+(live.now||'not ready')+'. You can send the file now and start it later.'}
 catch(e){found={state:'Offline'};error=e.message}
 if(job_!==mine||mine.check!==check)return;Object.assign(mine,found);mine.error=error;renderSend();
}
/** Other printers of the same model: only those can take this plate as it is arranged and set up. */
const twins=()=>{const now=printer();return now?slicable().filter(p=>p.profile===now.profile):[]};
function choosePrinter(){
 const now=printer(),rows=twins().map(p=>{const state=el('span',{className:'state',textContent:'…'});printerState(p).then(s=>{state.textContent=s.text;state.classList.toggle('ok',s.idle)},()=>{state.textContent='Offline'});return{nodes:[...printerRow(p),state],on:p===now,pick:()=>{if(p!==now)switchPrinter(p)}}});
 openSpools($id('slPrintPrinter'),'printer','Print on',rows);
}
/** Print on another printer of this model. Its spools differ, so each colour moves to the spool that matches the one picked before. */
async function switchPrinter(target){
 const j=job_,old={printer:ui.printer,colors:ui.colors,filaments:ui.filaments,filamentFor:ui.filamentFor,filamentSettings:ui.filamentSettings},was=allColors().map(c=>[c.id,slotOf(ui.colors[c.id])]).filter(r=>r[1]);
 j.check=null;j.state='Checking…';j.idle=false;j.error='';j.busy='Reading spools…';ui.printer=target.id;ui.filaments={};ui.filamentFor={};ui.filamentSettings={};renderSend();
 loadOptions();for(let i=0;i<60&&shownFor!==target.id&&!optionsFailed;i++)await new Promise(r=>setTimeout(r,200));
 j.busy='';if(ui.printer!==target.id)return;
 if(shownFor!==target.id){Object.assign(ui,old);optionsFailed=false;showError('');loadOptions();save();render();if(job_===j){await checkPrinter();j.error='Could not read the spools of '+target.name+'. Still set to '+printer().name+'.';renderSend()}return}
 const kept={},taken=new Map();for(const [id,slot] of was){const same=options.slots.filter(s=>s.loaded&&!!s.external===!!slot.external&&sameType(s.material,slot.material)&&(s.external||distance(s.color,slot.color)<12)&&(!taken.has(s.id)||taken.get(s.id)===slot.id)).sort((a,b)=>distance(a.color,slot.color)-distance(b.color,slot.color))[0];if(same){kept[id]=same.id;taken.set(same.id,slot.id);const chosen=old.filaments[slot.id];if(chosen&&chosen!==slot.preset){ui.filaments[same.id]=chosen;(ui.filamentFor??={})[same.id]=same.material||''}if(old.filamentSettings[slot.id])ui.filamentSettings[same.id]=old.filamentSettings[slot.id]}}
 ui.colors=kept;delete ui.standIn;autoMap();const first=usedColors().map(c=>slotOf(ui.colors[c.id])).find(s=>s&&!s.external);if(first)oneSource(first);forget();save();
 if(job_===j){j.options={};j.timelapse=recall(target.id);j.box=null}render();if(job_===j&&sendOpen())await checkPrinter();
}
/** A dropdown of spools under a button. rows: [{spool, note, on, pick}]; empty: text shown when there are none. */
let spoolList=null,spoolShut={key:null,at:0};
function closeSpools(){if(spoolList?.matches(':popover-open'))spoolList.hidePopover()}
const spoolsOpen=key=>!!spoolList?.matches(':popover-open')&&spoolList.key===key;
function openSpools(anchor,key,label,rows,empty=''){
 popList(anchor,key,label,list=>{list.append(...rows.map(r=>{const b=el('button',{type:'button',className:'slspool'},...r.nodes||[badge(r.spool.label,r.spool.color),el('span',{textContent:r.note})]);b.setAttribute('role','menuitemradio');b.setAttribute('aria-checked',String(!!r.on));b.onclick=()=>{list.hidePopover();r.pick()};return b}));if(!rows.length)list.append(el('p',{textContent:empty}))});
}
function popList(anchor,key,label,fill){
 if(spoolShut.key===key&&performance.now()-spoolShut.at<300){spoolShut.key=null;return} // this press just closed it
 closeSpools();addStyle();const list=spoolList=el('div',{className:'slspools'});list.key=key;list.setAttribute('popover','auto');list.setAttribute('role','menu');list.setAttribute('aria-label',label);
 fill(list);
 list.addEventListener('beforetoggle',e=>{if(e.newState==='closed'){spoolShut={key,at:performance.now()};for(const b of document.querySelectorAll('[data-spools][aria-expanded=true]'))b.setAttribute('aria-expanded','false')}});
 list.addEventListener('toggle',e=>{if(e.newState==='closed')list.remove()});
 list.onkeydown=e=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();list.hidePopover();[...document.querySelectorAll('[data-spools]')].find(b=>b.dataset.spools===key)?.focus();return}const all=[...(document.activeElement?.closest('.sllist')||list).querySelectorAll('button')],step={ArrowDown:1,ArrowUp:-1}[e.key];if(step&&all.length){e.preventDefault();all[(all.indexOf(document.activeElement)+step+all.length)%all.length].focus()}};
 const home=anchor.closest('dialog')||document.body;home.append(list);const a=anchor.getBoundingClientRect();list.place=()=>{const w=list.offsetWidth,h=list.offsetHeight,below=a.bottom+5;
 list.style.left=clamp(a.left,8,Math.max(8,innerWidth-w-8))+'px';list.style.top=(below+h>innerHeight-8&&a.top-h-5>8?a.top-h-5:Math.min(below,Math.max(8,innerHeight-h-8)))+'px'};list.showPopover();list.place();
 anchor.setAttribute('aria-expanded','true');(list.querySelector('[aria-checked=true],[data-now]')||list.querySelector('button'))?.focus();
}
/** The type a filament profile is for, when the printer says this spool is something else. */
function otherType(s){const f=options.filaments.find(f=>f.id===(ui.filaments[s.id]??s.preset));return s.material&&f&&!sameType(f.type,s.material)?f.type:''}
function pickFilament(s,id){
 const was=ui.filaments[s.id]??s.preset;ui.filaments[s.id]=id;(ui.filamentFor??={})[s.id]=s.material||'';if(was!==id)delete ui.filamentSettings[s.id];commit();
 [...$id('slProfiles').querySelectorAll('[data-spools]')].find(b=>b.dataset.spools==='filament:'+s.id)?.focus();
}
/** Filament profiles for one spool, grouped the way OrcaSlicer does: what is loaded, our own profiles, then each brand. */
function openFilamentMenu(anchor,s){
 const now=ui.filaments[s.id]??s.preset,brands=new Map(),own=[];
 for(const f of options.filaments)if(['Generic','Bambu Lab'].includes(f.vendor)){if(!brands.has(f.vendor))brands.set(f.vendor,[]);brands.get(f.vendor).push(f)}else own.push(f);
 const main=el('div',{className:'sllist'}),side=el('div',{className:'sllist',hidden:true});let open=null,timer=0;
 const choose=id=>{closeSpools();pickFilament(s,id)},head=text=>el('div',{className:'slgrouphead',textContent:text});
 const item=(role,on,...nodes)=>{const b=el('button',{type:'button',className:'slspool'},...nodes);b.setAttribute('role',role);if(role==='menuitemradio')b.setAttribute('aria-checked',String(on));return b};
 const profile=f=>{const b=item('menuitemradio',f.id===now,el('span',{textContent:f.name}));b.onclick=()=>choose(f.id);return b};
 const narrow=()=>innerWidth<560,shut=()=>{clearTimeout(timer);if(open)open.setAttribute('aria-expanded','false');const was=open;open=null;side.hidden=true;main.hidden=false;if(was)spoolList?.place();return was};
 const show=(button,brand,rows,focus)=>{
  clearTimeout(timer);if(open===button){if(focus)(side.querySelector('[aria-checked=true]')||side.querySelector('button')).focus();return}
  shut();open=button;button.setAttribute('aria-expanded','true');side.setAttribute('role','menu');side.setAttribute('aria-label',brand);
  const back=item('menuitem',false,el('span',{textContent:'‹ '+brand}));back.classList.add('slback');back.onclick=()=>shut()?.focus();side.replaceChildren(...narrow()?[back]:[],...rows.map(profile));side.hidden=false;main.hidden=narrow();
  if(!narrow()){side.style.marginTop='0px';const top=button.getBoundingClientRect().top-5,at=side.getBoundingClientRect();side.style.marginTop=clamp(top,8,Math.max(8,innerHeight-at.height-8))-at.top+'px'}else{side.style.marginTop='';side.scrollTop=0;spoolList?.place()}
  if(focus)(side.querySelector('[aria-checked=true]')||side.querySelector('button')).focus({preventScroll:false});else side.querySelector('[aria-checked=true]')?.scrollIntoView({block:'nearest'});
 };
 const loaded=options.slots.filter(x=>x.loaded&&x.preset&&(x.name||x.material));
 if(loaded.length&&!options.offline)main.append(head('Box filaments'),...loaded.map(x=>{const f=options.filaments.find(f=>f.id===x.preset),b=item('menuitem',false,badge(x.label,x.color),el('span',{className:'who'},el('span',{textContent:spoolNote(x)}),el('small',{textContent:f?.name||''})));b.title='Use '+(f?.name||'')+', the profile for the spool in '+x.label;b.onclick=()=>choose(x.preset);return b}));
 if(own.length)main.append(head('User presets'),...own.map(profile));
 main.append(head('System presets'));
 for(const [brand,rows] of [...brands].sort((a,b)=>a[0].localeCompare(b[0]))){
  const b=item('menuitem',false,el('span',{className:'who'},el('span',{textContent:brand})),...rows.some(f=>f.id===now)?[el('small',{className:'now',textContent:rows.find(f=>f.id===now).name})]:[],el('span',{className:'more',textContent:'›'}));b.dataset.brand=brand;if(rows.some(f=>f.id===now))b.dataset.now='';b.setAttribute('aria-haspopup','menu');b.setAttribute('aria-expanded','false');
  b.onclick=()=>show(b,brand,rows,true);b.onpointerenter=e=>{if(e.pointerType==='mouse'&&!narrow()){clearTimeout(timer);timer=setTimeout(()=>show(b,brand,rows,false),open?180:60)}};b.onpointerleave=()=>clearTimeout(timer);main.append(b)}
 side.onpointerenter=()=>clearTimeout(timer);
 popList(anchor,'filament:'+s.id,'Filament profile for '+s.label,list=>{list.classList.add('slfilmenu');list.append(main,side)});
 spoolList?.addEventListener('keydown',e=>{const on=document.activeElement;if(e.key==='ArrowRight'&&on?.dataset.brand){e.preventDefault();on.click()}else if(e.key==='ArrowLeft'&&side.contains(on)){e.preventDefault();shut()?.focus()}});
}
const spoolNote=s=>s.external?'External spool':[s.vendor,s.name||s.material].filter(Boolean).join(' ')||'Loaded';
/** One colour as a tile: its material on its own colour, and the spool it prints from. */
function spoolTile({key,hex,material,name,spool,disabled=false,onclick}){
 const [r,g,b]=rgb(hex),top=el('span',{className:'material',textContent:material||'—'});if(hex){top.style.background=hex;top.style.color=r*.3+g*.59+b*.11>.55?'#111':'#fff'}
 const from=el('span',{className:'from'},badge(spool?.label||'?',spool?.color)),tile=el(onclick?'button':'div',{className:'sltile'},top,from);
 if(onclick){from.append(icon('down'));tile.type='button';tile.disabled=disabled;tile.title=name+' prints from '+(spool?.label||'no spool');tile.setAttribute('aria-label',tile.title+'. Change');tile.dataset.spools=key;tile.setAttribute('aria-haspopup','menu');tile.setAttribute('aria-expanded',String(spoolsOpen(key)));tile.onclick=()=>onclick(tile)}
 return el('div',{className:'sltilebox'},tile,el('small',{textContent:name,title:name}));
}
function colorTile(c){
 const s=slotOf(ui.colors[c.id]),key='send:'+c.id;
 return spoolTile({key,hex:c.hex,material:options.filaments.find(f=>f.id===(ui.filaments[s?.id]??s?.preset))?.type||s?.material,name:c.name,spool:s,disabled:busyJob||!!job_.busy,onclick:tile=>openSpools(tile,key,'Spool for '+c.name,spoolRows(c,()=>focusTile('slPrintSlots',key)),'No spools are loaded.')});
}
const focusTile=(id,key)=>[...$id(id).querySelectorAll('[data-spools]')].find(b=>b.dataset.spools===key)?.focus();
function onOff(label,tip,value,set,disabled,refresh=renderSend){
 const seg=el('div',{className:'slseg'});seg.setAttribute('role','group');seg.setAttribute('aria-label',label);for(const [text,on] of [['On',true],['Off',false]]){const b=el('button',{type:'button',textContent:text,disabled:!!disabled});b.setAttribute('aria-pressed',String(value===on));b.onclick=()=>{if(value!==on){set(on);refresh()}};seg.append(b)}
 return el('div',{className:'sloption'},el('span',{},el('span',{textContent:label}),el('small',{textContent:tip})),seg);
}
const IDLE=['standby','complete','completed','cancelled','ready'];
const recall=id=>{try{return localStorage.getItem(REMEMBER+id)==='1'}catch{return false}},remember=(id,on)=>{try{localStorage.setItem(REMEMBER+id,on?'1':'0')}catch{}};
function renderSend(){
 if(!sendOpen()||!ready()||!projectState)return;const j=job_,target=printer(),same=fresh();if(same)j.result=projectState.job.result;const r=j.result,colors=usedColors(),lock=busyJob||!!j.busy;
 const picture='/api/slicer/image?id='+project+'&seq='+projectState.job.seq,image=$id('slPrintImage');if(same&&image.dataset.src!==picture){image.dataset.src=picture;image.hidden=false;image.src=picture}
 const name=$id('slPrintName'),input=$id('slPrintRename');name.textContent=projectState.name+(ui.sheets>1?' '+sheetLabel():'');name.title=name.textContent;name.hidden=$id('slPrintEdit').hidden=j.naming;input.hidden=!j.naming;$id('slPrintEdit').disabled=lock;
 $id('slPrintTime').textContent=same?duration(r.seconds):'—';$id('slPrintGrams').textContent=same?r.grams.toFixed(1)+' g':'—';
 const card=$id('slPrintPrinter'),several=twins().length>1;card.replaceChildren(...printerRow(target),el('span',{className:'state'+(j.idle?' ok':''),textContent:j.state}),...several?[icon('down')]:[]);card.disabled=lock||!several;card.title=several?'Print on another '+(profileNames[target.profile]||'printer of this model'):'';$id('slPrintPlate').textContent=options.plates.find(p=>p.id===plateType())?.name||'';$id('slPrintRefresh').disabled=!!j.busy||j.state==='Checking…';
 const spare=same?r.filaments.filter(f=>!colorsOn(projectState.plan.slots.find(x=>x.tool===f.slot)).length):[];
 $id('slPrintSlots').replaceChildren(...colors.map(colorTile),...spare.map(f=>{const s=projectState.plan.slots.find(x=>x.tool===f.slot);return el('div',{className:'sltilebox'},el('div',{className:'sltile'},el('span',{className:'material',textContent:f.type}),el('span',{className:'from'},badge(s?.label||'?',s?.color||f.color))),el('small',{textContent:'Supports'}))}));
 const other=[...new Set(colors.map(c=>slotOf(ui.colors[c.id])))].filter(s=>s&&otherType(s)),odd=$id('slPrintOther');odd.hidden=!other.length;odd.textContent=other.map(s=>s.label+' prints as '+otherType(s)+', but the printer says it holds '+s.material+'.').join(' ')+' Check the spool first.';
 const rows=[],ext=options.slots.find(s=>s.external&&s.loaded),boxed=options.slots.some(s=>!s.external&&s.loaded);
 if(target.profile!=='bambu-x2d')rows.push(onOff('Timelapse','Recorded by Print Center',j.timelapse,v=>{j.timelapse=v;remember(target.id,v)},j.busy));
 if('bed_leveling'in j.options)rows.push(onOff('Auto bed leveling','Off uses the saved bed mesh',j.options.bed_leveling,v=>{j.options.bed_leveling=v},j.busy));
 if(ext&&boxed){const on=!colors.some(c=>slotOf(ui.colors[c.id])?.external);rows.push(onOff('Enable box',colors.length>1?'Off prints everything from the external spool':'Off uses the external spool',on,v=>{if(v){for(const c of colors){delete ui.colors[c.id];if(j.box?.[c.id]!=null)ui.colors[c.id]=j.box[c.id]}autoMap()}else{j.box=Object.fromEntries(colors.map(c=>[c.id,ui.colors[c.id]]));for(const c of colors)ui.colors[c.id]=ext.id}commit()},lock))}
 if('polar_cooler'in j.options)rows.push(onOff('Polar cooler','Stays set on the printer',j.options.polar_cooler,v=>{j.options.polar_cooler=v},j.busy));
 $id('slPrintOptions').replaceChildren(...rows);
 const again=!same&&!busyJob&&!j.busy,stuck=again&&$id('slGo').disabled,error=$id('slPrintError'),note=j.busy?'':j.error||(stuck?'This plate cannot be sliced as it is. Close this window and check the models and spools.':'');error.hidden=!note;error.textContent=note;
 const go=$id('slPrintStart'),only=$id('slPrintSend');only.disabled=lock||stuck||j.state==='Offline';
 go.textContent=j.busy||(busyJob?'Slicing… '+(projectState.job.progress||0)+'%':'Print');go.disabled=lock||stuck||!j.idle;
}
/** Slice first when a spool or the printer changed. False when the window was closed meanwhile: then nothing may be sent or started. */
async function sliced_(j,verb){
 if(fresh())return true;const known=new Set(j.result?.warnings||[]);j.busy='Slicing…';renderSend();
 if(!await startSlice())throw Error($id('slError').textContent||'This plate could not be sliced.');
 const seq=projectState.job.seq;let spare=80;
 while(!fresh()){
  await new Promise(r=>setTimeout(r,250));if(job_!==j||!sendOpen())return false;const job=projectState?.job;
  if(job?.seq!==seq)throw Error('This project was sliced again somewhere else. Press '+verb+' again.');
  if(busyJob||['queued','running'].includes(job.state)){j.busy='Slicing… '+(job.progress||0)+'%';renderSend();continue}
  if(job.state!=='done')throw Error(job.state==='cancelled'?'Slicing was cancelled.':$id('slError').textContent||job.error||'This plate could not be sliced.');
  if(!spare--)throw Error('The plate changed while it was being sliced. Press '+verb+' again.');
 }
 if(job_!==j||!sendOpen())return false;
 const added=projectState.job.result.warnings.filter(w=>!known.has(w));if(added.length)throw Error('New warning from OrcaSlicer: '+added.join(' ')+' Press '+verb+' again to go ahead anyway.');return true;
}
async function sendOnly(){
 const j=job_,target=printer();j.error='';
 try{if(!await sliced_(j,'Send'))return;j.busy='Sending…';renderSend();const filename=await send(()=>{});if(job_===j)$id('slicerPrint').close();toast('Sent '+filename+' to '+target.name)}catch(e){j.error=e.message}finally{j.busy='';renderSend()}
}
/** One press slices when needed, sends the file and starts it. Closing the window before the start stops it. */
async function startPrint(){
 const j=job_,target=printer();j.error='';
 try{
  if(!await sliced_(j,'Print')){toast('The print window was closed, so nothing was started.');return}
  const plan=projectState.plan,used=projectState.job.result.filaments.map(f=>plan.slots.find(s=>s.tool===f.slot)).filter(Boolean);if(plan.printer!==target.id)throw Error('The printer changed. Press Print again.');
  j.busy='Sending…';renderSend();const filename=await send(()=>{});if(job_!==j||!sendOpen()){toast('The print window was closed. '+filename+' is on '+target.name+' but was not started.');return}
  j.busy='Starting…';renderSend();const body={action:'start',printer:target.id,filename,plate_confirmed:true};
  if(plan.profile==='qidi-q2')Object.assign(body,{timelapse:j.timelapse,use_box:!plan.external,mapping:plan.external?{}:Object.fromEntries(used.map(s=>[s.tool,s.slot])),materials:plan.external?{}:Object.fromEntries(used.map(s=>[s.tool,s.holds||s.material]))},j.options);
  else if(plan.profile==='snapmaker-u1')Object.assign(body,{timelapse:j.timelapse,toolheads:used.map(s=>({slot:s.slot,material:s.holds||s.material,sliced:s.material,color:s.color}))});
  else Object.assign(body,{plate:1,use_ams:true,ams_mapping:Object.fromEntries(used.map(s=>[s.tool+1,s.slot])),materials:Object.fromEntries(used.map(s=>[s.tool+1,s.holds||s.material]))});
  await api('/api/control',body);$id('slicerPrint').close();toast('Print started on '+target.name);location.hash='printer='+encodeURIComponent(target.id);
 }catch(e){j.error=e.message}finally{j.busy='';renderSend()}
}

// ---- Start print: a file already on the printer, in the same window ----
let file_=null; // {target, filename, kind, state, idle, error, ready, filaments, slots, mapping, external, options, timelapse, busy, plates, plate, meta}
const fileOpen=()=>!!file_&&$id('printMapping').open;
const sameType=(a,b)=>String(a||'').toUpperCase()===String(b||'').toUpperCase();
function wireFilePrint(){
 if(wireFilePrint.done)return;wireFilePrint.done=true;addStyle();const box=$id('printMapping');for(const b of box.querySelectorAll('[data-icon-name]'))b.append(icon(b.dataset.iconName));
 const close=()=>{if(!file_?.busy)box.close()};$id('fpClose').onclick=$id('fpCancel').onclick=close;box.addEventListener('cancel',e=>{if(file_?.busy)e.preventDefault()});box.addEventListener('close',()=>{file_=null});
 $id('fpRefresh').onclick=()=>checkFile();$id('fpStart').onclick=startFile;$id('fpImage').onerror=()=>{$id('fpImage').hidden=true};
 $id('fpPlate').onchange=()=>{const j=file_;j.plate=+$id('fpPlate').value;usePlate(j);renderFile()};
}
window.openFilePrint=filename=>{
 const target=printerList.find(p=>p.id===selectedPrinter);if(!target)return;wireFilePrint();
 const j=file_={target,filename,kind:'plain',state:'',idle:false,error:'',ready:false,filaments:[],slots:[],mapping:{},external:null,options:{},timelapse:recall(target.id),busy:'',plates:[],plate:0,meta:null};
 const name=filename.split('/').pop().replace(/(\.gcode)?\.3mf$|\.(gcode|gco|g)$/i,''),image=$id('fpImage');$id('fpName').textContent=name;$id('fpName').title=filename;image.hidden=false;image.src=scoped('/api/thumbnail?filename='+encodeURIComponent(filename)+'&preview=plate-aware-2',target.id);
 preparePrintPlate();$id('printMapping').showModal();renderFile();
 readFileMetadata(filename,target.id).then(meta=>{if(file_!==j||!meta)return;j.meta=meta;if(j.kind==='plain'&&j.ready)j.filaments=fileFilaments(j);renderFile()});
 return checkFile();
};
/** What a plain G-code file says it prints with, by tool. Printers name these fields differently. */
function fileFilaments(j){
 const m=j.meta||{},list=v=>Array.isArray(v)?v:typeof v==='string'&&v?v.split(';'):[],types=list(m.filament_type),colors=list(m.filament_colors??m.preset_colours??m.filament_colours??m.extruder_colors),weights=list(m.filament_weights).map(Number);
 let used=list(m.used_extruders).length?list(m.used_extruders):list(m.referenced_tools);if(!used.length&&weights.some(w=>w>0))used=weights.map((w,i)=>w>0?i:-1).filter(i=>i>=0);if(!used.length)used=types.map((_,i)=>i);
 return used.map(Number).filter(Number.isInteger).map(n=>({id:n,name:'Filament '+(n+1),type:(types[n]||types[0]||'').trim(),hex:/^#?[0-9a-f]{6}/i.test(colors[n]||'')?materialHex(colors[n]):''}));
}
const spools=(j,f)=>j.slots.filter(s=>s.loaded&&!s.external&&sameType(s.material,f.type));
/** Gives every colour the closest loaded spool of its material. The Q2 box needs a different spool for each. */
function matchSpools(j){
 const taken=new Set();for(const f of j.filaments)if(spools(j,f).some(s=>s.id===j.mapping[f.id])&&!taken.has(j.mapping[f.id]))taken.add(j.mapping[f.id]);else delete j.mapping[f.id];
 for(const f of j.filaments){if(j.mapping[f.id]!=null)continue;const near=spools(j,f).sort((a,b)=>distance(f.hex,a.color)-distance(f.hex,b.color)),pick=near.find(s=>!taken.has(s.id))||(j.kind==='bambu'?near[0]:null);if(pick){j.mapping[f.id]=pick.id;taken.add(pick.id)}}
}
function usePlate(j){j.mapping={};j.filaments=(j.plates.find(p=>p.id===j.plate)?.filaments||[]).map(f=>({id:f.id,name:'Filament '+f.id,type:f.type,hex:materialHex(f.color)}));matchSpools(j)}
async function checkFile(){
 const j=file_,id=encodeURIComponent(j.target.id),q='printer='+id+'&filename='+encodeURIComponent(j.filename),profile=j.target.profile;j.state='Checking…';j.idle=false;j.error='';renderFile();
 try{
  const live=await api('/api/status?printer='+id);if(file_!==j)return;const status=live.status||{},now=status.print_stats?.state;if(live.error&&!now)throw Error(live.error);
  j.idle=IDLE.includes(now);j.state=j.idle?'Ready':now?now[0].toUpperCase()+now.slice(1):'Not ready';if(!j.idle)j.error=j.target.name+' is '+(now||'not ready')+'. Wait until it is idle.';
  const boxed=!!status.multi_color_controller?.hardware?.connected;j.kind=profile==='bambu-x2d'?'bambu':boxed?'box':'plain';
  const extras=status.box_extras||{};j.externalLoaded=extras.e_endstop_state===1&&extras.b_endstop_state!==0;
  const [found,plan,extra]=await Promise.all([slicable().includes(j.target)?api('/api/slicer/options?printer='+id).catch(()=>null):null,
   j.ready||j.kind==='plain'?null:api((j.kind==='bambu'?'/api/bambu-print-plan?':'/api/print-plan?')+q),
   profile==='qidi-q2'&&/\.gcode\.3mf$/i.test(j.filename)?api('/api/slicer/start-options?printer='+id).catch(()=>({})):{}]);
  if(file_!==j)return;j.slots=found&&!found.offline?found.slots:[];j.options={...extra,...j.options};
  if(plan&&j.kind==='bambu'){if(!plan.plates?.length)throw Error('No sliced plate found. Export a sliced 3MF from Bambu Studio.');j.plates=plan.plates;j.plate=plan.plates[0].id;usePlate(j)}
  else if(plan)j.filaments=plan.filaments.map(f=>({id:f.tool,name:'Filament '+(f.tool+1),type:f.type,hex:materialHex(f.color)}));
  else if(j.kind==='plain')j.filaments=fileFilaments(j);
  j.external=j.kind==='box'&&j.filaments.length===1?j.slots.find(s=>s.external)||null:null;j.ready=true;if(j.kind!=='plain')matchSpools(j);
 }catch(e){if(file_!==j)return;j.error=e.message;if(j.state==='Checking…')j.state='Offline'}
 renderFile();
}
/** Why this print cannot start as it is set up, or ''. */
function fileProblem(j){
 if(!j.ready)return'';if(j.useExternal)return j.externalLoaded?'':'Load the external spool before starting.';if(j.kind==='plain')return'';
 if(!j.filaments.length)return'This file does not say which filaments it needs. Slice it again and re-upload it.';
 const missing=j.filaments.filter(f=>j.mapping[f.id]==null);return missing.length?'Load '+[...new Set(missing.map(f=>f.type))].join(' and ')+(j.kind==='bambu'?' in the AMS':' in the box')+' for '+missing.map(f=>f.name).join(', ')+(j.kind==='box'&&j.filaments.length>1?'. Each color needs its own spool.':'.'):'';
}
/** Dropdown rows for one filament of the file: spools of its material. Taking another colour's spool swaps the two. */
function fileRows(j,f){
 const after=()=>{renderFile();focusTile('fpSlots','file:'+f.id)},rows=spools(j,f).map(s=>({spool:s,note:spoolNote(s),on:!j.useExternal&&j.mapping[f.id]===s.id,pick:()=>{
  const now=j.slots.find(x=>x.id===j.mapping[f.id]),other=j.kind==='box'&&j.filaments.find(x=>x!==f&&j.mapping[x.id]===s.id);if(other){if(now&&spools(j,other).includes(now))j.mapping[other.id]=now.id;else delete j.mapping[other.id]}
  j.useExternal=false;j.mapping[f.id]=s.id;after()}}));
 if(j.external)rows.push({spool:j.external,note:'External spool',on:!!j.useExternal,pick:()=>{j.useExternal=true;after()}});return rows;
}
function renderFile(){
 if(!fileOpen())return;const j=file_,lock=!!j.busy,m=j.meta,first=!j.plates.length||j.plate===Math.min(...j.plates.map(p=>p.id)),slot=id=>j.slots.find(s=>s.id===id);
 $id('fpTime').textContent=first&&m?.estimated_time>0?duration(m.estimated_time):'—';$id('fpGrams').textContent=first&&m?.filament_weight_total>0?(+m.filament_weight_total).toFixed(1)+' g':'—';
 $id('fpPrinter').replaceChildren(...printerRow(j.target),el('span',{className:'state'+(j.idle?' ok':''),textContent:j.state}));$id('fpRefresh').disabled=lock||j.state==='Checking…';
 const plates=j.plates.length>1,nozzle=[].concat(m?.nozzle_diameter??[])[0],pick=$id('fpPlate');$id('fpPlateCard').hidden=!plates&&!nozzle;$id('fpPlateLabel').textContent=plates?'Plate':'Nozzle';$id('fpNozzle').textContent=plates?'':nozzle?nozzle+' mm':'';pick.hidden=!plates;pick.disabled=lock;
 if(plates&&pick.options.length!==j.plates.length)pick.replaceChildren(...j.plates.map(p=>el('option',{value:p.id,textContent:'Plate '+p.id})));if(plates)pick.value=j.plate;
 const fixed=j.kind==='plain',tiles=j.filaments.map(f=>spoolTile({hex:f.hex,material:f.type,name:f.name,spool:fixed?j.target.profile==='snapmaker-u1'?{label:'T'+(f.id+1),color:slot(f.id)?.color}:{label:'Ext'}:j.useExternal?j.external:slot(j.mapping[f.id]),key:'file:'+f.id,disabled:lock,
  onclick:fixed||j.useExternal&&!j.external?null:tile=>openSpools(tile,'file:'+f.id,'Spool for '+f.name,fileRows(j,f),'No '+f.type+' is loaded.')}));
 $id('fpSlots').replaceChildren(...tiles.length?tiles:[el('small',{textContent:j.ready?fixed?'Prints with the filament loaded in the printer.':'No filament details in this file.':j.state==='Checking…'?'Reading the file’s colors…':'Not available.'})]);
 const rows=[],set=k=>v=>{j.options[k]=v};
 if(j.kind!=='bambu')rows.push(onOff('Timelapse',j.target.timelapse_mode==='layer'?'One photo each layer, by Print Center':'One photo every 10 seconds, by Print Center',j.timelapse,v=>{j.timelapse=v;remember(j.target.id,v)},lock,renderFile));
 if('bed_leveling'in j.options)rows.push(onOff('Auto bed leveling','Off uses the saved bed mesh',j.options.bed_leveling,set('bed_leveling'),lock,renderFile));
 if(j.external)rows.push(onOff('Enable box','Off uses the external spool',!j.useExternal,v=>{j.useExternal=!v},lock,renderFile));
 if('polar_cooler'in j.options)rows.push(onOff('Polar cooler','Stays set on the printer',j.options.polar_cooler,set('polar_cooler'),lock,renderFile));
 $id('fpOptions').replaceChildren(...rows);
 const wrong=fixed&&j.target.profile==='snapmaker-u1'?j.filaments.filter(f=>f.type&&slot(f.id)?.material&&!sameType(slot(f.id).material,f.type)):[],problem=fileProblem(j),note=j.error||problem||(wrong.length?wrong.map(f=>'T'+(f.id+1)+' holds '+slot(f.id).material+', but this file needs '+f.type).join('. ')+'.':''),error=$id('fpError');
 error.hidden=!note||lock;error.textContent=note;error.classList.toggle('soft',!j.error&&!problem);
 $id('fpCancel').disabled=$id('fpClose').disabled=lock;const go=$id('fpStart');go.textContent=j.busy||'Print';go.disabled=lock||!j.ready||!j.idle||!!problem;
}
async function startFile(){
 const j=file_;if(!j||$id('fpStart').disabled)return;j.error='';j.busy='Starting…';renderFile();const body={action:'start',printer:j.target.id,filename:j.filename,plate_confirmed:true};
 if(j.kind==='bambu')Object.assign(body,{plate:j.plate,use_ams:true,ams_mapping:{...j.mapping}});
 else Object.assign(body,{timelapse:j.timelapse,use_box:j.kind==='box'&&!j.useExternal,mapping:j.kind==='box'&&!j.useExternal?{...j.mapping}:{}},j.options);
 try{await api('/api/control',body);j.busy='';$id('printMapping').close();toast('Print started on '+j.target.name);if(j.timelapse&&selectedPrinter===j.target.id)loadTimelapses();return}catch(e){j.error=e.message.replace(/[.!]?\s*$/,'.')+' Check the printer before trying again.'}
 j.busy='';renderFile();
}

// ---- 3D view (WebGL 2, drawn only when something changes) ----
function createViewer(canvas){
 const gl=canvas.getContext('webgl2',{antialias:true,alpha:true,premultipliedAlpha:true});
 const api={mode:'model',marks:false,slope:null,bare:false,lift:8,side:40,shift:0,colorBy:'feature',first:0,limit:0,hidden:0,shares:[],tool:'',selected:new Set(),on:{},live:null,cursor:null,clicks:false,clip:null,part:null,partShift:null,overlay:null,focus(){},partBox:()=>null,grips:null,patches:null,halves:null,pickPatch:()=>null,pick:()=>null,onPlane:()=>null,perPixel:()=>1,parts:()=>[],screen:()=>[0,0],makeSkin:()=>({update(){},free(){}}),placeOf:()=>null,ray:()=>({eye:[0,0,0],ray:[0,0,-1]}),colorOf:()=>NEUTRAL,draw(){},clear(){geometry=new Map()},look(){},load,setScene(){},loadPaths(){},foot};
 let geometry=new Map(),placed=[],tower=null,sign=null,bed={x:0,y:0,width:270,depth:270,height:256,exclude:[]},paths=null,bedKey='',frame=0,moving=false,settling=0;
 const camera={yaw:-.5,pitch:.75,distance:520,target:[135,135,10]},feet=new Map();
 const rays=Array.from({length:200},(_,i)=>{const z=1-2*(i+.5)/200,r=Math.sqrt(1-z*z),a=i*2.399963;return[r*Math.cos(a),r*Math.sin(a),z]});
 function load(m,data){feet.clear();for(const g of geometry.values())for(const p of[...g.parts,...g.extras]){gl?.deleteVertexArray(p.vao);gl?.deleteBuffer(p.vb);gl?.deleteBuffer(p.ib)}geometry=new Map();
  for(const o of m.objects){const all=o.parts.map((p,index)=>{if(!p.vertices)return null;const v=new Float32Array(data,p.vertices[0],p.vertices[1]*3),f=new Uint32Array(data,p.faces[0],p.faces[1]),part={index,type:p.subtype,v,f,groups:p.groups};
    if(gl){part.vao=gl.createVertexArray();gl.bindVertexArray(part.vao);part.vb=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,part.vb);gl.bufferData(gl.ARRAY_BUFFER,v,gl.STATIC_DRAW);gl.enableVertexAttribArray(0);gl.vertexAttribPointer(0,3,gl.FLOAT,false,0,0);part.ib=gl.createBuffer();gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,part.ib);gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,f,gl.STATIC_DRAW);gl.bindVertexArray(null)}return part}).filter(Boolean),parts=all.filter(p=>p.type==='normal_part'),extras=all.filter(p=>p.type!=='normal_part');
   // Outermost points only, enough for outlines on the plate.
   const best=rays.map(()=>[-Infinity,null]),total=parts.reduce((s,p)=>s+p.v.length/3,0),step=Math.max(1,Math.floor(total/40000));for(const {v} of parts)for(let i=0;i<v.length;i+=3*step)for(let r=0;r<200;r++){const d=v[i]*rays[r][0]+v[i+1]*rays[r][1]+v[i+2]*rays[r][2];if(d>best[r][0]){best[r][0]=d;best[r][1]=[v[i],v[i+1],v[i+2]]}}
   geometry.set(o.id,{parts,extras,skin:[...new Map(best.filter(b=>b[1]).map(b=>[b[1].join(),b[1]])).values()]})}}
 /** Size and outline of an object after rotation and scale, measured from the middle of its bounds. */
 function foot(id,m){const key=id+JSON.stringify(m),known=feet.get(key);if(known)return known;const g=geometry.get(id),low=[1e9,1e9,1e9],high=[-1e9,-1e9,-1e9];for(const {v} of g?.parts||[])for(let i=0;i<v.length;i+=3)for(let c=0;c<3;c++){const x=v[i]*m[0][c]+v[i+1]*m[1][c]+v[i+2]*m[2][c];if(x<low[c])low[c]=x;if(x>high[c])high[c]=x}
  const mid=[(low[0]+high[0])/2,(low[1]+high[1])/2],points=(g?.skin||[]).map(p=>[p[0]*m[0][0]+p[1]*m[1][0]+p[2]*m[2][0]-mid[0],p[0]*m[0][1]+p[1]*m[1][1]+p[2]*m[2][1]-mid[1]]).sort((a,b)=>a[0]-b[0]||a[1]-b[1]),side=list=>{const h=[];for(const p of list){while(h.length>1&&(h.at(-1)[0]-h.at(-2)[0])*(p[1]-h.at(-2)[1])-(h.at(-1)[1]-h.at(-2)[1])*(p[0]-h.at(-2)[0])<=1e-9)h.pop();h.push(p)}h.pop();return h};
  const value={w:Math.max(0,high[0]-low[0]),d:Math.max(0,high[1]-low[1]),h:Math.max(0,high[2]-low[2]),mid,low:low[2],hull:[...side(points),...side([...points].reverse())]};if(feet.size>400)feet.clear();feet.set(key,value);return value}
 if(!gl){canvas.replaceWith(el('p',{className:'notice',id:'slCanvas',textContent:'This browser cannot show the 3D view (WebGL 2 is unavailable). Arrange and slicing still work.'}));return api}
 const program=(vs,fs)=>{const p=gl.createProgram();for(const [type,src] of [[gl.VERTEX_SHADER,vs],[gl.FRAGMENT_SHADER,fs]]){const s=gl.createShader(type);gl.shaderSource(s,'#version 300 es\nprecision highp float;\nprecision highp int;\n'+src);gl.compileShader(s);if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(s));gl.attachShader(p,s)}gl.linkProgram(p);if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(p));const u={};for(let i=0;i<gl.getProgramParameter(p,gl.ACTIVE_UNIFORMS);i++){const name=gl.getActiveUniform(p,i).name.replace('[0]','');u[name]=gl.getUniformLocation(p,name)}return{p,u}};
 const shade='vec3 light(vec3 c,vec3 n,vec3 eye){float d=max(dot(n,normalize(vec3(-.35,-.5,.8))),0.)*.62+max(dot(n,normalize(vec3(.8,.3,.35))),0.)*.24+max(-n.z,0.)*.42;float rim=pow(1.-abs(dot(n,eye)),3.)*.12;return max(c,vec3(.1))*(.34+d)+vec3(.045+rim);}';
 // While connectors are placed, the upper half is hidden and the inside shows as one flat colour.
 const CUT='uniform vec4 halves;vec3 half_(vec3 c,vec3 w){return dot(halves.xyz,halves.xyz)<.5?c:dot(w,halves.xyz)>halves.w?vec3(0.,.8,.8):vec3(.8,0.,.8);}float deep(vec3 w){return w.z<-.02&&halves.w<9e8?.45:1.;}bool inner(vec4 clip){return dot(clip.xyz,clip.xyz)>.5&&!gl_FrontFacing;}';
 const solid=program('layout(location=0) in vec3 a;uniform mat4 mvp;uniform mat3 turn;uniform vec3 offset;out vec3 w;void main(){w=turn*a+offset;gl_Position=mvp*vec4(w,1.);}','in vec3 w;uniform vec3 color,eye;uniform vec4 tint,clip;out vec4 o;'+shade+CUT+'void main(){if(dot(w,clip.xyz)>clip.w)discard;if(inner(clip)){o=vec4(mix(color,vec3(1.,.55,.2),.45),1.);return;}vec3 n=normalize(cross(dFdx(w),dFdy(w)));vec3 e=normalize(eye-w);if(dot(n,e)<0.)n=-n;o=vec4(mix(light(half_(color,w),n,e),tint.rgb,tint.a)*deep(w),1.);}');
 const ghost=program('layout(location=0) in vec3 a;uniform mat4 mvp;uniform mat3 turn;uniform vec3 offset;out vec3 w;void main(){w=turn*a+offset;gl_Position=mvp*vec4(w,1.);}','in vec3 w;uniform vec4 color;uniform vec3 eye;out vec4 o;'+shade+'void main(){vec3 n=normalize(cross(dFdx(w),dFdy(w)));vec3 e=normalize(eye-w);if(dot(n,e)<0.)n=-n;o=vec4(light(color.rgb,n,e)*color.a,color.a);}');
 // Painted models: one colour number per corner; 255 hides a face whose split pieces are drawn instead.
 const painted=program('layout(location=0) in vec3 a;layout(location=1) in float s;uniform mat4 mvp;uniform mat3 turn;uniform vec3 offset;uniform vec3 table[64];uniform vec3 own;out vec3 w;flat out vec3 c;flat out int state;void main(){int k=int(s+.5);state=k;w=turn*a+offset;c=k==0?own:table[k&63];gl_Position=k==255?vec4(2.,2.,2.,1.):mvp*vec4(w,1.);}','in vec3 w;flat in vec3 c;flat in int state;uniform vec3 eye;uniform vec2 slope;uniform vec4 tint,clip;out vec4 o;'+shade+CUT+'void main(){if(dot(w,clip.xyz)>clip.w)discard;if(inner(clip)){o=vec4(mix(c,vec3(1.,.55,.2),.45),1.);return;}vec3 n=normalize(cross(dFdx(w),dFdy(w)));vec3 e=normalize(eye-w);if(dot(n,e)<0.)n=-n;vec3 k=half_(c,w);if(slope.x>-1.5){float down=(gl_FrontFacing?n.z:-n.z)*slope.y;if(abs(w.z)<.1){if(state==0)k=vec3(.73,1.,1.);}else if(down<slope.x-.0001)k=c*.5+vec3(.39,0.,0.);}o=vec4(mix(light(k,n,e),tint.rgb,tint.a)*deep(w),1.);}');
 api.makeSkin=mesh=>{
  const make=()=>{const vao=gl.createVertexArray(),at=gl.createBuffer(),color=gl.createBuffer();gl.bindVertexArray(vao);gl.bindBuffer(gl.ARRAY_BUFFER,at);gl.enableVertexAttribArray(0);gl.vertexAttribPointer(0,3,gl.FLOAT,false,0,0);gl.bindBuffer(gl.ARRAY_BUFFER,color);gl.enableVertexAttribArray(1);gl.vertexAttribPointer(1,1,gl.UNSIGNED_BYTE,false,0,0);gl.bindVertexArray(null);return{vao,at,color,count:0}};
  const parts=mesh.map(({v,f,color,index,mirrored})=>{const whole=make(),split=make(),corners=new Float32Array(f.length*3);for(let i=0;i<f.length;i++){const k=f[i]*3;corners[i*3]=v[k];corners[i*3+1]=v[k+1];corners[i*3+2]=v[k+2]}whole.count=f.length;const states=new Uint8Array(f.length);gl.bindBuffer(gl.ARRAY_BUFFER,whole.at);gl.bufferData(gl.ARRAY_BUFFER,corners,gl.STATIC_DRAW);gl.bindBuffer(gl.ARRAY_BUFFER,whole.color);gl.bufferData(gl.ARRAY_BUFFER,states,gl.DYNAMIC_DRAW);return{index,v,f,own:color,turned:mirrored?-1:1,whole,split,states,chunks:new Map()}});
  const flatten=(tree,t,at,color)=>{if(typeof tree==='number'){at.push(...t[0],...t[1],...t[2]);color.push(tree,tree,tree)}else pieces(tree[0],tree[1],t).forEach((p,i)=>flatten(tree[i+2],p,at,color))};
  return{parts,
   update(index,row,faces=null){const p=parts[index];let low=Infinity,high=-1,cut=false;const one=f=>{const tree=row.t.get(f);p.states.fill(tree?255:row.s[f],f*3,f*3+3);if(f<low)low=f;if(f>high)high=f;if(tree){if(p.chunks.get(f)?.tree!==tree){const at=[],color=[];flatten(tree,faceOf(p.v,p.f,f),at,color);p.chunks.set(f,{tree,at:new Float32Array(at),color:new Uint8Array(color)});cut=true}}else if(p.chunks.delete(f))cut=true};
    if(faces)for(const f of faces)one(f);else for(let f=0;f<row.s.length;f++)one(f);if(high<0)return;gl.bindBuffer(gl.ARRAY_BUFFER,p.whole.color);gl.bufferSubData(gl.ARRAY_BUFFER,low*3,p.states,low*3,(high-low+1)*3);
    if(cut){let n=0;for(const c of p.chunks.values())n+=c.color.length;const at=new Float32Array(n*3),color=new Uint8Array(n);n=0;for(const c of p.chunks.values()){at.set(c.at,n*3);color.set(c.color,n);n+=c.color.length}p.split.count=n;gl.bindBuffer(gl.ARRAY_BUFFER,p.split.at);gl.bufferData(gl.ARRAY_BUFFER,at,gl.DYNAMIC_DRAW);gl.bindBuffer(gl.ARRAY_BUFFER,p.split.color);gl.bufferData(gl.ARRAY_BUFFER,color,gl.DYNAMIC_DRAW)}
    api.draw()},
   free(){for(const p of parts)for(const m of [p.whole,p.split]){gl.deleteVertexArray(m.vao);gl.deleteBuffer(m.at);gl.deleteBuffer(m.color)}parts.length=0}}};
 api.placeOf=n=>placed.find(p=>p.n===n)?.offset||null;api.ray=e=>rayAt(e);api.ray0=p=>unit(sub(p,lens().eye));
 const lines=program('layout(location=0) in vec3 a;uniform mat4 mvp;void main(){gl_Position=mvp*vec4(a,1.);}','uniform vec4 color;out vec4 o;void main(){o=vec4(color.rgb*color.a,color.a);}');
 // What the paint tool would cover: drawn a hair closer to the camera than the model, with stripes so it shows on its own colour too.
 const glowing=program('layout(location=0) in vec3 a;uniform mat4 mvp;uniform vec3 offset,eye;uniform vec2 nudge;void main(){gl_Position=mvp*vec4(mix(a+offset,eye,.0012),1.);gl_Position.xy+=nudge*gl_Position.w;}','uniform vec4 color;uniform float stripes;out vec4 o;void main(){vec4 c=color;if(stripes>0.&&mod(gl_FragCoord.x+gl_FragCoord.y,12.)<5.){float l=dot(c.rgb,vec3(.3,.59,.11));c.rgb=mix(c.rgb,vec3(l>.55?0.:1.),stripes);}o=vec4(c.rgb*c.a,c.a);}');
 const glowParts=[0,1].map(()=>{const vao=gl.createVertexArray(),buffer=gl.createBuffer();gl.bindVertexArray(vao);gl.bindBuffer(gl.ARRAY_BUFFER,buffer);gl.enableVertexAttribArray(0);gl.vertexAttribPointer(0,3,gl.FLOAT,false,0,0);gl.bindVertexArray(null);return{vao,buffer,count:0}});
 api.glow=null;api.setGlow=(tri,edges,offset,color,key)=>{[tri,edges].forEach((data,i)=>{gl.bindBuffer(gl.ARRAY_BUFFER,glowParts[i].buffer);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(data),gl.DYNAMIC_DRAW);glowParts[i].count=data.length/3});api.glow={key,offset,color,faces:tri.length/9};api.draw()};
 const drawGlow=(mvp,eye,w,h)=>{const[faces,edge]=glowParts,{offset,color}=api.glow;gl.useProgram(glowing.p);gl.uniformMatrix4fv(glowing.u.mvp,false,mvp);gl.uniform3f(glowing.u.offset,...offset);gl.uniform3f(glowing.u.eye,...eye);gl.uniform2f(glowing.u.nudge,0,0);gl.depthMask(false);
  if(faces.count){gl.uniform4f(glowing.u.color,...rgb(color),.82);gl.uniform1f(glowing.u.stripes,.22);gl.bindVertexArray(faces.vao);gl.drawArrays(gl.TRIANGLES,0,faces.count)}
  if(edge.count){gl.uniform1f(glowing.u.stripes,0);gl.bindVertexArray(edge.vao);for(const[x,y,c]of[[1,0,[0,0,0,.75]],[-1,0,[0,0,0,.75]],[0,1,[0,0,0,.75]],[0,-1,[0,0,0,.75]],[0,0,[1,1,1,1]]]){gl.uniform2f(glowing.u.nudge,x*2.4/w,y*2.4/h);gl.uniform4f(glowing.u.color,...c);gl.drawArrays(gl.LINES,0,edge.count)}}
  gl.depthMask(true);gl.bindVertexArray(null)};
 const beads=program('layout(location=0) in vec3 a;layout(location=1) in vec4 line;layout(location=2) in vec4 info;uniform mat4 mvp;uniform float shift;uniform vec3 table[32];uniform bool byFeature;uniform int hidden;flat out vec3 c;out vec3 n;out vec3 w;void main(){vec2 p=line.xy*.01-shift,q=line.zw*.01-shift,d=q-p;float len=length(d);d=len>1e-5?d/len:vec2(1,0);vec2 s=vec2(-d.y,d.x);float wide=info.y*.005,high=info.z*.01;vec2 at=mix(p,q,a.x)+d*(a.x*2.-1.)*wide*.5+s*a.y*wide;w=vec3(at,info.x*.01-high*(1.-a.z));int feature=int(info.w)&255,tool=int(info.w)>>8;c=table[byFeature?feature:tool];n=a.z>.5?vec3(s*a.y*.35,1.):vec3(s*a.y,.25);gl_Position=(hidden>>feature&1)==1?vec4(2.,2.,2.,1.):mvp*vec4(w,1.);}','flat in vec3 c;in vec3 n;in vec3 w;uniform vec3 eye;out vec4 o;'+shade+'void main(){o=vec4(light(c,normalize(n),normalize(eye-w)),1.);}');
 // One bead: a top strip and two sides. x = along the line, y = side, z = top or bottom.
 const bead=new Float32Array([[0,-1,1],[1,-1,1],[1,1,1],[0,-1,1],[1,1,1],[0,1,1],[0,-1,0],[1,-1,0],[1,-1,1],[0,-1,0],[1,-1,1],[0,-1,1],[1,1,0],[0,1,0],[0,1,1],[1,1,0],[0,1,1],[1,1,1]].flat());
 const beadBuffer=gl.createBuffer(),pathBuffer=gl.createBuffer(),pathArray=gl.createVertexArray(),sketchArray=gl.createVertexArray(),sketchBuffer=gl.createBuffer();let bedParts=[[],[],[],[]];
 gl.bindVertexArray(pathArray);gl.bindBuffer(gl.ARRAY_BUFFER,beadBuffer);gl.bufferData(gl.ARRAY_BUFFER,bead,gl.STATIC_DRAW);gl.enableVertexAttribArray(0);gl.vertexAttribPointer(0,3,gl.FLOAT,false,0,0);for(const i of [1,2]){gl.enableVertexAttribArray(i);gl.vertexAttribDivisor(i,1)}
 gl.bindVertexArray(sketchArray);gl.bindBuffer(gl.ARRAY_BUFFER,sketchBuffer);gl.enableVertexAttribArray(0);gl.vertexAttribPointer(0,3,gl.FLOAT,false,0,0);gl.bindVertexArray(null);
 function makeBed(){const key=JSON.stringify(bed);if(key===bedKey)return false;bedKey=key;const {x,y,width:w,depth:d}=bed,thin=[],bold=[],no=[],face=[x,y,-.05,x+w,y,-.05,x+w,y+d,-.05,x,y,-.05,x+w,y+d,-.05,x,y+d,-.05];
  for(let i=0;i*10<=w+.01;i++)(i%5?thin:bold).push(x+i*10,y,0,x+i*10,y+d,0);for(let i=0;i*10<=d+.01;i++)(i%5?thin:bold).push(x,y+i*10,0,x+w,y+i*10,0);bold.push(x,y,0,x+w,y,0,x+w,y,0,x+w,y+d,0,x+w,y+d,0,x,y+d,0,x,y+d,0,x,y,0);
  bed.exclude.forEach((p,i,all)=>{const q=all[(i+1)%all.length];bold.push(...p,.1,...q,.1);if(i>0&&i<all.length-1)no.push(...all[0],.02,...p,.02,...q,.02)});
  bedParts=[face,thin,bold,no];return true}
 // The plate's name and number, lying beside the plate as in OrcaSlicer.
 const decal=program('layout(location=0) in vec3 a;layout(location=1) in vec2 t;uniform mat4 mvp;out vec2 uv;void main(){uv=t;gl_Position=mvp*vec4(a,1.);}','in vec2 uv;uniform sampler2D art;out vec4 o;void main(){o=texture(art,uv);}'),decals={},SCALE=.17,decalArray=gl.createVertexArray(),decalBuffer=gl.createBuffer();
 gl.bindVertexArray(decalArray);gl.bindBuffer(gl.ARRAY_BUFFER,decalBuffer);gl.enableVertexAttribArray(0);gl.vertexAttribPointer(0,3,gl.FLOAT,false,20,0);gl.enableVertexAttribArray(1);gl.vertexAttribPointer(1,2,gl.FLOAT,false,20,12);gl.bindVertexArray(null);
 function decalOf(name,text,pencil){
  const room=(bed.width-20)/SCALE-(pencil?90:0),key=text+'|'+room;if(decals[name]?.key===key)return decals[name];const c=document.createElement('canvas'),g=c.getContext('2d'),font='700 76px system-ui,sans-serif';g.font=font;let letters=[...text];while(letters.length>1&&g.measureText(letters.join('')).width>room)letters.pop();const shown=letters.join('')+(letters.length<[...text].length?'…':''),wide=g.measureText(shown).width;
  c.width=Math.ceil(wide)+(pencil?96:0)+8;c.height=112;g.font=font;g.fillStyle='#ef754a';g.textBaseline='middle';g.fillText(shown,4,58);if(pencil){g.translate(wide+28,26);g.scale(2.6,2.6);g.strokeStyle='#8e8e96';g.lineWidth=1.8;g.lineCap=g.lineJoin='round';g.stroke(new Path2D(ICONS.pencil))}
  return keepDecal(name,key,c)}
 function keepDecal(name,key,c){
  const texture=decals[name]?.texture||gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,texture);gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,true);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,c);gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,false);gl.generateMipmap(gl.TEXTURE_2D);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);for(const side of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.texParameteri(gl.TEXTURE_2D,side,gl.CLAMP_TO_EDGE);
  return decals[name]={key,texture,w:c.width*SCALE,d:c.height*SCALE}}
 // Buttons beside the plate, as in OrcaSlicer.
 const PLATE_BUTTONS=[['remove','Remove this plate','remove'],['orient','Auto place: best side down for every model on this plate','orient'],['arrange','Auto arrange this plate','arrange'],['lock','Lock this plate: Auto place and Auto arrange leave it alone','unlock'],['settings','Settings for this plate','sliders'],['front','Move this plate to the front','front']],hintOf=name=>name==='lock'&&sign?.on.lock?'Unlock this plate':PLATE_BUTTONS.find(b=>b[0]===name)?.[1]||'';let lit=null;
 const buttonBoxes=()=>!sign||api.tool==='paint'||api.mode!=='model'?[]:PLATE_BUTTONS.map(([name],i)=>{const side=bed.width*.095,x=bed.x+bed.width+3,y=bed.y+bed.depth-side-i*side*1.2;return{name,box:[x,y,x+side,y+side]}});
 function buttonDecal(name){const off=!!sign.off[name],hot=lit===name&&!off,on=!!sign.on[name],dark=document.documentElement.dataset.theme==='dark',key=[off,hot,on,dark].join(),at='button-'+name;if(decals[at]?.key===key)return decals[at];const art=name==='lock'&&on?'lock':PLATE_BUTTONS.find(b=>b[0]===name)[2];const c=document.createElement('canvas'),g=c.getContext('2d');c.width=c.height=128;g.lineCap=g.lineJoin='round';g.beginPath();g.roundRect(5,5,118,118,14);g.globalAlpha=off?.38:1;g.fillStyle=hot?name==='remove'?'#d0403c':'#009688':on?'rgba(0,150,136,.35)':'rgba(120,120,128,.28)';g.fill();g.strokeStyle=hot?'#ffffff':on?dark?'#1fbfae':'#00796b':dark?'#b4b4bb':'#55555c';g.lineWidth=4;g.stroke();g.translate(22,22);g.scale(3.5,3.5);g.lineWidth=1.5;g.stroke(new Path2D(ICONS[art]));return keepDecal(at,key,c)}
 const signBox=()=>{if(!sign)return null;const d=decalOf('title',sign.title,true),y=bed.y+bed.depth+2;return[bed.x,y,bed.x+d.w,y+d.d,d]};
 function paintSign(mvp){if(!sign)return;const n=decalOf('number',sign.number,false),x=bed.x+bed.width+3;gl.useProgram(decal.p);gl.uniformMatrix4fv(decal.u.mvp,false,mvp);gl.uniform1i(decal.u.art,0);gl.activeTexture(gl.TEXTURE0);gl.bindVertexArray(decalArray);gl.bindBuffer(gl.ARRAY_BUFFER,decalBuffer);gl.depthMask(false);
  for(const [x0,y0,x1,y1,d] of [signBox(),[x,bed.y,x+n.w,bed.y+n.d,n],...buttonBoxes().map(b=>[...b.box,buttonDecal(b.name)])]){gl.bindTexture(gl.TEXTURE_2D,d.texture);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([x0,y0,0,0,1,x1,y0,0,1,1,x1,y1,0,1,0,x0,y0,0,0,1,x1,y1,0,1,0,x0,y1,0,0,0]),gl.DYNAMIC_DRAW);gl.drawArrays(gl.TRIANGLES,0,6)}gl.depthMask(true);gl.bindVertexArray(null)}
 /** What is under the pointer beside the plate: 'sign', a button's name or null. */
 const beside=e=>{const p=sign&&onPlane(e,[0,0,0],[0,0,1]),on=b=>p[0]>=b[0]&&p[0]<=b[2]&&p[1]>=b[1]&&p[1]<=b[3];return!p?null:on(signBox())?'sign':buttonBoxes().find(b=>on(b.box))?.name||null};
 const mat=(a,b)=>{const o=new Float32Array(16);for(let c=0;c<4;c++)for(let r=0;r<4;r++)o[c*4+r]=a[r]*b[c*4]+a[4+r]*b[c*4+1]+a[8+r]*b[c*4+2]+a[12+r]*b[c*4+3];return o};
 function lens(){const c=Math.cos(camera.pitch),eye=[camera.target[0]+camera.distance*c*Math.sin(camera.yaw),camera.target[1]-camera.distance*c*Math.cos(camera.yaw),camera.target[2]+camera.distance*Math.sin(camera.pitch)],back=unit(sub(eye,camera.target)),right=[Math.cos(camera.yaw),Math.sin(camera.yaw),0],up=cross(back,right);
  const aspect=canvas.clientWidth/Math.max(1,canvas.clientHeight),f=1/Math.tan(.35),near=Math.max(1,camera.distance/60),far=camera.distance*4+1500;
  const look=new Float32Array([right[0],up[0],back[0],0,right[1],up[1],back[1],0,right[2],up[2],back[2],0,-dotp(right,eye),-dotp(up,eye),-dotp(back,eye),1]),lensing=new Float32Array([f/aspect,0,0,0,0,f,0,0,2*api.shift/Math.max(1,canvas.clientWidth),0,(far+near)/(near-far),-1,0,0,2*far*near/(near-far),0]);return{eye,right,up,back,f,aspect,mvp:mat(lensing,look)}}
 const sketch=(points,color,kind=gl.LINES)=>{gl.bindVertexArray(sketchArray);gl.bindBuffer(gl.ARRAY_BUFFER,sketchBuffer);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(points),gl.DYNAMIC_DRAW);gl.uniform4f(lines.u.color,...color);gl.drawArrays(kind,0,points.length/3)};
 const corners=(x0,y0,z0,x1,y1,z1)=>[[x0,y0,z0],[x1,y0,z0],[x1,y1,z0],[x0,y1,z0],[x0,y0,z1],[x1,y0,z1],[x1,y1,z1],[x0,y1,z1]],EDGES=[0,1,1,2,2,3,3,0,4,5,5,6,6,7,7,4,0,4,1,5,2,6,3,7],FACES=[0,2,1,0,3,2,4,5,6,4,6,7,0,1,5,0,5,4,1,2,6,1,6,5,2,3,7,2,7,6,3,0,4,3,4,7];
 const turned=(p,m)=>[0,1,2].map(c=>p[0]*m[0][c]+p[1]*m[1][c]+p[2]*m[2][c]);
 const boxes=new Map();
 function boxOfPart(item,index){const g=geometry.get(item.id),part=g&&[...g.parts,...g.extras].find(p=>p.index===index);if(!part)return null;const key=JSON.stringify([item.n,index,item.matrix,item.offset]),known=boxes.get(key);if(known?.part===part)return known.box;const low=[1e9,1e9,1e9],high=[-1e9,-1e9,-1e9],{v}=part,m=item.matrix;for(let i=0;i<v.length;i+=3)for(let c=0;c<3;c++){const x=v[i]*m[0][c]+v[i+1]*m[1][c]+v[i+2]*m[2][c]+item.offset[c];if(x<low[c])low[c]=x;if(x>high[c])high[c]=x}if(boxes.size>50)boxes.clear();boxes.set(key,{part,box:[low,high]});return[low,high]}
 /** Where a part is drawn: with its model, or where a handle has it right now, turned or scaled about its middle. */
 function frameOf(item,index){const s=api.partShift;if(!s||s.n!==item.n||s.index!==index)return item;if(!s.matrix)return{matrix:item.matrix,offset:item.offset.map((v,i)=>v+s.d[i])};const b=boxOfPart(item,index),mid=b[0].map((v,i)=>(v+b[1][i])/2),off=turned(sub(item.offset,mid),s.matrix);return{matrix:item.matrix.map(r=>turned(r,s.matrix)),offset:mid.map((v,i)=>v+off[i]+s.d[i])}}
 // Handles: thick lines, and small solid shapes that keep their size on the screen and are never hidden by a model.
 const coarse=matchMedia('(pointer:coarse)'),gripSize=()=>coarse.matches?18:12;let lit3=null;
 const scaleAt=l=>p=>Math.max(1,-dotp(sub(p,l.eye),l.back))*2/(l.f*Math.max(1,canvas.clientHeight));
 function thick(points,px,dash,l){const out=[],size=scaleAt(l),one=(a,b)=>{const m=a.map((v,i)=>(v+b[i])/2),k=size(m)*px/2,s=unit(cross(sub(b,a),sub(m,l.eye))).map(v=>v*k),p=a.map((v,i)=>v-s[i]),q=b.map((v,i)=>v-s[i]),r=b.map((v,i)=>v+s[i]),t=a.map((v,i)=>v+s[i]);out.push(...p,...q,...r,...p,...r,...t)};
  for(let i=0;i+1<points.length;i+=2){const a=points[i],b=points[i+1];if(!dash){one(a,b);continue}const long=Math.hypot(...sub(b,a)),n=Math.max(1,Math.min(150,Math.round(long/(dash*size(a.map((v,k)=>(v+b[k])/2)))))),at=t=>a.map((v,k)=>v+(b[k]-v)*t);for(let k=0;k<n;k+=2)one(at(k/n),at(Math.min(1,(k+1)/n)))}return out}
 const around=d=>{const u=unit(cross(d,Math.abs(d[2])<.9?[0,0,1]:[1,0,0]));return[u,cross(d,u)]};
 function cone(out,base,d,r,long){const[u,v]=around(d),tip=base.map((c,i)=>c+d[i]*long),rim=i=>{const t=i*Math.PI/10;return base.map((c,k)=>c+r*(Math.cos(t)*u[k]+Math.sin(t)*v[k]))};for(let i=0;i<20;i++)out.push(...rim(i),...rim(i+1),...tip,...rim(i+1),...rim(i),...base)}
 function cube(out,at,s,x,y,z){const k=corners(-1,-1,-1,1,1,1).map(c=>at.map((v,i)=>v+(x[i]*c[0]+y[i]*c[1]+z[i]*c[2])*s/2));for(const i of FACES)out.push(...k[i])}
 function shapeOf(g,l){const out=[],s=gripSize()*scaleAt(l)(g.at);if(g.kind==='arrow')cone(out,g.at,g.dir,s*.55,s*1.6);else if(g.kind==='twist'){const[u,v]=around(g.dir);cube(out,g.at,s*.85,g.dir,u,v);for(const k of[1,-1])cone(out,g.at.map((c,i)=>c+g.dir[i]*k*s*.7),g.dir.map(c=>c*k),s*.45,s*1.5)}else cube(out,g.at,g.reach?Math.min(s,Math.max(s*.55,g.reach*.35)):s,...g.axes);return out}
 function drawGrips(g,mvp,l){
  gl.disable(gl.DEPTH_TEST);gl.useProgram(lines.p);gl.uniformMatrix4fv(lines.u.mvp,false,mvp);const ink=(id,c)=>lit3===id?c.map(v=>v+(1-v)*.45):c;
  for(const r of g.rings)sketch(thick(r.points.slice(1).flatMap((p,i)=>[r.points[i],p]),lit3===r.id?2.6:1.7,0,l),[...ink(r.id,r.ink),1],gl.TRIANGLES);for(const r of g.lines)sketch(thick(r.points,r.px||1.9,r.dash,l),[...r.ink,1],gl.TRIANGLES);
  gl.clear(gl.DEPTH_BUFFER_BIT);gl.enable(gl.DEPTH_TEST);gl.useProgram(solid.p);gl.uniformMatrix4fv(solid.u.mvp,false,mvp);gl.uniform3f(solid.u.eye,...l.eye);gl.uniformMatrix3fv(solid.u.turn,false,[1,0,0,0,1,0,0,0,1]);gl.uniform3f(solid.u.offset,0,0,0);gl.uniform4f(solid.u.tint,0,0,0,0);gl.uniform4f(solid.u.clip,0,0,0,1);gl.uniform4f(solid.u.halves,0,0,0,1e9);gl.bindVertexArray(sketchArray);
  for(const k of g.grips){const pts=shapeOf(k,l);gl.bindBuffer(gl.ARRAY_BUFFER,sketchBuffer);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(pts),gl.DYNAMIC_DRAW);gl.uniform3f(solid.u.color,...ink(k.id,k.ink));gl.drawArrays(gl.TRIANGLES,0,pts.length/3)}
 }
 /** The handle under the pointer, or the ring it belongs to. */
 function pickGrip(e){
  const g=api.mode==='model'?api.grips?.():null;if(!g)return null;const touch=e.pointerType==='touch',size=scaleAt(lens()),x=e.clientX,y=e.clientY,from=(a,b)=>{const p=api.screen(...a),q=api.screen(...b),dx=q[0]-p[0],dy=q[1]-p[1],k=clamp(((x-p[0])*dx+(y-p[1])*dy)/(dx*dx+dy*dy||1),0,1);return Math.hypot(x-p[0]-dx*k,y-p[1]-dy*k)};let best=touch?24:12,found=null;
  for(const k of g.grips){const s=gripSize()*size(k.at),to=t=>k.at.map((v,i)=>v+k.dir[i]*s*t),d=k.kind==='arrow'?from(k.at,to(1.6)):k.kind==='twist'?from(to(-2.1),to(2.1)):from(k.at,k.at);if(d<best){best=d;found=k}}if(found)return found;
  best=touch?13:6;for(const r of g.rings)for(let i=1;i<r.points.length;i++){const d=from(r.points[i-1],r.points[i]);if(d<best){best=d;found={...g.grips.find(k=>k.id===r.id),at:r.points[i]}}}return found}
 const fans=new WeakMap(),fanOf=p=>{if(p.faces)return p.faces;let f=fans.get(p.points);if(!f){f=[];for(let i=1;i+1<p.points.length;i++)f.push(...p.points[0],...p.points[i],...p.points[i+1]);fans.set(p.points,f)}return f};
 function drawPatches(list){gl.useProgram(lines.p);gl.depthMask(false);for(const p of list){const f=fanOf(p),a=p.hot?.78:.5;sketch(f.map((v,i)=>v+p.at[i%3]),p.hot?[.85,1,.97,a]:[.96,.93,.93,a],gl.TRIANGLES)}gl.depthMask(true)}
 /** The lay-on-face patch under the pointer, if no model is in front of it. */
 api.pickPatch=e=>{const list=api.patches?.()||[];if(!list.length)return null;const{eye,ray}=rayAt(e),hit=pick(e);let best=(hit?.t??Infinity)+.5,found=null;for(const p of list){if(!p.points)continue;const k=dotp(ray,p.normal);if(Math.abs(k)<.02)continue;const o=sub(eye,p.at),t=dotp(sub(p.points[0],o),p.normal)/k;if(t<=0||t>=best)continue;const q=o.map((v,i)=>v+ray[i]*t);let side=0;if(p.points.every((a,i)=>{const b=p.points[(i+1)%p.points.length],s=dotp(cross(sub(b,a),sub(q,a)),p.normal);if(Math.abs(s)<1e-9)return true;if(!side)side=Math.sign(s);return Math.sign(s)===side})){best=t;found=p}}return found};
 const tintOf=(item,chosen)=>api.bare?[0,0,0,0]:item.state==='out'?[.9,.15,.12,.6]:chosen&&api.tool!=='paint'?[1,1,1,.14]:item.state==='touch'&&api.tool!=='paint'?[.95,.7,.1,.35]:[0,0,0,0];
 function paint(){frame=0;const ratio=Math.min(2,window.devicePixelRatio||1),w=Math.round(canvas.clientWidth*ratio),h=Math.round(canvas.clientHeight*ratio);if(!w||!h)return;if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h}
  const dark=document.documentElement.dataset.theme==='dark',{eye,mvp}=lens();gl.viewport(0,0,w,h);gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);gl.enable(gl.DEPTH_TEST);gl.enable(gl.BLEND);gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
  const tone=dark?[1,1,1]:[.1,.13,.2];if(!api.bare){gl.useProgram(lines.p);gl.uniformMatrix4fv(lines.u.mvp,false,mvp);gl.depthMask(false);
  if(sign){const solidity=eye[2]<0?.35:1,ink=(c,a=1)=>[...rgb(c).map(v=>v*a),a];sketch(bedParts[0],ink(dark?'#323238':'#d2d2d4',solidity),gl.TRIANGLES);sketch(bedParts[1],ink(dark?'#43434a':'#bfc0c3'));sketch(bedParts[2],ink(dark?'#5c5c66':'#9fa1a6'))}
  else{sketch(bedParts[0],[...tone,dark?.09:.08],gl.TRIANGLES);sketch(bedParts[1],[...tone,dark?.14:.1]);sketch(bedParts[2],[...tone,dark?.4:.3])}
  if(bedParts[3].length)sketch(bedParts[3],[.9,.25,.2,.18],gl.TRIANGLES);gl.depthMask(true);paintSign(mvp)}
  if(api.mode==='layers'&&paths){gl.useProgram(beads.p);gl.uniformMatrix4fv(beads.u.mvp,false,mvp);gl.uniform3f(beads.u.eye,...eye);gl.uniform1f(beads.u.shift,paths.offset);const feature=api.colorBy==='feature';gl.uniform1i(beads.u.byFeature,feature?1:0);gl.uniform1i(beads.u.hidden,feature?api.hidden:0);const table=(feature?[...FEATURE_COLORS,...Array(32).fill(NEUTRAL)].slice(0,32):paths.colors).flatMap(rgb);gl.uniform3fv(beads.u.table,table);
   const count=api.limit-api.first,step=moving?Math.max(1,Math.ceil(count/350000)):1,from=api.first*16;gl.bindVertexArray(pathArray);gl.bindBuffer(gl.ARRAY_BUFFER,pathBuffer);gl.vertexAttribPointer(1,4,gl.UNSIGNED_SHORT,false,16*step,from);gl.vertexAttribPointer(2,4,gl.UNSIGNED_SHORT,false,16*step,from+8);gl.drawArraysInstanced(gl.TRIANGLES,0,18,Math.floor(count/step));gl.bindVertexArray(null);return}
  gl.useProgram(solid.p);gl.uniformMatrix4fv(solid.u.mvp,false,mvp);gl.uniform3f(solid.u.eye,...eye);
  const clipOf=item=>!api.bare&&api.clip?.n===item.n?api.clip.at:[0,0,0,1],half=api.bare?null:api.halves?.(),halvesOf=item=>half?.n===item.n?half.at:[0,0,0,0],lift=(item,index)=>!api.bare&&api.part?.n===item.n&&api.part.index===index?[.25,.8,.72,.35]:null;
  const skinFor=item=>api.live?.n===item.n&&!(api.bare&&api.live.colors)?api.live.skin:item.skin;for(const item of placed){if(skinFor(item))continue;gl.uniformMatrix3fv(solid.u.turn,false,item.matrix.flat());gl.uniform3f(solid.u.offset,...item.offset);const chosen=api.selected.has(item.n);gl.uniform4f(solid.u.clip,...clipOf(item));gl.uniform4f(solid.u.halves,...halvesOf(item));for(const part of geometry.get(item.id)?.parts||[]){const at=frameOf(item,part.index);gl.uniform4f(solid.u.tint,...lift(item,part.index)||tintOf(item,chosen));gl.uniformMatrix3fv(solid.u.turn,false,at.matrix.flat());gl.uniform3f(solid.u.offset,...at.offset);gl.bindVertexArray(part.vao);for(const [color,start,count] of part.groups){gl.uniform3f(solid.u.color,...rgb(api.colorOf(item.as?.[color]??color)));gl.drawElements(gl.TRIANGLES,count,gl.UNSIGNED_INT,start*4)}}}
  if(placed.some(skinFor)){gl.useProgram(painted.p);gl.uniformMatrix4fv(painted.u.mvp,false,mvp);gl.uniform3f(painted.u.eye,...eye);for(const item of placed){const skin=skinFor(item);if(!skin)continue;const marks=skin===api.live?.skin?api.live.colors:null,shown=id=>rgb(api.colorOf(item.as?.[id]??id)),table=[];for(let i=0;i<64;i++)table.push(...marks?rgb(marks[i]||marks[0]):shown(i));
    gl.uniform3fv(painted.u.table,table);gl.uniformMatrix3fv(painted.u.turn,false,item.matrix.flat());gl.uniform3f(painted.u.offset,...item.offset);gl.uniform4f(painted.u.clip,...clipOf(item));gl.uniform4f(painted.u.halves,...halvesOf(item));for(const p of skin.parts){const at=frameOf(item,p.index);gl.uniform4f(painted.u.tint,...lift(item,p.index)||tintOf(item,api.selected.has(item.n)));gl.uniformMatrix3fv(painted.u.turn,false,at.matrix.flat());gl.uniform3f(painted.u.offset,...at.offset);gl.uniform3f(painted.u.own,...marks?rgb(marks[0]):shown(p.own));gl.uniform2f(painted.u.slope,marks&&api.slope!=null?api.slope:-2,p.turned);for(const m of [p.whole,p.split])if(m.count){gl.bindVertexArray(m.vao);gl.drawArrays(gl.TRIANGLES,0,m.count)}}}}
  if(api.bare){gl.bindVertexArray(null);return}
  // Negative parts, modifiers and support shapes are see-through.
  if(placed.some(i=>geometry.get(i.id)?.extras.length)){gl.useProgram(ghost.p);gl.uniformMatrix4fv(ghost.u.mvp,false,mvp);gl.uniform3f(ghost.u.eye,...eye);gl.depthMask(false);for(const item of placed)for(const part of geometry.get(item.id)?.extras||[]){const on=api.part?.n===item.n&&api.part.index===part.index;const at=frameOf(item,part.index);gl.uniformMatrix3fv(ghost.u.turn,false,at.matrix.flat());gl.uniform3f(ghost.u.offset,...at.offset);
   const look=alpha=>{gl.uniform4f(ghost.u.color,...rgb(PART_COLORS[part.type]||NEUTRAL),alpha);gl.bindVertexArray(part.vao);gl.drawElements(gl.TRIANGLES,part.f.length,gl.UNSIGNED_INT,0)};gl.disable(gl.DEPTH_TEST);look(on?.22:.12);gl.enable(gl.DEPTH_TEST);look(on?.5:.3)}gl.depthMask(true)}
  if(api.tool==='paint'&&api.glow)drawGlow(mvp,eye,w,h);
  gl.useProgram(lines.p);gl.uniformMatrix4fv(lines.u.mvp,false,mvp);const mark=dark?[1,1,1,.85]:[.06,.32,.73,.9];
  for(const item of placed)if(api.selected.has(item.n)){const {w:a,d:b,h:c}=item.f,k=corners(item.x-a/2-.5,item.y-b/2-.5,item.z||0,item.x+a/2+.5,item.y+b/2+.5,c+.5+(item.z||0)),out=[];for(let i=0;i<24;i+=2){const p=k[EDGES[i]],q=k[EDGES[i+1]];for(const [s,e] of [[p,q],[q,p]])out.push(...s,...s.map((v,n)=>v+(e[n]-v)*.22))}sketch(out,mark)}
  if(tower){const k=corners(tower.x,tower.y,0,tower.x+tower.w,tower.y+tower.d,tower.h),on=api.selected.has(TOWER),color=tower.state==='out'?[.9,.2,.15]:tower.state==='touch'?[.95,.7,.1]:[.1,.62,.5];gl.depthMask(false);sketch(FACES.flatMap(i=>k[i]),[...color,on?.5:.32],gl.TRIANGLES);gl.depthMask(true);sketch(EDGES.flatMap(i=>k[i]),on?mark:[...color,.9])}
  if(api.tool==='paint'&&api.cursor?.r){const{at,normal,r,ball}=api.cursor,u=unit(cross(normal,Math.abs(normal[2])<.9?[0,0,1]:[1,0,0])),v=cross(normal,u),round=(a,b,r)=>{const out=[];for(let i=0;i<48;i++)for(const k of[i,i+1]){const t=k*Math.PI/24;out.push(...at.map((c,n)=>c+r*(Math.cos(t)*a[n]+Math.sin(t)*b[n])))}return out};
   gl.disable(gl.DEPTH_TEST);sketch(round(u,v,r*1.012+.05),[0,0,0,.8]);sketch(round(u,v,r),[1,1,1,.95]);if(ball){sketch(round([1,0,0],[0,1,0],r),[.6,.6,.6,.6]);sketch(round(u,v,r),[1,1,1,.95])}gl.enable(gl.DEPTH_TEST)}
  const more=api.overlay?.();if(more){gl.depthMask(false);for(const[pts,c]of more.faces||[])sketch(pts,c,gl.TRIANGLES);for(const[pts,c,hidden]of more.lines||[]){if(hidden){gl.disable(gl.DEPTH_TEST);sketch(pts,c.map(v=>v*hidden));gl.enable(gl.DEPTH_TEST)}sketch(pts,c)}
   gl.disable(gl.DEPTH_TEST);const l=lens();for(const[p,c,px]of more.dots||[])for(const[grow,ink]of[[1.35,[0,0,0,.7]],[1,c]]){const r=px*grow*api.perPixel(p),fan=[];for(let i=0;i<20;i++)for(const k of[null,i,i+1])fan.push(...p.map((v,n)=>k==null?v:v+r*(Math.cos(k*Math.PI/10)*l.right[n]+Math.sin(k*Math.PI/10)*l.up[n])));sketch(fan,ink,gl.TRIANGLES)}gl.enable(gl.DEPTH_TEST);gl.depthMask(true)}
  const sides=api.patches?.();if(sides?.length)drawPatches(sides);const g=api.grips?.();if(g)drawGrips(g,mvp,lens());
  gl.bindVertexArray(null)}
 /** The models alone, as a small PNG. */
 api.picture=(px=360)=>{if(!placed.length||!canvas.clientWidth||!canvas.clientHeight)return null;const kept={...camera,target:[...camera.target]},shift=api.shift,x0=Math.min(...placed.map(p=>p.x-p.f.w/2)),x1=Math.max(...placed.map(p=>p.x+p.f.w/2)),y0=Math.min(...placed.map(p=>p.y-p.f.d/2)),y1=Math.max(...placed.map(p=>p.y+p.f.d/2)),h=Math.max(...placed.map(p=>p.f.h)),side=Math.min(canvas.clientWidth,canvas.clientHeight);
  Object.assign(camera,{yaw:-.5,pitch:.6,target:[(x0+x1)/2,(y0+y1)/2,h/2],distance:Math.hypot(x1-x0,y1-y0,h)/2*3.1*canvas.clientHeight/side});api.shift=0;api.bare=true;const live=api.live;try{paint();const out=document.createElement('canvas'),size=Math.min(canvas.width,canvas.height);out.width=out.height=px;out.getContext('2d').drawImage(canvas,(canvas.width-size)/2,(canvas.height-size)/2,size,size,0,0,px,px);return out.toDataURL('image/png').split(',')[1]}finally{Object.assign(camera,kept);api.shift=shift;api.bare=false;api.live=live;api.draw()}};
 api.draw=()=>{if(!frame)frame=requestAnimationFrame(paint)};
 api.clear=()=>{geometry=new Map();placed=[];tower=null;paths=null;api.mode='model';gl.bindBuffer(gl.ARRAY_BUFFER,pathBuffer);gl.bufferData(gl.ARRAY_BUFFER,1,gl.STATIC_DRAW);api.draw()};
 api.look=name=>{const angle={fit:[-.5,.75],top:[0,1.55],front:[0,.12],right:[Math.PI/2,.12]}[name];camera.yaw=angle[0];camera.pitch=angle[1];camera.target=[bed.x+bed.width/2,bed.y+bed.depth/2,name==='fit'||name==='top'?api.lift:api.side];const wide=canvas.clientWidth/Math.max(1,canvas.clientHeight);camera.distance=Math.max(bed.width,bed.depth)*(name==='top'?Math.max(1.72,1.6/wide):Math.max(1.84,2.25/wide));api.draw()};
 api.parts=id=>geometry.get(id)?.parts||[];
 /** Turn the camera to a point. */
 api.focus=p=>{for(let i=0;i<3;i++)camera.target[i]=p[i];api.draw()};
 /** Millimetres that one pixel covers at a point. */
 api.perPixel=p=>{const l=lens();return Math.max(1,-dotp(sub(p,l.eye),l.back))*2/(l.f*Math.max(1,canvas.clientHeight))};
 api.pick=e=>{const hit=pick(e);return hit&&hit.n!==TOWER?hit:null};api.onPlane=(e,point,normal)=>onPlane(e,point,normal);
 /** Where a part of a placed model is: [low corner, high corner] on the plate. */
 api.partBox=(n,index)=>{const item=placed.find(p=>p.n===n),box=item&&boxOfPart(item,index),s=api.partShift;if(!box||s?.n!==n||s.index!==index)return box||null;const d=s.d,k=[0,1,2].map(c=>s.matrix&&s.matrix.every((r,i)=>r.every((v,j)=>i===j||!v))?s.matrix[c][c]:1);return[box[0].map((v,c)=>(v+box[1][c])/2-(box[1][c]-v)/2*k[c]+d[c]),box[1].map((v,c)=>(v+box[0][c])/2+(v-box[0][c])/2*k[c]+d[c])]};
 api.setScene=(newBed,items,newTower,newSign=null)=>{bed=newBed;sign=newSign;if(makeBed())api.look('fit');placed=items.map(i=>{const f=foot(i.id,i.matrix);return{...i,f,offset:[i.x-f.mid[0],i.y-f.mid[1],(i.z||0)-f.low]}});tower=newTower;api.draw()};
 api.loadPaths=(data,header,colors)=>{gl.bindBuffer(gl.ARRAY_BUFFER,pathBuffer);gl.bufferData(gl.ARRAY_BUFFER,data,gl.STATIC_DRAW);paths={offset:header.offset,colors};const sums=new Float64Array(256);let all=0;for(let i=0;i<data.length;i+=8){const v=Math.hypot(data[i+2]-data[i],data[i+3]-data[i+1])*data[i+5]*data[i+6];sums[data[i+7]&255]+=v;all+=v}api.shares=[...sums].map(v=>v/(all||1));api.hidden=0;api.draw()};
 function rayAt(e){const r=canvas.getBoundingClientRect(),l=lens(),sx=((e.clientX-r.left+api.shift)/r.width*2-1)*l.aspect/l.f,sy=(1-(e.clientY-r.top)/r.height*2)/l.f;return{eye:l.eye,ray:unit([0,1,2].map(i=>l.right[i]*sx+l.up[i]*sy-l.back[i])),l,r}}
 const slab=(eye,ray,low,high)=>{let a=0,b=Infinity;for(let i=0;i<3;i++){if(Math.abs(ray[i])<1e-9){if(eye[i]<low[i]||eye[i]>high[i])return null;continue}let s=(low[i]-eye[i])/ray[i],t=(high[i]-eye[i])/ray[i];if(s>t)[s,t]=[t,s];a=Math.max(a,s);b=Math.min(b,t);if(a>b)return null}return a};
 function pick(e,triangles=true){const {eye,ray}=rayAt(e);let best=null;
  for(const item of placed){const {w,d,h}=item.f;if(slab(eye,ray,[item.x-w/2,item.y-d/2,item.z||0],[item.x+w/2,item.y+d/2,h+(item.z||0)])==null)continue;const m=item.matrix,det=dotp(m[0],cross(m[1],m[2])),inv=[cross(m[1],m[2]),cross(m[2],m[0]),cross(m[0],m[1])].map(c=>c.map(v=>v/det)),back=p=>inv.map(row=>dotp(p,row)),origin=back(sub(eye,item.offset)),q=back(ray);
   for(const {v,f,index} of geometry.get(item.id)?.parts||[])for(let i=0;i<f.length;i+=3){const a=f[i]*3,b=f[i+1]*3,c=f[i+2]*3,ax=v[a],ay=v[a+1],az=v[a+2],e1x=v[b]-ax,e1y=v[b+1]-ay,e1z=v[b+2]-az,e2x=v[c]-ax,e2y=v[c+1]-ay,e2z=v[c+2]-az,px=q[1]*e2z-q[2]*e2y,py=q[2]*e2x-q[0]*e2z,pz=q[0]*e2y-q[1]*e2x,k=e1x*px+e1y*py+e1z*pz;if(Math.abs(k)<1e-12)continue;const tx=origin[0]-ax,ty=origin[1]-ay,tz=origin[2]-az,u=(tx*px+ty*py+tz*pz)/k;if(u<0||u>1)continue;const qx=ty*e1z-tz*e1y,qy=tz*e1x-tx*e1z,qz=tx*e1y-ty*e1x,s=(q[0]*qx+q[1]*qy+q[2]*qz)/k;if(s<0||u+s>1)continue;const t=(e2x*qx+e2y*qy+e2z*qz)/k;if(t>0&&(!best||t<best.t))best={t,n:item.n,part:index,tri:[[ax,ay,az],[v[b],v[b+1],v[b+2]],[v[c],v[c+1],v[c+2]]],normal:[e1y*e2z-e1z*e2y,e1z*e2x-e1x*e2z,e1x*e2y-e1y*e2x]}}}
  if(tower){const t=slab(eye,ray,[tower.x,tower.y,0],[tower.x+tower.w,tower.y+tower.d,tower.h]);if(t!=null&&(!best||t<best.t))best={t,n:TOWER}}
  if(best)best.point=eye.map((v,i)=>v+ray[i]*best.t);return best}
 const onPlane=(e,point,normal)=>{const {eye,ray}=rayAt(e),k=dotp(ray,normal);if(Math.abs(k)<.02)return null;const t=dotp(sub(point,eye),normal)/k;return t>0&&t<8000?eye.map((v,i)=>v+ray[i]*t):null};
 const pointers=new Map();let travelled=0,hold=null,down=null;
 const settle=()=>{moving=true;clearTimeout(settling);settling=setTimeout(()=>{moving=false;api.draw()},180);api.draw()};
 canvas.addEventListener('pointerdown',e=>{canvas.focus({preventScroll:true});try{canvas.setPointerCapture(e.pointerId)}catch{}pointers.set(e.pointerId,[e.clientX,e.clientY]);travelled=0;down=null;if(pointers.size>1){if(hold?.kind==='paint')api.on.paintEnd(false);else if(hold?.kind==='grip')api.on.gripUp();else if(hold?.moved)api.on.drop?.();hold=null;return}if(api.mode!=='model'||e.button&&!(e.button===2&&api.marks))return;
  if(api.tool==='paint'){if(e.ctrlKey||e.metaKey)return;const n=pick(e)?.n;if(n!=null&&n!==TOWER&&api.on.paintDown(e,n))hold={kind:'paint'};return}
  const g=e.button?null:pickGrip(e);if(g&&api.on.gripDown(e,g)){lit3=g.id;hold={kind:'grip'};api.draw();return}
  if(api.clicks){down={hit:api.pick(e),tool:true};return}
  const hit=pick(e);down={hit,beside:hit?null:beside(e),more:e.ctrlKey||e.metaKey||e.shiftKey};if(!hit||api.tool==='lay'||down.more)return;
  if(e.pointerType==='touch'&&!api.on.isSelected(hit.n))return;if(!api.on.isSelected(hit.n)){api.on.select(hit.n,false);down.picked=true}const p=onPlane(e,[0,0,Math.min(hit.point[2],bed.height)],[0,0,1]);if(p)hold={kind:'move',from:p,z:hit.point[2],start:api.on.grab()}});
 canvas.addEventListener('pointermove',e=>{const old=pointers.get(e.pointerId);if(!old&&api.mode==='model'&&api.tool==='paint'){api.on.paintMove(e);return}const a=old?null:pickGrip(e)?.id??null;if(!old&&a!==lit3){lit3=a;api.draw()}if(!old&&api.mode==='model'&&api.clicks){canvas.style.cursor=a?'grab':'';if(a==null)api.on.toolMove(e);return}if(!old&&api.mode==='model'&&api.tool==='lay'&&api.on.layMove){canvas.style.cursor=api.on.layMove(e,api.pick(e))?'pointer':'';return}if(!old){const near=api.mode==='model'&&a==null?beside(e):null,over=near&&(near!=='sign'&&!pick(e)||near==='sign'&&!api.tool)?near:null,mark=over==='sign'?null:over;if(mark!==lit){lit=mark;canvas.title=hintOf(mark);api.draw()}const shape=a!=null?'grab':over?'pointer':'';if(canvas.style.cursor!==shape)canvas.style.cursor=shape;return}
  const dx=e.clientX-old[0],dy=e.clientY-old[1],before=[...pointers.values()].map(p=>[...p]);pointers.set(e.pointerId,[e.clientX,e.clientY]);travelled+=Math.abs(dx)+Math.abs(dy);
  if(hold?.kind==='paint'){api.on.paintMove(e);return}if(hold?.kind==='grip'){if(travelled>=3)api.on.gripMove(e);return}
  if(hold){if(travelled<4&&!hold.moved)return;hold.moved=true;if(hold.kind==='move'){const p=onPlane(e,[0,0,hold.z],[0,0,1]);if(p)api.on.drag(hold.start,p[0]-hold.from[0],p[1]-hold.from[1])}return}
  const pan=(x,y)=>{const l=lens(),k=camera.distance/canvas.clientHeight*2/l.f;for(let i=0;i<3;i++)camera.target[i]+=(-l.right[i]*x+l.up[i]*y)*k;camera.target[2]=clamp(camera.target[2],-20,bed.height)};
  if(pointers.size>1){const now=[...pointers.values()],gap=p=>Math.hypot(p[0][0]-p[1][0],p[0][1]-p[1][1]);camera.distance=clamp(camera.distance*gap(before)/Math.max(1,gap(now)),15,2500);pan(dx/2,dy/2)}
  else if(e.buttons&(api.tool==='paint'&&!api.marks&&api.mode==='model'?4:6)||e.shiftKey)pan(dx,dy);else{camera.yaw-=dx*.008;camera.pitch=clamp(camera.pitch+dy*.008,-.6,1.55)}settle()});
 for(const name of ['pointerup','pointercancel'])canvas.addEventListener(name,e=>{pointers.delete(e.pointerId);const was=hold;hold=null;if(was?.kind==='paint'){api.on.paintEnd(name==='pointerup');return}if(was?.kind==='grip'){api.on.gripUp();return}if(api.tool==='paint'&&api.mode==='model')return;if(was?.moved){api.on.drop();return}if(name==='pointercancel'||travelled>=6||pointers.size||api.mode!=='model')return;
  if(e.button===2){api.on.menu(pick(e)?.n??null,e.clientX,e.clientY);return}if(e.button||!down)return;if(down.tool){api.on.toolClick(e,down.hit);return}if(api.tool==='lay'&&api.on.lay(e,down.hit&&down.hit.n!==TOWER?down.hit:null))return;if(down.beside&&down.beside!=='sign'){api.on.plate(down.beside);return}if(api.tool==='lay')return;if(down.beside){api.on.sign();return}if(!down.picked)api.on.select(down.hit?.n??null,down.more)});
 canvas.addEventListener('pointerleave',()=>{if(lit3&&!hold){lit3=null;api.draw()}if(lit){lit=null;canvas.title='';api.draw()}if(api.tool==='paint')api.on.paintLeave()});
 canvas.addEventListener('dblclick',e=>{if(api.mode!=='model'||api.tool==='paint'||api.clicks||pickGrip(e))return;const hit=api.pick(e);if(hit)api.on.pickPart(hit.n,hit.part)});
 // Windows sends contextmenu after the button is released, when our own menu (or a panel, after panning) is already under the pointer.
 let rightFrom=false;document.addEventListener('pointerdown',e=>{rightFrom=e.button===2&&e.target===canvas},true);
 document.addEventListener('contextmenu',e=>{if(rightFrom||e.target===canvas||e.target.closest?.('#slMenu'))e.preventDefault();rightFrom=false},true);canvas.addEventListener('wheel',e=>{e.preventDefault();if(e.ctrlKey&&api.tool==='paint'&&api.mode==='model'&&api.on.paintWheel){api.on.paintWheel(e);return}camera.distance=clamp(camera.distance*Math.exp(e.deltaY*(e.deltaMode?.03:.0011)),15,2500);settle()},{passive:false});
 api.screen=(x,y,z)=>{const m=lens().mvp,r=canvas.getBoundingClientRect(),w=m[3]*x+m[7]*y+m[11]*z+m[15];return[r.left+((m[0]*x+m[4]*y+m[8]*z+m[12])/w+1)/2*r.width,r.top+(1-(m[1]*x+m[5]*y+m[9]*z+m[13])/w)/2*r.height]};
 return api;
}
window.createModelViewer=createViewer; // the Tools page shows its models the same way
// Lets automated checks read the plate without guessing pixels.
window.slicerState=()=>({part:partAt,cut,stamp,gauge,editing,model,ui,mode,tool,scope,selected:[...selected],trouble:[...trouble],screen:view?.screen,place:view?.placeOf,grips:view&&grips(),patches:view?patches():[],brush,glow:view?.glow,painting:session&&{n:session.n,ready:!session.opening,rows:session.rows,gaps:session.gaps?.found},colors:model&&options?usedColors():[],fresh:fresh(),busy:busyJob});
// The router may already have run before this file loaded; otherwise it opens the page once printers are known.
if(location.hash.startsWith('#slice')&&printerList.length)showSlicer();
})();
