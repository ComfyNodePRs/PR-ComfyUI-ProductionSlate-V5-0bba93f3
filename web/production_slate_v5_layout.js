import { attachAudioPlot, installAudioPlot } from "./production_slate_v5_audio_plot.js";
// Build 008-G: declare frontend-only widgets in construction order.
// Keep widget order fixed after construction. Fit on reload and after media transitions.
import { attachStill, installStill } from "./production_slate_v5_still.js";
import { installVideoCleanup } from "./production_slate_v5_video_cleanup.js";
import { app } from "../../scripts/app.js";
import { attachBrowseButton } from "./production_slate_v5_browse_button.js";
import { attachMonitor, attachLatentHint } from "./production_slate_v5_monitor.js";
import { registerAudioWidget, installAudioVisibility } from "./production_slate_v5_audio_widget.js";

const TARGET = "ProductionSlateV5Preview001";
const PLOT = "PS_V5_AUDIO_PLOT";
const STILL = "PS_V5_STILL";
const BROWSE = "PS_V5_BROWSE_BUTTON";
const HINT = "PS_V5_LATENT_HINT";
const MONITOR = "PS_V5_PROGRESS_MONITOR";
const installed = new WeakSet();
// Hide only our own unlinked control. Keep its value and serialisation position.
const hiddenStills = new WeakSet();
function syncFrameStills(node) {
    const field = node.widgets?.find(w => w.name === "frame_stills");
    if (!field) return;
    const linked = name => node.inputs?.some(i => i.name === name && i.link != null);
    const hide = linked("image") && !linked("video") && !linked("frame_stills");
    if (hide && !field.hidden) {
        hiddenStills.add(field);
        field.hidden = true;
    } else if (!hide && hiddenStills.delete(field)) {
        field.hidden = false;
    } else return;
    node.setDirtyCanvas?.(true, true);
}

// Some widget constructors omit the schema's socketless option. Keep the
// native editor and remove only a redundant, unconnected input by name.
const localFields = new Set(["production_code", "scene", "shot", "suffix"]);
function localEditors(node) {
    if (node.comfyClass !== TARGET) return;
    for (let i = (node.inputs?.length ?? 0) - 1; i >= 0; i--) {
        const input = node.inputs[i];
        if (!localFields.has(input.name) || input.link != null) continue;
        const editor = node.widgets?.find(w => w.name === input.name);
        if (!editor) continue;
        (editor.options ??= {}).socketless = true;
        node.removeInput?.(i);
    }
}

function installVisibility(node) {
    localEditors(node);
    installAudioVisibility(node);
    installVideoCleanup(node);
    installStill(node);
    installAudioPlot(node);
    if (node.comfyClass !== TARGET) return;
    syncFrameStills(node);
    if (installed.has(node)) return;
    installed.add(node);
    // A restored or dynamically recreated slot can still receive a drop even
    // when the widget is socketless. Veto it before LiteGraph writes the link.
    const previousConnect = node.onConnectInput;
    node.onConnectInput = function(index, ...args) {
        const slot = this.inputs?.[index];
        if (localFields.has(slot?.name) || localFields.has(slot?.widget?.name)) return false;
        return previousConnect ? previousConnect.call(this, index, ...args) : true;
    };
    // The last cable event may arrive before the earlier preview has cleared.
    // Wait for the native and custom widget handlers, then check actual visibility.
    const previous = node.onConnectionsChange;
    let revision = 0;
    node.onConnectionsChange = function(...args) {
        const result = previous?.apply(this, args);
        const [side, index, linked] = args;
        if (side === 1) syncFrameStills(this);
        if (side !== 1 || !["video", "image", "audio"].includes(this.inputs?.[index]?.name)) return result;
        const ticket = ++revision;
        if (linked !== false || !this.graph) return result;
        const graph = this.graph;
        const [width, height] = this.size;
        requestAnimationFrame(() => requestAnimationFrame(() => {
            if (ticket !== revision || this.graph !== graph || graph.getNodeById(this.id) !== this ||
                this.flags?.collapsed || this.size[0] !== width || this.size[1] !== height ||
                this.inputs?.[index]?.link != null || hasPreview(this)) return;
            const fit = this.computeSize?.()?.[1];
            if (!Number.isFinite(fit) || fit <= 0 || height - fit < 32) return;
            this.setSize([width, fit]);
            this.setDirtyCanvas?.(true, true);
        }));
        return result;
    };
}
function hasPreview(node) {
    return node.videoContainer || node.imgs?.length || node.images?.length ||
            node.widgets?.some(w => !w.hidden && ["video-preview", "audioUI", "production_slate_v5_audio_plot",
                "production_slate_v5_still", "$$canvas-image-preview",
                "$$comfy_animation_preview"].includes(w.name));
}
// Saved workflows may keep the height of a player without restoring the player.
// Restrict this heuristic to large gaps on connected visual media nodes.
function fitReloadedSlate(node) {
    if (node.comfyClass !== TARGET || node.flags?.collapsed) return;
    const graph = node.graph;
    const [width, height] = node.size;
    if (!graph || !Number.isFinite(width) || !Number.isFinite(height)) return;
    requestAnimationFrame(() => requestAnimationFrame(() => {
        if (node.graph !== graph || graph.getNodeById(node.id) !== node ||
            node.flags?.collapsed || node.size[0] !== width || node.size[1] !== height) return;
        if (!node.inputs?.some(i => ["video","image","audio"].includes(i.name) && i.link != null)) return;
        if (hasPreview(node)) return;
        const fit = node.computeSize?.()?.[1];
        if (!Number.isFinite(fit) || fit <= 0 || height - fit < 96) return;
        node.setSize([width, fit]);
        node.setDirtyCanvas?.(true, true);
    }));
}

app.registerExtension({
    name: "ProductionSlate.V5Dev.Layout",
    getCustomWidgets() {
        return {
            [PLOT](node) { return { widget: attachAudioPlot(node) }; },
            [STILL](node) { return { widget: attachStill(node) }; },
            [HINT](node) { return { widget: attachLatentHint(node) }; },
            [BROWSE](node) { return { widget: attachBrowseButton(node) }; },
            [MONITOR](node) { return { widget: attachMonitor(node) }; },
        };
    },
    beforeRegisterNodeDef(nodeType, nodeData) {
        if (nodeType.prototype.comfyClass !== TARGET) return;
        const input = (nodeData.input ??= {});
        input.required ??= {};
        // Insert display-only controls before construction. Keep value fields in order.
        function insertAfter(anchor, name, type) {
            const entries = Object.entries(input.required);
            if (input.required[name]) return;
            const index = entries.findIndex(([key]) => key === anchor);
            entries.splice(index < 0 ? entries.length : index + 1, 0, [name, [type, {}]]);
            input.required = Object.fromEntries(entries);
            const order = nodeData.input_order?.required;
            if (Array.isArray(order) && order.includes(anchor) && !order.includes(name)) {
                order.splice(order.indexOf(anchor) + 1, 0, name);
            }
        }
        insertAfter("production_name", "Browse", BROWSE);
        insertAfter("latent_format", "production_slate_v5_hint", HINT);
        const fields = input.required;
        fields.production_slate_v5_monitor ??= [MONITOR, {}];
        fields.production_slate_v5_audio_plot ??= [PLOT, {}];
        registerAudioWidget(fields);
        fields.production_slate_v5_still ??= [STILL, {}];
    },
    nodeCreated: installVisibility,
    loadedGraphNode(node) {
        installVisibility(node);
        fitReloadedSlate(node);
    },
});
