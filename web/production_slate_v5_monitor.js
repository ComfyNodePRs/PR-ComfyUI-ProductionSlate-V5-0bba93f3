import { knownSampler, stepTiming, estimate } from "./production_slate_v5_eta.js";
// Build 018-J: session-only progress for queued root workflows.
// One executing prompt at a time on the local server.
import { guidance } from "./production_slate_v5_guidance.js";
import { app } from "../../scripts/app.js";
import { api } from "../../scripts/api.js";

const NODE_TYPE = "ProductionSlateV5Preview001";
const COMPACT = 26, PROGRESS = 46, SAMPLING = 78;
const controllers = new WeakMap();
let active = null;
let timer = null;

function elapsedText(ms) {
    const total = Math.max(0, Math.floor(ms / 1000));
    const h = Math.floor(total / 3600);
    const m = String(Math.floor(total / 60) % 60).padStart(2, "0");
    const s = String(total % 60).padStart(2, "0");
    return h ? `${h}:${m}:${s}` : `${m}:${s}`;
}

const hints = new WeakMap();

export function attachLatentHint(node) {
    if (node.comfyClass !== NODE_TYPE) return;
    if (hints.has(node)) return hints.get(node).widget;
    const message = document.createElement("div");
    Object.assign(message.style, {
        width: "100%", boxSizing: "border-box", padding: "0 8px",
        textAlign: "center", fontWeight: "600", fontSize: "13px", lineHeight: "20px", whiteSpace: "nowrap",
        overflow: "hidden", textOverflow: "ellipsis",
    });
    const widget = node.addDOMWidget("production_slate_v5_hint", "custom", message, {
        serialize: false, hideOnZoom: false,
        getMinHeight: () => 20, getMaxHeight: () => 20, getHeight: () => 20,
    });
    widget.serialize = false;
    widget.hidden = true;
    hints.set(node, {widget, message});
    controllers.get(node)?.refreshHint();
    return widget;
}

