"""012-A. Recommendations are separate from serializer validation."""
from .production_slate_latent_inspector import _STANDARD, _AV, _H3

LABELS = {_STANDARD: "Standard", _AV: "AV Nested", _H3: "H3 Motion Context"}

def resolve(report, selection):
    report = report or {}
    shape = report.get("provisional_assessment", {}).get("candidate_save_format")
    sources = {n.get("class_type") for n in report.get("upstream_trace", {}).get("nodes", [])
               if n.get("role") == "latent"}
    h3 = "MiniMaxH3ImageToVideo" in sources
    ltx = "LTXVConcatAVLatent" in sources
    warning = ""
    if selection != "Auto Detect":
        chosen = selection
        if not shape:
            warning = "Unconfirmed"
        elif shape != selection:
            warning = "Looks like " + LABELS[shape]
        elif (h3 and shape != _H3) or (ltx and shape != _AV):
            warning = "Source conflict"
    elif shape == _H3 and h3 and not ltx:
        chosen = _H3
    elif shape in (_STANDARD, _AV) and not h3 and not (ltx and shape != _AV):
        chosen = shape
    else:
        # Preserve 011-B's existing recoverable storage for unverified data.
        chosen = "Auto Detect"
        warning = "Check H3" if shape == _H3 or h3 else "Unconfirmed"
    return chosen, warning
