// Production Slate V5.0 — native Browse button; installed by the shared layout hook.
import { openProductionSlateFolderBrowser } from "./production_slate_v5_folder_browser.js";

// Keep field updates in one place. No inputEl access or layout manipulation.
function updateField(widget, value) {
    widget.value = value;
    widget.callback?.call(widget, value);
}

const attached = new WeakMap();

export function attachBrowseButton(node) {
    if (node.comfyClass !== "ProductionSlateV5Preview001") return;
    if (attached.has(node)) return attached.get(node);
    const widget = node.addWidget("button", "Browse", null, () => {
        const outputRoot = node.widgets?.find(w => w.name === "output_root");
        const productionName = node.widgets?.find(w => w.name === "production_name");
        if (!outputRoot || !productionName) {
            alert("Production Slate: production fields are unavailable.");
            return;
        }
        openProductionSlateFolderBrowser({
            outputRoot,
            productionName,
            onSelectOutput: (path) => updateField(outputRoot, path),
            onSelectProduction: (parentPath, folderName) => {
                updateField(outputRoot, parentPath);
                updateField(productionName, folderName);
            },
        });
    }, { serialize: false });
    attached.set(node, widget);
    return widget;
}
