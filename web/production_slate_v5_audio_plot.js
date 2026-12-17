// 016-A. The native audioUI element is the sole clock and playback source.
import { api } from "../../scripts/api.js";
const views = new WeakMap();
const HEIGHT = 228;
const preference = "ProductionSlate.V5.audioView";
function element(parent, tag, styles = {}, text = "") {
    const el = document.createElement(tag);
    Object.assign(el.style, styles);
    if (text) el.textContent = text;
    parent?.append(el);
    return el;
}
function timestamp(t) {
    const cs = Math.round(t * 100);
    const pad = n => String(n).padStart(2, "0");
    return pad(Math.floor(cs / 6000)) + ":" + pad(Math.floor(cs / 100) % 60) + "." + pad(cs % 100);
}
export function attachAudioPlot(node) {
    if (views.has(node)) return views.get(node).widget;
    const panel = element(null, "div", {width:"100%", boxSizing:"border-box", padding:"3px 6px",
        color:"#eee", font:"12px system-ui", userSelect:"none", overflow:"hidden"});
    const widget = node.addDOMWidget("production_slate_v5_audio_plot", "custom", panel, {
        serialize:false, hideOnZoom:false, getHeight:()=>HEIGHT, getMinHeight:()=>HEIGHT, getMaxHeight:()=>HEIGHT
    });
    widget.serialize = false;
    widget.hidden = true;
    views.set(node, {widget,panel});
    return widget;
}
export function installAudioPlot(node) {
    const view = views.get(node);
    const original = node.widgets?.find(w=>w.name==="audioUI")?.element;
    if (!view || view.bound || original?.tagName !== "AUDIO") return;
    let player = original;
    view.bound = true;
    const {widget,panel} = view;
    const row = element(panel,"div",{display:"flex",gap:"4px"});
    const buttons = ["Spectrogram","Waveform","3×"].map((label,i)=>{
        const b = element(row,"button",{flex:i===2?"0 0 34px":"1 1 auto",minWidth:"0",
            font:"600 12px system-ui",border:"0",borderRadius:"5px",padding:"0 3px",height:"28px",
            cursor:"pointer",whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis"},label);
        b.type="button"; b.title=i===2?"Magnify time around the playhead":label;
        return b;
    });
    const rail = element(panel,"div",{position:"relative",height:"27px",marginTop:"3px"});
    const stamp = element(rail,"span",{position:"absolute",width:"78px",background:"#fff6df",color:"#20142d",
        borderRadius:"5px",textAlign:"center",font:"bold 13px/22px monospace"});
    const plot = element(panel,"div",{position:"relative",overflow:"hidden",height:"144px",
        background:"#100b20",cursor:"crosshair",touchAction:"none"});
    plot.tabIndex=0;
    plot.setAttribute("role","slider");
    plot.setAttribute("aria-label","Audio time in seconds");
    plot.setAttribute("aria-valuemin","0");
    plot.title="Click or drag to seek. Arrow keys move 0.01 s. Shift + arrow moves 0.10 s.";
    const pictures = [0,1].map(()=>element(plot,"img",{position:"absolute",height:"100%",maxWidth:"none",pointerEvents:"none"}));
    const cursor = element(plot,"div",{position:"absolute",height:"100%",width:"2px",
        background:"#fff6df",boxShadow:"0 0 3px black",pointerEvents:"none"});
    const ticks = element(panel,"div",{display:"flex",justifyContent:"space-between",
        font:"11px/19px monospace",color:"#e0d6ef"});
    const labels = Array.from({length:3},()=>element(ticks,"span"));
    let mode=0, scale=1, start=0, duration=0, raf=0, removed=false;
    try { mode=localStorage.getItem(preference)==="wave"?1:0; } catch {}
    function draw(){
        buttons.forEach((b,i)=>{
            const active = i===2 ? scale===3 : mode===i;
            b.style.background=active?"#704a95":"#3b3148";
            b.style.color=active?"white":"#ded2e8";
            b.setAttribute("aria-pressed",String(active));
        });
        pictures.forEach((img,i)=>{
            img.style.display=mode===i?"block":"none";
            img.style.width=scale*100+"%";
            img.style.left=duration ? -start/duration*scale*100+"%" : "0";
        });
        labels.forEach((el,i)=>el.textContent=timestamp(start+i*duration/(2*scale)));
    }
    function paint(){
        if (!duration || widget.hidden || removed) return;
        const t=Math.max(0,Math.min(duration,player.currentTime||0));
        const span=duration/scale;
        if (t<start || t>start+span+1e-6) {
            start=Math.max(0,Math.min(duration-span,t-span*.1)); draw();
        }
        const pos=(t-start)/span*100+"%";
        cursor.style.left="clamp(0px, calc("+pos+" - 1px), calc(100% - 2px))";
        stamp.style.left="clamp(0px, calc("+pos+" - 39px), calc(100% - 78px))";
        stamp.textContent=timestamp(t);
        plot.setAttribute("aria-valuenow",t.toFixed(2));
    }
    function tick(){
        raf=0; paint();
        if (!player.paused && !player.ended && !widget.hidden && !removed) raf=requestAnimationFrame(tick);
    }
    function track(){ if (!raf && !widget.hidden && !removed) tick(); }
    function seek(time){
        bindPlayer();
        if (!duration || player.readyState<1) return;
        player.currentTime=Math.max(0,Math.min(duration,time)); paint();
    }
    buttons.forEach((b,i)=>b.onclick=()=>{
        bindPlayer();
        if(i===2){
            scale=scale===1?3:1;
            const span=duration/scale;
            start=Math.max(0,Math.min(duration-span,(player.currentTime||0)-span/2));
        } else {
            mode=i;
            try { localStorage.setItem(preference,mode?"wave":"spec"); } catch {}
        }
        draw(); paint();
    });
    function pointer(e){
        const rect=plot.getBoundingClientRect();
        if(rect.width) seek(start+duration/scale*Math.max(0,Math.min(1,(e.clientX-rect.left)/rect.width)));
    }
    plot.onpointerdown=e=>{
        if(e.button!==0) return;
        plot.focus({preventScroll:true}); plot.setPointerCapture(e.pointerId); pointer(e);
    };
    plot.onpointermove=e=>{ if(plot.hasPointerCapture(e.pointerId)) pointer(e); };
    plot.onkeydown=e=>{
        bindPlayer();
        const step=e.shiftKey ? .1 : .01;
        const next={ArrowLeft:player.currentTime-step,ArrowRight:player.currentTime+step,Home:0,End:duration}[e.key];
        if(typeof next!=="number") return;
        e.preventDefault(); e.stopPropagation(); player.pause(); seek(next);
    };
    for(const type of ["pointerdown","pointermove","pointerup","click","dblclick"]) panel.addEventListener(type,e=>e.stopPropagation());
    // Vue renders a separate <audio>. Resolve it within this node only.
    const events = ["timeupdate","seeked","loadedmetadata","pause","ended"];
    let bound = false, watching = false;
    function unbind(){
        if (!bound) return;
        for(const type of events) player.removeEventListener(type,paint);
        player.removeEventListener("play",track);
        if (player !== original) player.parentElement?.classList.remove("ps-v5-player");
        bound=false;
    }
    function bindPlayer(){
        if (removed || widget.hidden) return;
        const root = panel.closest?.("[data-node-id]") ??
            document.querySelector?.('[data-node-id="'+CSS.escape(String(node.id))+'"]');
        const next = root?.querySelector('audio[data-testid="audio-preview"]') ?? original;
        if(bound && next===player)return;
        unbind();
        player=next;
        if (player !== original) player.parentElement?.classList.add("ps-v5-player");
        for(const type of events) player.addEventListener(type,paint);
        player.addEventListener("play",track);
        bound=true;
        track();
    }
    function mounted(e){
        if (e.target?.tagName==="AUDIO") bindPlayer();
    }
    function watch(enable){
        if(watching===enable)return;
        watching=enable;
        for(const type of ["play","loadedmetadata","seeking"]){
            if(enable)document.addEventListener?.(type,mounted,true);
            else document.removeEventListener?.(type,mounted,true);
        }
    }
    element(panel,"style",{},".ps-v5-player { margin-bottom: 10px; }");
    const allowed=()=>node.inputs?.some(i=>i.name==="audio" && i.link!=null) &&
        !node.inputs?.some(i=>["image","video"].includes(i.name) && i.link!=null);
    function layout(){
        requestAnimationFrame(()=>requestAnimationFrame(()=>{
            if(removed || node.flags?.collapsed || node.videoContainer ||
                node.widgets?.some(w=>!w.hidden && ["video-preview","production_slate_v5_still"].includes(w.name)))return;
            const h=node.computeSize?.()?.[1];
            if(Number.isFinite(h) && h>0 && node.size[1]!==h) node.setSize([node.size[0],h]);
            node.setDirtyCanvas?.(true,true);
        }));
    }
    function clear(){
        watch(false); unbind(); player=original;
        if(raf) cancelAnimationFrame(raf);
        raf=0; duration=0;
        if(widget.hidden)return;
        widget.hidden=true;
        pictures.forEach(img=>img.removeAttribute("src"));
        layout();
    }
    function show(data){
        if(!allowed() || removed || !data?.files?.length || !(data.duration>0)) return clear();
        duration=data.duration; scale=1; start=0;
        plot.setAttribute("aria-valuemax",String(duration));
        pictures.forEach((img,i)=>{
            img.alt=i?"Waveform":"Spectrogram";
            img.src=api.apiURL("/view?"+new URLSearchParams({filename:data.files[i],type:"temp",subfolder:""}));
        });
        widget.hidden=false;
        watch(true); bindPlayer(); requestAnimationFrame(bindPlayer);
        draw(); paint(); layout();
    }
    const executed=node.onExecuted;
    node.onExecuted=function(output,...args){
        const result=executed?.call(this,output,...args);
        show(output?.ps_v5_audio_plot?.[0]);
        return result;
    };
    const changed=node.onConnectionsChange;
    node.onConnectionsChange=function(...args){
        const result=changed?.apply(this,args);
        if(!allowed() || (args[0]===1 && this.inputs?.[args[1]]?.name==="audio" && args[2]===false))clear();
        return result;
    };
    const remove=node.onRemoved, add=node.onAdded;
    node.onRemoved=function(...args){removed=true;clear();return remove?.apply(this,args);};
    node.onAdded=function(...args){removed=false;return add?.apply(this,args);};
}
