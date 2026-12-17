// Build 008-G: conditional visibility for ComfyUI's native AUDIO_UI widget.
// Transitional interface. Do not remove the widget: the core cached-output
// handler expects audioUI to exist. Reserve clearance inside the audio row.
const TARGET = "ProductionSlateV5Preview001";
const installed = new WeakMap();

export function registerAudioWidget(required) {
    required.audioUI ??= ["AUDIO_UI", {}];
}

export function installAudioVisibility(node) {
    if (node.comfyClass !== TARGET) return;
    const existing = installed.get(node);
    if (existing) {
        existing.sync();
        return;
    }
    const widget = node.widgets?.find(w => w.name === "audioUI");
    const player = widget?.element;
    if (!player || player.tagName !== "AUDIO") {
        console.warn("Production Slate V5: native audio widget unavailable");
        return;
    }
    if (widget.options && player.style) {
        widget.options.getMinHeight = () => 66;
        widget.options.getHeight = () => 66;
        Object.assign(player.style, { boxSizing: "border-box", paddingBottom: "10px", height: "66px" });
    }
    const connected = name => node.inputs?.some(input => input.name === name && input.link != null) ?? false;
    const audioAllowed = () => connected("audio") && !connected("video") && !connected("image");
    const sync = () => {
        widget.hidden = !(audioAllowed() && !!player.getAttribute("src"));
    };
    const clear = () => {
        // Stop old playback and release its source, but keep the core widget.
        widget.hidden = true;
        if (player.hasAttribute("src")) {
            player.pause();
            player.removeAttribute("src");
            player.load();
        }
        player.classList.add("empty-audio-widget");
        widget.value = "";
        sync();
    };
    installed.set(node, { sync });
    // The core audio extension invokes this callback for both newly executed
    // and cached/restored audio outputs, after assigning the element's src.
    const originalCallback = widget.callback;
    widget.callback = function (...args) {
        const result = originalCallback?.apply(this, args);
        sync();
        return result;
    };
    const originalExecuted = node.onExecuted;
    node.onExecuted = function (output, ...args) {
        const result = originalExecuted?.call(this, output, ...args);
        if (!output?.audio?.length || !audioAllowed()) clear();
        else sync();
        return result;
    };
    const originalConnections = node.onConnectionsChange;
    node.onConnectionsChange = function (...args) {
        const result = originalConnections?.apply(this, args);
        if (!audioAllowed()) clear();
        else sync();
        return result;
    };
    sync();
}
