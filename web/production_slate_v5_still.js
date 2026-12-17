// 015-D: display the first temporary still on this node only (frontend #25455).
import { api } from "../../scripts/api.js";

const views = new WeakMap();
const target = "ProductionSlateV5Preview001";
const connected = (node, name) =>
    node.inputs?.some(i => i.name === name && i.link != null);
const allowed = node => connected(node, "image") &&
    !connected(node, "video");

export function attachStill(node) {
    if (node.comfyClass !== target) return;
    if (views.has(node)) return views.get(node).widget;
    const panel = document.createElement("div");
    Object.assign(panel.style, { width: "100%", boxSizing: "border-box",
        textAlign: "center", color: "#ddd", fontSize: "12px", lineHeight: "22px",
        display: "flex", flexDirection: "column", height: "100%",
        overflow: "hidden" });
    const size = () => view.height;
    const view = { height: 22, version: 0, installed: false };
    const widget = node.addDOMWidget("production_slate_v5_still", "custom", panel, {
        serialize: false, hideOnZoom: false,
        getMinHeight: size, getHeight: size,
    });
    widget.serialize = false;
    widget.hidden = true;
    const redraw = () => requestAnimationFrame(() => {
        if (view.removed || node.flags?.collapsed) return;
        const height = node.computeSize?.()?.[1];
        if (Number.isFinite(height) && height > 0 && !node.videoContainer &&
            !node.widgets?.some(w => !w.hidden && ["audioUI", "video-preview"].includes(w.name))) {
            node.setSize([node.size[0], height]);
        }
        node.setDirtyCanvas?.(true, true);
    });
    // Keep the compact initial framing. Above the normal 400-unit node
    // width the portrait allowance grows too. Extra vertical space is flexible.
    const measure = () => {
        const width = Math.max(1, node.size[0] - 24);
        const limit = Math.max(320, node.size[0] * 0.8);
        const px = Math.max(1, Math.round(Math.min(limit, width * view.ratio)));
        view.height = px + 22;
        view.img.style.flexBasis = px + "px";
        panel.style.minHeight = view.height + "px";
        view.width = node.size[0];
    };
    view.resize = () => {
        if (view.pending || !view.ratio || widget.hidden || view.removed) return;
        view.pending = true;
        requestAnimationFrame(() => {
            view.pending = false;
            if (!view.ratio || widget.hidden || view.removed || node.flags?.collapsed ||
                node.size[0] === view.width) return;
            const old = view.height;
            measure();
            const fit = node.computeSize?.()?.[1];
            // Follow the width when compact, leaving extra user height intact.
            if (Number.isFinite(fit) && fit > 0 && !node.videoContainer &&
                (fit > node.size[1] || node.size[1] <= fit - view.height + old + 2)) {
                if (fit !== node.size[1]) node.setSize([node.size[0], fit]);
            }
            node.setDirtyCanvas?.(true, true);
        });
    };
    view.clear = () => {
        view.observer?.disconnect();
        view.ratio = 0;
        panel.style.minHeight = "";
        ++view.version;
        if (view.img) {
            view.img.onload = view.img.onerror = null;
            view.img.removeAttribute("src");
            view.img = null;
        }
        if (widget.hidden) return;
        panel.replaceChildren();
        widget.hidden = true;
        redraw();
    };
    view.show = info => {
        view.clear();
        if (!allowed(node) || !info?.filename || view.removed) return;
        const version = view.version;
        const img = view.img = document.createElement("img");
        const caption = document.createElement("div");
        img.onload = () => {
            if (view.version !== version || !allowed(node)) return;
            const w = img.naturalWidth, h = img.naturalHeight;
            if (!w || !h) return;
            view.ratio = h / w;
            measure();
            Object.assign(img.style, { width: "100%", minHeight: "0", height: "0",
                flexGrow: "1", flexShrink: "1", display: "block", objectFit: "contain", borderRadius: "5px" });
            caption.style.flex = "0 0 22px";
            if (typeof ResizeObserver !== "undefined") {
                view.observer ??= new ResizeObserver(view.resize);
                view.observer.observe(panel);
            }
            caption.textContent = w + " × " + h;
            panel.replaceChildren(img, caption);
            widget.hidden = false;
            redraw();
        };
        img.onerror = () => {
            if (view.version !== version || !allowed(node)) return;
            view.height = 22;
            caption.textContent = "Image preview unavailable";
            panel.replaceChildren(caption);
            widget.hidden = false;
            redraw();
        };
        const params = new URLSearchParams({filename: info.filename,
            subfolder: info.subfolder ?? "", type: "temp"});
        img.src = api.apiURL("/view?" + params);
    };
    view.widget = widget;
    views.set(node, view);
    return widget;
}

export function installStill(node) {
    const view = views.get(node);
    if (!view || view.installed) return;
    view.installed = true;
    const resized = node.onResize;
    node.onResize = function(...args) {
        const result = resized?.apply(this, args);
        view.resize();
        return result;
    };
    const executed = node.onExecuted;
    node.onExecuted = function(output, ...args) {
        const result = executed?.call(this, output, ...args);
        view.show(output?.ps_v5_still?.[0]);
        return result;
    };
    const changed = node.onConnectionsChange;
    node.onConnectionsChange = function(...args) {
        const result = changed?.apply(this, args);
        const [side, index, linked] = args;
        const name = this.inputs?.[index]?.name;
        if (side === 1 && ((name === "image" && !linked) ||
            (linked && name === "video"))) view.clear();
        return result;
    };
    const removed = node.onRemoved;
    node.onRemoved = function(...args) {
        view.removed = true;
        view.clear();
        return removed?.apply(this, args);
    };
    const added = node.onAdded;
    node.onAdded = function(...args) {
        view.removed = false;
        view.installed = true;
        return added?.apply(this, args);
    };
}
