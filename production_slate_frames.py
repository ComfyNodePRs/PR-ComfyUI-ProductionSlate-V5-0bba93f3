"""Optional first/last PNG companions for a saved VIDEO take (010-B).

Generated tensor videos use their original frames, avoiding a lossy MP4 round trip.
Other video inputs use a bounded-memory decode of the production MP4, not the
source file (which might have been trimmed or cropped). No extra video encode.
"""
import json
import os

import av
import numpy as np
from PIL import Image
from PIL.PngImagePlugin import PngInfo
from comfy_api.latest import InputImpl


FRAME_MODES = ("Off", "First", "Last", "First & Last")


def plan_frame_stills(scene_path, video_stem, mode):
    """Resolve destinations and reject orphan collisions before saving VIDEO."""
    if mode not in FRAME_MODES:
        raise ValueError(f"Unknown Frame Stills mode: {mode}")
    if mode == "Off":
        return {}
    prefix, take = video_stem.rsplit("_", 1)
    labels = {"First": ("FIRST",), "Last": ("LAST",),
              "First & Last": ("FIRST", "LAST")}[mode]
    paths = {label: os.path.join(scene_path, "Images", f"{prefix}_{label}_{take}.png")
             for label in labels}
    for path in paths.values():
        if os.path.lexists(path):
            raise FileExistsError(f"Production Slate frame still already exists: {path}")
    return paths


def _endpoint_images(video, mp4_path, paths):
    """Return only requested endpoints; retain at most two decoded frames."""
    if type(video) is InputImpl.VideoFromComponents:
        frames = video.get_components().images
        if len(frames) == 0:
            raise ValueError("Production Slate cannot extract frames from an empty video.")
        return {label: Image.fromarray(np.clip(
            frames[0 if label == "FIRST" else -1].detach().cpu().float().numpy() * 255.0,
            0, 255).astype(np.uint8)) for label in paths}

    first = last = None
    with av.open(mp4_path, mode="r") as container:
        if not container.streams.video:
            raise ValueError(f"No video stream in saved take: {mp4_path}")
        for frame in container.decode(video=0):
            if first is None:
                first = frame
            if "LAST" not in paths:
                break
            last = frame
        if first is None:
            raise ValueError(f"No decoded frames in saved take: {mp4_path}")
        if last is None:
            last = first
        return {label: (first if label == "FIRST" else last).to_image()
                for label in paths}


def save_frame_stills(video, mp4_path, paths, prompt=None, extra_pnginfo=None):
    if not paths:
        return
    images = _endpoint_images(video, mp4_path, paths)
    metadata = PngInfo()
    if prompt is not None:
        metadata.add_text("prompt", json.dumps(prompt))
    if extra_pnginfo is not None:
        for key, value in extra_pnginfo.items():
            metadata.add_text(key, json.dumps(value))
    for label, path in paths.items():
        os.makedirs(os.path.dirname(path), exist_ok=True)
        # Exclusive create: never overwrite an existing still, even after preflight.
        with open(path, "xb") as output:
            try:
                images[label].save(output, format="PNG", pnginfo=metadata)
            except Exception:
                output.close()
                os.remove(path)
                raise
        print(f"🎬 Production Slate — {label} frame: {path}")
