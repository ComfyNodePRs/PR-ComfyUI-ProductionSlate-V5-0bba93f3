// 017-A. One estimator per active job. Measure only completed step intervals.
// Never infer a sampler from a display title, step count or elapsed job time.
const samplers = new Set(["KSampler", "KSamplerAdvanced", "SamplerCustom", "SamplerCustomAdvanced"]);
export function knownSampler(graph, id) {
    if (!graph || id == null) return false;
    const key = String(id);
    const node = graph.getNodeById?.(id) ?? graph._nodes?.find(n => String(n.id) === key);
    return samplers.has(node?.comfyClass ?? node?.type);
}

export function stepTiming(prev, id, value, max, now) {
    if (!Number.isInteger(value) || !Number.isInteger(max) || value < 0 || value >= max) return null;
    if (!prev || prev.id !== id || prev.max !== max || value < prev.value) {
        return {id, value, max, now, samples: []};
    }
    if (value === prev.value) return prev;
    const delta = now - prev.now;
    // Exclude both opening steps. Missing or batched events cannot prove consistency.
    const samples = prev.value >= 2 && value === prev.value + 1 && delta > 0
        ? [...prev.samples, delta].slice(-5) : [];
    return {id, value, max, now, samples};
}

export function estimate(pass, now, wall) {
    const {samples, value, max} = pass;
    const timing = {color:"#ff777c", label:"Timing steps…", clock:"—:—"};
    if (!samples.length) return timing;
    const mean = samples.reduce((a,b)=>a+b,0)/samples.length;
    const age = Math.max(0, now-pass.now);
    // Do not keep an old forecast on screen through a stall.
    if (age > Math.max(3*mean, mean+3000)) return {...timing,label:"Retiming…"};
    const consistent = samples.length >= 4 && samples.every(t=>Math.abs(t-mean) <= mean*.15);
    const stable = consistent && age <= Math.max(mean*1.35, mean+250);
    const left = Math.max(0, (max-value)*mean-age);
    if (!left) return {...timing,label:"Retiming…"};
    const end = new Date(Math.round((wall+left)/60000)*60000);
    const pad = v=>String(v).padStart(2,"0");
    return {color:stable?"#65ec9c":"#ffad50", label:stable?"Stable":"Estimate",
        clock:pad(end.getHours())+":"+pad(end.getMinutes()), left};
}
