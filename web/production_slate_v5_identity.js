// Production Slate V5.0 — Build 018-B: one-time starting width for new nodes.
import { app } from "../../scripts/app.js";

const initialised = new WeakSet();
let configuring = false;

app.registerExtension({
    name: "ProductionSlate.V5Dev.Identity",
    beforeConfigureGraph() { configuring = true; },
    afterConfigureGraph() { configuring = false; },
    nodeCreated(node) {
        if (node.comfyClass !== "ProductionSlateV5Preview001") return;
        node.color = "#352447";
        node.bgcolor = "#241A30";
        if (initialised.has(node)) return;
        initialised.add(node);
        // Leave saved sizes, collapsed nodes and later manual resizing alone.
        if (configuring || app.configuringGraph || node.flags?.collapsed) return;
        const height = node.size?.[1];
        if (Number.isFinite(height) && height > 0 && node.size[0] !== 400) {
            node.setSize?.([400, height]);
        }
    },
});