export function attachMonitor(node) {
    if (node.comfyClass !== NODE_TYPE) return;
    if (controllers.has(node)) return controllers.get(node).widget;
    let height = COMPACT;
    const panel = document.createElement("div");
    Object.assign(panel.style, {
        width: "100%", height: `${height}px`, boxSizing: "border-box",
        display: "flex", flexDirection: "column", justifyContent: "center",
        gap: "2px", padding: "3px 8px", overflow: "hidden",
        color: "#faf8ff", fontSize: "16px", lineHeight: "20px",
    });
    const row = document.createElement("div");
    Object.assign(row.style, { display: "flex", justifyContent: "space-between", gap: "6px", fontWeight: "600", whiteSpace: "nowrap" });
    const status = document.createElement("span");
    const clock = document.createElement("span");
    clock.style.fontVariantNumeric = "tabular-nums";
    row.append(status, clock);
    // Explicit track and fill keep the same contrast across browser themes.
    const bar = document.createElement("div");
    bar.setAttribute("role", "progressbar");
    bar.setAttribute("aria-label", "Generation progress");
    Object.assign(bar.style, { flex: "1 1 0%", minWidth: "0", height: "12px",
        background: "#131820", borderRadius: "4px", overflow: "hidden",
        outline: "1px solid #686074" });
    const fill = document.createElement("div");
    Object.assign(fill.style, { height: "100%", width: "0%", background: "#56e78e" });
    bar.append(fill);
    const steps = document.createElement("div");
    Object.assign(steps.style, { flex: "0 0 auto", fontSize: "14px", lineHeight: "18px", fontWeight: "600", fontVariantNumeric: "tabular-nums", textAlign: "right", whiteSpace: "nowrap" });
    const progressRow = document.createElement("div");
    Object.assign(progressRow.style, { display: "flex", alignItems: "center", gap: "8px", minHeight: "18px" });
    progressRow.append(bar, steps);
    const etaRow = document.createElement("div");
    Object.assign(etaRow.style,{display:"none",alignItems:"baseline",gap:"6px",fontSize:"13px",
        lineHeight:"26px",fontWeight:"600",fontVariantNumeric:"tabular-nums",whiteSpace:"nowrap"});
    const title = document.createElement("span");
    title.textContent = "ETA";
    etaRow.title = "Estimated finish of this sampling pass in local 24-hour time. Excludes later passes, decoding and saving.";
    title.style.color = "#dfd3e9";
    const end = document.createElement("span");
    const confidence = document.createElement("span");
    Object.assign(confidence.style,{marginLeft:"auto",minWidth:"0",overflow:"hidden",textOverflow:"ellipsis"});
    const remaining = document.createElement("span");
    const unit = document.createElement("span");
    for (const time of [end, remaining]) {
        Object.assign(time.style,{fontWeight:"700",flexShrink:"0"});
    }
    etaRow.append(title,end,confidence,remaining,unit);
    panel.append(row, progressRow, etaRow);
    function fit(next) {
        if (height === next) return;
        const delta = next-height;
        height = next;
        panel.style.height = height+"px";
        // Update at transitions only. Never call setSize on the timer ticks.
        if (!node.flags?.collapsed && node.size && node.computeSize && node.setSize) {
            const [width, current] = node.size;
            const minimum = node.computeSize()?.[1];
            if (Number.isFinite(minimum) && minimum>0 && Number.isFinite(current)) {
                const target = Math.max(minimum,current+delta);
                if (target !== current) node.setSize([width,target]);
            }
        }
        node.setDirtyCanvas?.(true,true);
    }
    const widget = node.addDOMWidget("production_slate_v5_monitor", "custom", panel, {
        serialize: false, hideOnZoom: false,
        getMinHeight: () => height, getMaxHeight: () => height,
        getHeight: () => height,
    });
    const state = { node, widget, status: "READY", started: null, elapsed: 0, value: null, max: null, terminal: false };
    state.refreshHint = () => {
        let hint;
        try { hint = guidance(node); } catch { hint = null; }
        if (state.saved?.key !== hint?.key) state.saved = null;
        const line = state.saved ?? hint;
        const view = hints.get(node);
        if (!view) return;
        const { widget: hintWidget, message } = view;
        if (hintWidget.hidden !== !line) {
            hintWidget.hidden = !line;
            node.setDirtyCanvas?.(true, true);
        }
        const text = line?.text ?? "";
        if (message.textContent === text) return;
        message.textContent = message.title = text;
        message.style.color = line?.warn ? "#ffc04d" : state.saved ? "#78efaa" : "#89d8ff";
    };
    state.render = () => {
        state.refreshHint();
        status.textContent = state.status;
        clock.textContent = elapsedText(state.started === null ? state.elapsed : Date.now() - state.started);
        const hasProgress = state.value !== null && state.max > 0;
        const percent = hasProgress ? Math.min(100, Math.max(0, Math.round(100 * state.value / state.max))) : 0;
        fill.style.width = percent + "%";
        bar.setAttribute("aria-valuenow", String(percent));
        const forecast = hasProgress && state.pass ? estimate(state.pass,performance.now(),Date.now()) : null;
        progressRow.style.display = hasProgress ? "flex" : "none";
        etaRow.style.display = forecast ? "flex" : "none";
        fill.style.background = forecast?.color ?? "#bec4cf";
        if (forecast) {
            etaRow.style.color = forecast.color;
            end.textContent = forecast.clock;
            const countdown = forecast.left ? elapsedText(Math.ceil(forecast.left/1000)*1000) : "";
            const width = node.size?.[0] ?? 340;
            const short = width < 315;
            const size = width < 270 ? "14px" : short ? "16px" : width < 350 ? "18px" : "20px";
            end.style.fontSize = remaining.style.fontSize = size;
            confidence.style.fontSize = short ? "11px" : "13px";
            confidence.textContent = forecast.label + (countdown ? " ·" : "");
            remaining.textContent = countdown.length === 7 ? "0" + countdown : countdown;
            remaining.style.display = countdown ? "" : "none";
            unit.textContent = countdown && !short ? "left" : "";
            unit.style.display = unit.textContent ? "" : "none";
        } else {
            end.textContent = confidence.textContent = remaining.textContent = unit.textContent = "";
        }
        fit(forecast ? SAMPLING : hasProgress ? PROGRESS : COMPACT);
        steps.textContent = hasProgress ? `${state.value} / ${state.max}   ${percent}%` : "\u00a0";
    };
    controllers.set(node, state);
    state.render();
    return widget;
}

