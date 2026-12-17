// 013-B: forget only this Slate's temporary preview on a real VIDEO disconnect.
import { app } from "../../scripts/app.js";

const installed = new WeakSet();
const hasVideo = node => node.inputs?.some(i => i.name === "video" && i.link != null);
const ownsPreview = output => output?.images?.some?.(item =>
    item?.type === "temp" && /^production_slate_v5_preview_[0-9a-f]{32}\.mp4$/i.test(item.filename));

export function installVideoCleanup(node) {
    if (node.comfyClass !== "ProductionSlateV5Preview001" || installed.has(node)) return;
    installed.add(node);
    let revision = 0;
    const previous = node.onConnectionsChange;
    node.onConnectionsChange = function (...args) {
        const result = previous?.apply(this, args);
        const [side, index, connected] = args;
        if (side !== 1 || this.inputs?.[index]?.name !== "video") return result;
        const ticket = ++revision;
        if (connected !== false) return result;
        const graph = this.graph;
        const current = () => ticket === revision && graph && this.graph === graph &&
            graph === (app.rootGraph ?? app.graph) && graph.getNodeById(this.id) === this &&
            !hasVideo(this);
        // A cable replacement can send remove/add in the same frame.
        requestAnimationFrame(() => {
            if (!current()) return;
            const output = app.nodeOutputs?.[this.id];
            const widget = this.widgets?.find(w => w.name === "video-preview");
            if (!ownsPreview(output) && !widget && !this.videoContainer) return;
            if (ownsPreview(output)) {
                const {images, animated, ...rest} = output;
                if (Object.keys(rest).length) app.nodeOutputs[this.id] = rest;
                else delete app.nodeOutputs[this.id];
            }
            const container = this.videoContainer ?? widget?.element;
            for (const video of container?.querySelectorAll?.("video") ?? []) {
                video.pause();
                video.removeAttribute("src");
                video.load();
            }
            if (widget) this.removeWidget(widget);
            this.videoContainer = undefined;
            if (this.previewMediaType === "video") this.previewMediaType = undefined;
            if (ownsPreview({images: this.images})) {
                this.images = undefined;
                this.animatedImages = false;
            }
            this.setDirtyCanvas?.(true, true);
            requestAnimationFrame(() => {
                if (!current() || this.flags?.collapsed || this.videoContainer ||
                    ownsPreview(app.nodeOutputs?.[this.id])) return;
                const height = this.computeSize?.()?.[1];
                if (Number.isFinite(height) && height > 0 && height < this.size[1]) {
                    this.setSize([this.size[0], height]);
                    this.setDirtyCanvas?.(true, true);
                }
            });
        });
        return result;
    };
}
