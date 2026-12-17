// Production Slate V5.0 — Build 005. Widget values only; no DOM or layout hooks.
import { app } from "../../scripts/app.js";

const NODE_TYPE = "ProductionSlateV5Preview001";
const MODE_KEY = "production_slate_v5_code_mode";
const controllers = new WeakMap();
const connectorWords = new Set([
    "a", "an", "and", "as", "at", "by", "for", "in", "of", "on", "or", "the", "to",
]);

// Same deterministic algorithm as V4.5, including numeric tokens.
export function generateSuggestedCode(value, maxLength = 8) {
    const text = String(value ?? "").trim().replace(/\s+/g, " ");
    if (!text) return "";
    const cleaned = text.replace(/[^0-9A-Za-z]+/g, "").toUpperCase();
    if (cleaned && cleaned.length <= maxLength) return cleaned;
    let tokens = text.match(/[A-Za-z]+|\d+/g) || [];
    if (tokens.length && tokens[0].toLowerCase() === "the") tokens = tokens.slice(1);
    const parts = tokens.map(token => /^\d+$/.test(token) ? token : token[0].toUpperCase());
    let candidate = parts.join("");
    if (candidate.length <= maxLength) return candidate;
    candidate = parts.filter((part, i) => !connectorWords.has(tokens[i].toLowerCase())).join("");
    if (candidate.length <= maxLength) return candidate;
    const numericText = tokens.filter(t => /^\d+$/.test(t)).join("");
    const letters = parts.filter((part, i) => !/^\d+$/.test(tokens[i]) && !connectorWords.has(tokens[i].toLowerCase())).join("");
    if (numericText.length >= maxLength) return numericText.slice(0, maxLength);
    return (letters.slice(0, maxLength - numericText.length) + numericText).toUpperCase();
}

let configuring = false;
function attach(node) {
    if (node.comfyClass !== NODE_TYPE || controllers.has(node)) return;
    const name = node.widgets?.find(w => w.name === "production_name");
    const code = node.widgets?.find(w => w.name === "production_code");
    if (!name || !code) return;
    const originalName = name.callback;
    const originalCode = code.callback;
    let writing = false;
    const suggested = (value = name.value) => generateSuggestedCode(value) || "WT";
    const setMode = mode => {
        node.properties ??= {};
        node.properties[MODE_KEY] = mode;
    };
    const mode = () => node.properties?.[MODE_KEY];

    function update(value = name.value) {
        const next = suggested(value);
        if (code.value === next) return;
        writing = true;
        try {
            code.value = next;
            // Notify existing native callback, not our manual-edit wrapper.
            originalCode?.call(code, next);
        } finally {
            writing = false;
        }
    }

    function restore() {
        const current = String(code.value ?? "").trim();
        // Older development workflows lack a saved mode. Preserve non-default overrides.
        if (!current) setMode("auto");
        else if (mode() !== "auto" && mode() !== "manual") {
            setMode(current === "WT" || current === suggested() ? "auto" : "manual");
        }
        if (mode() === "auto") update();
    }

    name.callback = function(value, ...args) {
        const result = originalName?.call(this, value, ...args);
        if (!configuring && mode() === "auto") update(value);
        return result;
    };
    code.callback = function(value, ...args) {
        const result = originalCode?.call(this, value, ...args);
        if (configuring || writing) return result;
        const entered = String(value ?? "").trim();
        setMode(entered ? "manual" : "auto");
        if (!entered) update();
        return result;
    };
    controllers.set(node, { restore });
    if (!configuring) restore();
}

app.registerExtension({
    name: "ProductionSlate.V5Dev.Code",
    beforeConfigureGraph() { configuring = true; },
    nodeCreated(node) { attach(node); },
    loadedGraphNode(node) {
        attach(node);
        controllers.get(node)?.restore();
    },
    afterConfigureGraph() { configuring = false; },
});