function stop(state, status) {
    if (state.terminal) return;
    state.elapsed = state.started === null ? state.elapsed : Date.now() - state.started;
    state.started = null;
    state.status = status;
    state.value = state.max = null;
    state.pass = null;
    state.terminal = true;
    state.render();
}
function finish(status) {
    if (!active) return;
    for (const state of active.states) stop(state, status);
    active = null;
    if (timer !== null) clearInterval(timer);
    timer = null;
}
function matches(detail) {
    if (!active) return false;
    const id = detail?.prompt_id;
    return id == null || String(id) === active.id;
}
function on(name, fn) { api.addEventListener(name, event => fn(event.detail)); }
function nodeId(detail) {
    return detail && typeof detail === "object" ? detail.display_node ?? detail.node : detail;
}

// Store only scalar run information and sampler timing, never a hidden tab's
// widgets or graph. ComfyUI may reuse the same graph while rebuilding every node.
const latest = new Map();
const workflowStore = () => app.extensionManager?.workflow;
const root = () => app.rootGraph ?? app.graph;
const workflowId = wf => wf?.activeState?.id ?? wf?.initialState?.id;
const fallbackKeys = new WeakMap();
function keyOf(wf) {
    if (wf?.instanceId != null) return wf.instanceId;
    const owner = wf ?? root();
    if (!owner) return null;
    if (!fallbackKeys.has(owner)) fallbackKeys.set(owner,Symbol());
    return fallbackKeys.get(owner);
}
const visibleKey = () => keyOf(workflowStore()?.activeWorkflow);

function ownerOf(detail) {
    const store = workflowStore();
    const current = store?.activeWorkflow;
    const stamp = detail.workflow_id;
    if (!stamp) {
        // No reliable way to distinguish identical node IDs across open tabs.
        if (store?.openWorkflows?.length > 1) return null;
        return {key:visibleKey(), visible:true};
    }
    const candidates = new Map();
    for (const wf of [...(store?.openWorkflows ?? []),current]) {
        if (wf && String(workflowId(wf)) === String(stamp)) candidates.set(keyOf(wf), wf);
    }
    if (candidates.size > 1) return null; // Duplicate workflow IDs are ambiguous.
    if (!candidates.size) {
        if (String(root()?.id) !== String(stamp)) return null;
        return {key:visibleKey(), visible:true};
    }
    const [key,wf] = candidates.entries().next().value;
    return {key,visible:key===visibleKey(),wf};
}

function paint(record, node) {
    const view = controllers.get(node);
    if (!view || node.comfyClass !== NODE_TYPE) return;
    const {status,started,elapsed,value,max,pass,saved,terminal} = record;
    Object.assign(view,{status,started,elapsed,value,max,pass,saved,terminal});
    view.render();
}
function showRecord(record) {
    if (record.owner !== visibleKey()) return;
    const graph = root();
    const node = graph?.getNodeById?.(record.nodeId) ??
        graph?._nodes?.find(n => String(n.id) === String(record.nodeId));
    if (node) paint(record,node);
}

