"""Build 012-A: observational latent diagnostics. No format decisions or tensor writes."""
import math
import torch

_MAX_FIELDS = 32
_MAX_STREAMS = 16
_MAX_DEPTH = 3
_MAX_STRING = 160
_MAX_GRAPH_NODES = 40
_MAX_GRAPH_DEPTH = 12


def _type_name(value):
    cls = type(value)
    return f"{cls.__module__}.{cls.__qualname__}"


def _describe(value, depth=0):
    info = {"type": _type_name(value)}
    if depth > _MAX_DEPTH:
        info["detail"] = "depth limit"
        return info
    # Check nested BEFORE torch.Tensor: PyTorch nested tensors are also tensors.
    if bool(getattr(value, "is_nested", False)) and callable(getattr(value, "unbind", None)):
        parts = value.unbind()
        info.update(structure="nested", stream_count=len(parts),
                    streams=[_describe(v, depth + 1) for v in parts[:_MAX_STREAMS]])
    elif isinstance(value, torch.Tensor):
        shape = list(value.shape)
        info.update(structure="tensor", shape=shape, rank=len(shape),
                    dtype=str(value.dtype), device=str(value.device), layout=str(value.layout))
        if len(shape) >= 2:
            info["axis_1_size"] = shape[1]
    elif isinstance(value, dict):
        info.update(structure="dictionary", field_count=len(value), fields={})
        for i, (key, val) in enumerate(value.items()):
            if i >= _MAX_FIELDS:
                break
            info["fields"][key[:120] if isinstance(key, str) else f"<key {i}: {_type_name(key)}>"] = _describe(val, depth+1)
    elif isinstance(value, (list, tuple)):
        info.update(structure="sequence", length=len(value),
                    items=[_describe(v, depth+1) for v in value[:_MAX_STREAMS]])
    elif value is None or type(value) in (bool, int):
        # Avoid unusually large integers causing JSON encoding failure.
        if type(value) is int and value.bit_length() > 256:
            info["detail"] = "large integer omitted"
        else:
            info["value"] = value
    elif type(value) is float:
        if math.isfinite(value):
            info["value"] = value
        else:
            info["detail"] = "non-finite number omitted"
    elif type(value) is str:
        info["value"] = value[:_MAX_STRING]
        if len(value) > _MAX_STRING:
            info["truncated"] = True
    # No tensor values or arbitrary object reprs.
    return info


def _source(prompt, node_id):
    info = {"production_slate_node_id": str(node_id) if node_id is not None else None}
    if not isinstance(prompt, dict) or node_id is None:
        return {**info, "status": "execution graph unavailable"}
    entry = prompt.get(str(node_id))
    if not isinstance(entry, dict):
        return {**info, "status": "node not present in original execution graph"}
    inputs = entry.get("inputs")
    link = inputs.get("latent") if isinstance(inputs, dict) else None
    if not (isinstance(link, (list, tuple)) and len(link) == 2 and
            isinstance(link[0], str) and type(link[1]) is int):
        return {**info, "status": "no direct LATENT link in original graph"}
    source_id, slot = link
    producer = prompt.get(source_id)
    return {**info, "status": "direct link observed" if isinstance(producer, dict) else "source absent from original graph",
            "source_node_id": source_id, "source_output_index": slot,
            "source_class_type": producer.get("class_type") if isinstance(producer, dict) else None}


