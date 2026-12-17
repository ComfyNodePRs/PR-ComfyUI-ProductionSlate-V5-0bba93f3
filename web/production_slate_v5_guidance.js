// Only inspect the connected latent route. Predictions never set a widget.
export function guidance(node) {
    const input = node.inputs?.findIndex(i => i.name === "latent") ?? -1;
    if (input < 0 || node.inputs[input].link == null) return null;
    const mode = node.widgets?.find(w => w.name === "latent_format")?.value ?? "Auto Detect";
    let current = node, index = input, hint = "";
    const path = [mode];
    for (let depth = 0; depth < 12; depth++) {
        const link = current.getInputLink?.(index);
        const source = current.getInputNode?.(index);
        if (!source || !link) break;
        const type = source.comfyClass ?? source.type;
        path.push(source.id, type, link.origin_slot, link.id, source.mode);
        if (source.mode === 2 || source.mode === 4) break;
        if (type === "MiniMaxH3ImageToVideo") hint = "H3 Motion Context";
        if (type === "LTXVConcatAVLatent" && link.origin_slot === 0) hint = "AV Nested";
        if (["EmptyLatentImage", "EmptyLTXVLatentVideo"].includes(type) && link.origin_slot === 0) hint = "Standard";
        if (hint || !["SamplerCustomAdvanced", "SamplerCustom", "KSampler", "KSamplerAdvanced"].includes(type)) break;
        current = source;
        index = current.inputs?.findIndex(i => i.name === "latent_image") ?? -1;
        if (index < 0) break;
    }
    const auto = mode === "Auto Detect";
    const conflict = hint && !auto && !String(mode).includes(hint);
    const text = !hint ? "⚠ Latent unknown · check format" :
        conflict ? "⚠ Expected " + hint + " · check format" : "Likely " + hint + " · " + (auto ? "Auto" : "Manual");
    return {key: JSON.stringify(path), text, warn: !!conflict || !hint};
}