on("execution_start", detail => {
    if (detail?.prompt_id == null || active?.id === String(detail.prompt_id)) return;
    finish("UNKNOWN");
    const owner = ownerOf(detail);
    if (!owner || owner.key == null) return;
    const nodes = owner.visible ? root()?._nodes :
        (owner.wf?.activeState ?? owner.wf?.initialState)?.nodes;
    if (!Array.isArray(nodes)) return;
    const states = [];
    const types = new Map();
    const started = Date.now();
    for (const node of nodes) {
        const type = node.comfyClass ?? node.type;
        types.set(String(node.id),{type});
        if (type !== NODE_TYPE || node.mode === 2 || node.mode === 4) continue;
        let runKey;
        if (owner.visible) {
            try { runKey = guidance(node)?.key; } catch { runKey = null; }
        }
        states.push({owner:owner.key,nodeId:node.id,runKey,status:"PROCESSING",
            started,elapsed:0,value:null,max:null,pass:null,saved:null,terminal:false,
            render(){showRecord(this);}});
    }
    latest.delete(owner.key);
    if (!states.length) return;
    latest.set(owner.key,new Map(states.map(state=>[String(state.nodeId),state])));
    if (latest.size > 32) latest.delete(latest.keys().next().value);
    active = {id:String(detail.prompt_id),states,current:null,pass:null,
        graph:{getNodeById:id=>types.get(String(id))}};
    for (const state of states) state.render();
    timer = setInterval(() => active?.states.forEach(state => { if (!state.terminal) state.render(); }), 250);
});
on("executing", detail => {
    if (!matches(detail)) return;
    const id = nodeId(detail);
    if (id == null) { finish("NOT RUN"); return; }
    active.current = String(detail?.node ?? id);
    active.pass = null;
    for (const state of active.states) {
        if (state.terminal) continue;
        state.pass = null;
        state.status = String(id) === String(state.nodeId) ? "PREVIEWING" : "PROCESSING";
        state.value = state.max = null;
        state.render();
    }
});
on("progress", detail => {
    if (!matches(detail) || !detail) return;
    const value = Number(detail.value), max = Number(detail.max);
    if (!Number.isFinite(value) || !Number.isFinite(max) || max <= 0) return;
    const id = detail.node ?? active.current;
    const sampler = knownSampler(active.graph,id);
    active.pass = sampler ? stepTiming(active.pass,String(id),value,max,performance.now()) : null;
    for (const state of active.states) {
        if (state.terminal || state.status === "PREVIEWING") continue;
        Object.assign(state, { status: sampler ? "SAMPLING" : "PROCESSING", value, max, pass:active.pass });
        state.render();
    }
});
on("executed", detail => {
    if (!matches(detail)) return;
    for (const state of active.states) {
        if (String(nodeId(detail)) !== String(state.nodeId)) continue;
        const result = detail.output?.ps_v5_latent_result?.[0];
        if (result && state.runKey && state.status !== "CACHED") {
            const warn = !!result.warning;
            state.saved = { key: state.runKey, warn,
                text: (warn ? "⚠ " + result.warning + " · " : "") + "Saved " + result.format };
        }
        stop(state, "COMPLETE");
    }
});
on("execution_cached", detail => {
    if (!matches(detail)) return;
    const ids = new Set((detail?.nodes ?? []).map(String));
    for (const state of active.states) if (ids.has(String(state.nodeId))) stop(state, "CACHED");
});
on("execution_success", detail => { if (matches(detail)) finish("NOT RUN"); });
on("execution_error", detail => { if (matches(detail)) finish("ERROR"); });
on("execution_interrupted", detail => { if (matches(detail)) finish("INTERRUPTED"); });
on("reconnecting", () => finish("UNKNOWN"));


// A background job may have completed while its view did not exist.
// Repaint once per newly constructed view, including terminal results.
const displayed = new WeakMap();
setInterval(() => {
    if (document.hidden) return;
    const records = latest.get(visibleKey());
    for (const node of root()?._nodes ?? []) {
        const view = controllers.get(node);
        if (!view) continue;
        const record = records?.get(String(node.id));
        if (record && displayed.get(node) !== record) {
            paint(record,node);
            displayed.set(node,record);
        } else view.refreshHint();
    }
}, 750);