# Explicit, bounded graph rules. Never search the whole graph for model names.
# These are observations of the original submitted prompt, not runtime provenance.
# Unknown nodes are included as boundary markers, not presumed pass-through.
# Each rule maps a known output to relevant input edges (input name, role).
_TRACE_RULES = {
    ("SamplerCustomAdvanced", 0): (("latent_image", "latent"), ("guider", "guider")),
    ("SamplerCustomAdvanced", 1): (("latent_image", "latent"), ("guider", "guider")),
    ("KSampler", 0): (("latent_image", "latent"), ("model", "model")),
    ("KSamplerAdvanced", 0): (("latent_image", "latent"), ("model", "model")),
    ("SamplerCustom", 0): (("latent_image", "latent"), ("model", "model")),
    ("SamplerCustom", 1): (("latent_image", "latent"), ("model", "model")),
    ("LTXVConcatAVLatent", 0): (("video_latent", "latent"), ("audio_latent", "latent")),
    ("LTXVSeparateAVLatent", 0): (("av_latent", "latent"),),
    ("LTXVSeparateAVLatent", 1): (("av_latent", "latent"),),
    ("CFGGuider", 0): (("model", "model"),),
    ("BasicGuider", 0): (("model", "model"),),
    ("DualCFGGuider", 0): (("model", "model"),),
    ("ModelSamplingSD3", 0): (("model", "model"),),
    ("ModelSamplingAuraFlow", 0): (("model", "model"),),
    ("ModelSamplingFlux", 0): (("model", "model"),),
    ("LoraLoader", 0): (("model", "model"),),
    ("LoraLoaderModelOnly", 0): (("model", "model"),),
    ("SetLatentNoiseMask", 0): (("samples", "latent"),),
    ("RepeatLatentBatch", 0): (("samples", "latent"),),
    ("LatentFromBatch", 0): (("samples", "latent"),),
    ("LTXVEmptyLatentAudio", 0): (("audio_vae", "audio_vae"),),
}
_TERMINALS = {
    ("EmptyLatentImage", 0), ("EmptyLTXVLatentVideo", 0),
    ("EmptyHunyuanLatentVideo", 0), ("EmptyWanLatentVideo", 0),
    ("Wan22EmptyLatentVideo", 0), ("UNETLoader", 0),
    ("CheckpointLoaderSimple", 0), ("CheckpointLoader", 0),
    ("LoadLatent", 0), ("VAELoader", 0), ("VAELoaderKJ", 0),
    ("LTXVAudioVAELoader", 0),
}
# Only report selected model/latent filenames, not prompts, arbitrary widgets,
# or conditioning. These names are clues, never format proof.
_LOADER_FIELDS = ("unet_name", "ckpt_name", "vae_name", "vae_name_audio", "latent", "model_name")


def _is_link(value):
    return (isinstance(value, (list, tuple)) and len(value) == 2 and
            isinstance(value[0], str) and type(value[1]) is int and value[1] >= 0)


def _trace(prompt, source):
    result = {"scope": "original submitted graph; known input edges only", "nodes": [], "edges": [], "boundaries": []}
    if not isinstance(prompt, dict) or source.get("status") != "direct link observed":
        result["status"] = "unavailable"
        return result
    seen = set()
    active = set()
    def walk(node_id, slot, role, depth):
        key = (node_id, slot, role)
        if key in active:
            result["boundaries"].append({"node_id": node_id, "output_index": slot, "reason": "cycle"})
            return
        if key in seen:
            return
        if depth > _MAX_GRAPH_DEPTH or len(seen) >= _MAX_GRAPH_NODES:
            result["boundaries"].append({"node_id": node_id, "output_index": slot, "reason": "trace limit"})
            return
        seen.add(key)
        active.add(key)
        try:
            node = prompt.get(node_id)
            if not isinstance(node, dict):
                result["boundaries"].append({"node_id": node_id, "output_index": slot, "reason": "node absent from original graph"})
                return
            kind = node.get("class_type")
            if not isinstance(kind, str):
                kind = "<unknown class>"
            inputs = node.get("inputs")
            inputs = inputs if isinstance(inputs, dict) else {}
            record = {"node_id": node_id, "output_index": slot, "class_type": kind, "role": role, "depth": depth}
            result["nodes"].append(record)
            rule_key = (kind, slot)
            if rule_key in _TERMINALS:
                record["status"] = "known endpoint"
                hints = {k: inputs[k][:_MAX_STRING] for k in _LOADER_FIELDS if type(inputs.get(k)) is str}
                if hints:
                    record["loader_selections"] = hints
                return
            if rule_key not in _TRACE_RULES:
                record["status"] = "unrecognised output; trace stopped"
                result["boundaries"].append({"node_id": node_id, "output_index": slot, "reason": "no verified trace rule"})
                return
            record["status"] = "known trace rule"
            for name, next_role in _TRACE_RULES[rule_key]:
                link = inputs.get(name)
                if not _is_link(link):
                    result["boundaries"].append({"node_id": node_id, "input": name, "reason": "expected link missing or dynamic"})
                    continue
                parent, parent_slot = link
                result["edges"].append({"from_node_id": parent, "from_output_index": parent_slot,
                                        "to_node_id": node_id, "to_input": name, "role": next_role})
                walk(parent, parent_slot, next_role, depth + 1)
        finally:
            active.remove(key)
    walk(source["source_node_id"], source["source_output_index"], "latent", 0)
    result["status"] = "partial" if result["boundaries"] else "known rules completed"
    return result


_STANDARD = "ComfyUI Standard (.latent)"
_AV = "AV Nested (.avlatent)"
_H3 = "H3 Motion Context (.safetensors)"


def _dense_tensor(info, ranks):
    shape = info.get("shape", [])
    return (info.get("structure") == "tensor" and info.get("rank") in ranks
            and info.get("layout") == "torch.strided" and len(shape) == info.get("rank")
            and all(type(n) is int and n > 0 for n in shape)
            and info.get("dtype") in ("torch.float16", "torch.bfloat16", "torch.float32", "torch.float64"))


def _assessment(payload, selection):
    # Candidate only. A match is evidence of a tested structural signature,
    # not proof of originating model, complete auxiliary storage or reload.
    samples = payload.get("fields", {}).get("samples", {})
    candidate = None
    evidence = []
    if _dense_tensor(samples, (4, 5)):
        candidate = _STANDARD
        evidence = ["One dense, non-nested floating-point tensor of rank 4 or 5."]
    elif samples.get("structure") == "nested" and samples.get("stream_count") == 2:
        streams = samples.get("streams", [])
        if len(streams) == 2 and _dense_tensor(streams[0], (5,)) and _dense_tensor(streams[1], (4,)):
            v, a = streams
            channels = (v.get("axis_1_size"), a.get("axis_1_size"))
            if v["shape"][0] != a["shape"][0]:
                evidence = ["Two streams have different batch sizes; signature unconfirmed."]
            elif channels == (24, 32) and a["shape"][2] == 2:
                candidate = _H3
                evidence = ["Two dense streams: rank-5 video with 24 channels and rank-4 audio with 32 channels and axis 2 size 2.",
                            "Matches the H3 sample observed in 011-A; H3 continuation compatibility is not proven by shape alone."]
            elif channels == (128, 8) and a["shape"][3] == 16:
                candidate = _AV
                evidence = ["Two dense streams: rank-5 video with 128 channels and rank-4 audio with 8 channels and axis 3 size 16.",
                            "Matches the empty LTX AV sample observed in 011-A; sampled LTX validation is pending."]
            else:
                evidence = [f"Two nested streams with channel pair {channels}; no tested signature matches."]
    if not evidence:
        evidence = ["No tested structural signature matches the observed samples."]
    status = "Provisional match" if candidate else "Unconfirmed"
    if candidate is None:
        comparison = "Unconfirmed — verify the selected save format."
    elif selection == "Auto Detect":
        comparison = "Candidate only. See resolved selection below."
    elif selection == candidate:
        comparison = "Selection agrees with provisional candidate."
    else:
        comparison = "Suspected mismatch with provisional candidate; user selection unchanged."
    return {"status": status, "candidate_save_format": candidate, "evidence": evidence,
            "selection_comparison": comparison,
            "limitations": "Structural evidence only; auxiliary fields, serializer compatibility and successful reload are not validated. Graph clues do not promote confidence. No save decision is made."}


def inspect_latent(latent, selection, prompt=None, node_id=None):
    """Return metadata only. Never materialize tensor values or select a format."""
    source = _source(prompt, node_id)
    payload = _describe(latent)
    return {"build": "012-A", "selected_save_format": selection,
            "upstream": source, "payload": payload,
            "upstream_trace": _trace(prompt, source),
            "provisional_assessment": _assessment(payload, selection)}


def try_latent_inspection(latent, selection, prompt=None, node_id=None):
    """Diagnostics must never prevent an otherwise valid save."""
    try:
        report = inspect_latent(latent, selection, prompt, node_id)
        return report
    except Exception as exc:
        # Avoid arbitrary exception text, which can contain tensor data or paths.
        print(f"[Production Slate] WARNING: Latent inspection unavailable ({type(exc).__name__}). Using the existing save rules.", flush=True)
