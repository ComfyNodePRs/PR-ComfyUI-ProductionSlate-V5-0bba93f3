"""Build 010-B: permanent production saving extracted from archived V4.5.
Native previews are owned by the V5 node, not this module. Naming, metadata,
and companion take-number logic follow the original production saver.
"""
import os
from datetime import datetime
import json
from PIL import Image
from PIL.PngImagePlugin import PngInfo
import numpy as np
from comfy_api.latest import Types
from .production_slate_frames import plan_frame_stills, save_frame_stills
from .production_slate_audio import save_production_audio, next_audio_take
from .production_slate_latent import prepare_latent, next_latent_take, save_prepared_latent


def _require_new(path):
    if os.path.lexists(path):
        raise FileExistsError(f"Production Slate destination already exists: {path}")


def _sanitize(text: str) -> str:
    """Original V4.5 filename sanitisation."""
    return "".join(c for c in str(text) if c not in r'<>:"/\|?*').strip()


def save_production_assets(*, video=None, image=None, audio=None, latent=None,
                           output_root, production_name, production_code,
                           scene, shot, suffix, description, audio_format,
                           latent_format, prompt=None, extra_pnginfo=None, frame_stills="Off", latent_notice=None):
    """Write permanent assets and return the primary absolute save path."""
    output_root = output_root.strip()
    if not output_root or not os.path.isabs(output_root):
        raise ValueError("Production Slate requires an absolute Output Location.")
    if not _sanitize(production_name) or _sanitize(production_name) in (".", ".."):
        raise ValueError("Production / Folder requires a valid folder name.")

    if video is None and image is None and audio is None and latent is None:
        raise ValueError(
            "Production Slate V5.0 requires a VIDEO, IMAGE, AUDIO or LATENT input."
        )

    # Validate LATENT, including auxiliary fields, before writing media.
    prepared_latent = (
        prepare_latent(
            latent, latent_format,
            prompt=prompt,
            extra_pnginfo=extra_pnginfo,
        )
        if latent is not None else None
    )

    if prepared_latent is not None and latent_notice is not None:
        latent_notice["format"] = {"standard": "Standard", "av_nested": "AV Nested",
                                   "h3_motion_context": "H3 Motion Context"}[prepared_latent.fmt]

    save_path = ""

    # LATENT-only: no new folder; route video-shaped latents to Video,
    # image-shaped latents to Images, with the next unoccupied take.
    if prepared_latent is not None and video is None and image is None and audio is None:
        root = output_root.strip()
        production = _sanitize(production_name) or "Working Title"
        code = _sanitize(production_code) or "WT"
        variation = _sanitize(suffix).upper()
        scene_id = f"SC{scene:03d}"
        shot_id = f"SH{shot:03d}{variation}"
        date_stamp = datetime.now().strftime("%y%m%d")
        prefix = f"{code}_{scene_id}_{shot_id}_{date_stamp}_"
        asset_dir = os.path.join(root, production, scene_id, prepared_latent.media_hint)
        os.makedirs(asset_dir, exist_ok=True)
        highest = 0
        for entry in os.listdir(asset_dir):
            stem, ext = os.path.splitext(entry)
            if ext.lower() not in {
                ".latent", ".avlatent", ".safetensors", ".png",
                ".mp4", ".webm", ".mov", ".mkv", ".avi", ".m4v",
            } or not stem.startswith(prefix):
                continue
            tail = stem[len(prefix):]
            if tail.isdigit():
                highest = max(highest, int(tail))
        take = highest + 1
        path = os.path.join(
            asset_dir, f"{prefix}{take:03d}{prepared_latent.extension}"
        )
        save_prepared_latent(prepared_latent, path)
        print(f"🎬 Production Slate — LATENT-only save: {path}")
        return path

    # AUDIO-only: save a numbered production take and pass AUDIO unchanged.
    if audio is not None and video is None and image is None:
        output_root = output_root.strip()
        production_name = _sanitize(production_name) or "Working Title"
        production_code = _sanitize(production_code) or "WT"
        suffix = _sanitize(suffix).upper()
        audio_take_args = {}
        if prepared_latent is not None:
            stamp = datetime.now().strftime("%y%m%d")
            scene_id = f"SC{scene:03d}"
            shot_id = f"SH{shot:03d}{suffix}"
            prefix = f"{production_code}_{scene_id}_{shot_id}_{stamp}_"
            audio_dir = os.path.join(output_root, production_name, scene_id, "Audio")
            audio_take_args = {
                "first_take": max(
                    next_audio_take(audio_dir, prefix),
                    next_latent_take(audio_dir, prefix),
                ),
                "date_stamp": stamp,
            }
        paths = save_production_audio(
            audio, output_root, production_name, production_code,
            scene, shot, suffix, audio_format,
            prompt=prompt,
            extra_pnginfo=extra_pnginfo,
            **audio_take_args,
        )
        if prepared_latent is not None:
            take = audio_take_args["first_take"]
            latent_path = os.path.join(
                audio_dir, f"{prefix}{take:03d}{prepared_latent.extension}"
            )
            save_prepared_latent(prepared_latent, latent_path)
        print(f"🎬 Production Slate — AUDIO save: {len(paths)} take(s), first: {paths[0]}")
        return paths[0]

    if image is not None and video is None:

        output_root = output_root.strip()

        production_name = (
            _sanitize(production_name)
            or "Working Title"
        )

        production_code = (
            _sanitize(production_code)
            or "WT"
        )

        suffix = _sanitize(suffix).upper()

        # ----------------------------------------------------
        # Date / identifiers
        # ----------------------------------------------------

        date_stamp = datetime.now().strftime("%y%m%d")

        scene_id = f"SC{scene:03d}"
        shot_id = f"SH{shot:03d}{suffix}"

        # ----------------------------------------------------
        # IMAGE folder hierarchy
        # ----------------------------------------------------

        production_path = os.path.join(
            output_root,
            production_name
        )

        scene_path = os.path.join(
            production_path,
            scene_id
        )

        image_path = os.path.join(
            scene_path,
            "Images"
        )

        os.makedirs(
            image_path,
            exist_ok=True
        )

        # ----------------------------------------------------
        # Disk-based take discovery
        # ----------------------------------------------------

        prefix = (
            f"{production_code}_"
            f"{scene_id}_"
            f"{shot_id}_"
            f"{date_stamp}_"
        )

        highest_take = 0

        for fname in os.listdir(image_path):

            if not fname.startswith(prefix):
                continue

            full_path = os.path.join(
                image_path,
                fname
            )

            if not os.path.isfile(full_path):
                continue

            if os.path.splitext(fname)[1].lower() != ".png":
                continue

            try:
                stem = os.path.splitext(fname)[0]
                take_str = stem.split("_")[-1]

                highest_take = max(
                    highest_take,
                    int(take_str)
                )

            except (ValueError, IndexError):
                pass

        take = highest_take + 1
        if prepared_latent is not None:
            take = max(take, next_latent_take(image_path, prefix))

        # IMAGE + AUDIO must reserve one common take number.
        # Previous AUDIO-only saves may be ahead of IMAGE numbering.
        # Leave IMAGE-only behaviour unchanged.
        if audio is not None:
            take = max(
                take,
                next_audio_take(os.path.join(scene_path, "Audio"), prefix)
            )

        # ----------------------------------------------------
        # Filename
        # ----------------------------------------------------

        filename = (
            f"{production_code}_"
            f"{scene_id}_"
            f"{shot_id}_"
            f"{date_stamp}_"
            f"{take:03d}"
        )

        # ----------------------------------------------------
        # Save PNG
        # ----------------------------------------------------

        png_path = os.path.join(
            image_path,
            filename + ".png"
        )

        img = image[0].cpu().numpy()

        img = np.clip(
            img * 255.0,
            0,
            255
        ).astype(np.uint8)

        pil_image = Image.fromarray(img)

        metadata = PngInfo()

        if prompt is not None:
            metadata.add_text(
                "prompt",
                json.dumps(prompt)
            )

        if extra_pnginfo is not None:
            for key, value in extra_pnginfo.items():
                metadata.add_text(
                    key,
                    json.dumps(value)
                )

        _require_new(png_path)
        pil_image.save(
            png_path,
            pnginfo=metadata
        )

        save_path = png_path
        if prepared_latent is not None:
            latent_path = os.path.join(
                image_path, filename + prepared_latent.extension
            )
            save_prepared_latent(prepared_latent, latent_path)

        audio_paths = []
        if audio is not None:
            audio_paths = save_production_audio(
                audio, output_root, production_name, production_code,
                scene, shot, suffix, audio_format, first_take=take,
                prompt=prompt,
                extra_pnginfo=extra_pnginfo,
                date_stamp=date_stamp,
            )

        print(
            "🎬 Production Slate — IMAGE save\n"
            f"Production : {production_name}\n"
            f"Scene      : {scene_id}\n"
            f"Shot       : {shot_id}\n"
            f"Take       : {take:03d}\n"
            f"Filename   : {filename}.png\n"
            f"Location   : {image_path}"
        )
        return save_path

    # --------------------------------------------------------
    # V4.3 save behaviour remains the proven production foundation.
    # --------------------------------------------------------

    if video is not None and image is None:

        output_root = output_root.strip()

        production_name = (
            _sanitize(production_name)
            or "Working Title"
        )

        production_code = (
            _sanitize(production_code)
            or "WT"
        )

        suffix = _sanitize(suffix).upper()

        date_stamp = datetime.now().strftime("%y%m%d")

        scene_id = f"SC{scene:03d}"
        shot_id = f"SH{shot:03d}{suffix}"

        production_path = os.path.join(
            output_root,
            production_name
        )

        scene_path = os.path.join(
            production_path,
            scene_id
        )

        video_path = os.path.join(
            scene_path,
            "Video"
        )

        os.makedirs(
            video_path,
            exist_ok=True
        )

        # ----------------------------------------------------
        # Disk-based VIDEO take discovery
        # ----------------------------------------------------

        prefix = (
            f"{production_code}_"
            f"{scene_id}_"
            f"{shot_id}_"
            f"{date_stamp}_"
        )

        highest_take = 0

        for fname in os.listdir(video_path):

            if not fname.startswith(prefix):
                continue

            full_path = os.path.join(
                video_path,
                fname
            )

            if not os.path.isfile(full_path):
                continue

            extension = os.path.splitext(
                fname
            )[1].lower()

            if extension not in {
                ".mp4",
                ".webm",
                ".mov",
                ".mkv",
                ".avi",
                ".m4v",
            }:
                continue

            try:
                stem = os.path.splitext(fname)[0]
                take_str = stem.split("_")[-1]

                highest_take = max(
                    highest_take,
                    int(take_str)
                )

            except (ValueError, IndexError):
                pass

        take = highest_take + 1
        if prepared_latent is not None:
            take = max(take, next_latent_take(video_path, prefix))

        # VIDEO + AUDIO reserves a common take across both folders,
        # even when AUDIO-only renders have already occupied numbers.
        # Leave VIDEO-only behaviour unchanged.
        if audio is not None:
            take = max(
                take,
                next_audio_take(os.path.join(scene_path, "Audio"), prefix)
            )

        # ----------------------------------------------------
        # VIDEO filename
        # ----------------------------------------------------

        filename = (
            f"{production_code}_"
            f"{scene_id}_"
            f"{shot_id}_"
            f"{date_stamp}_"
            f"{take:03d}"
        )

        mp4_path = os.path.join(
            video_path,
            filename + ".mp4"
        )

        frame_paths = plan_frame_stills(scene_path, filename, frame_stills)

        # ----------------------------------------------------
        # VIDEO metadata
        # ----------------------------------------------------

        saved_metadata = None
        metadata = {}

        if extra_pnginfo is not None:
            metadata.update(
                extra_pnginfo
            )

        if prompt is not None:
            metadata["prompt"] = prompt

        if metadata:
            saved_metadata = metadata

        # ----------------------------------------------------
        # Save permanent production VIDEO
        # ----------------------------------------------------

        _require_new(mp4_path)
        video.save_to(
            mp4_path,
            format=Types.VideoContainer("auto"),
            codec="auto",
            metadata=saved_metadata,
            crf=None,
        )

        save_path = mp4_path
        if prepared_latent is not None:
            latent_path = os.path.join(
                video_path, filename + prepared_latent.extension
            )
            save_prepared_latent(prepared_latent, latent_path)

        audio_paths = []
        if audio is not None:
            audio_paths = save_production_audio(
                audio, output_root, production_name, production_code,
                scene, shot, suffix, audio_format, first_take=take,
                prompt=prompt,
                extra_pnginfo=extra_pnginfo,
                date_stamp=date_stamp,
            )
        save_frame_stills(video, mp4_path, frame_paths, prompt, extra_pnginfo)
        print(
            "🎬 Production Slate — VIDEO save\n"
            f"Production : {production_name}\n"
            f"Scene      : {scene_id}\n"
            f"Shot       : {shot_id}\n"
            f"Take       : {take:03d}\n"
            f"Filename   : {filename}.mp4\n"
            f"Location   : {video_path}"
        )
        return save_path

    # --------------------------------------------------------
    # PAIRED VIDEO + IMAGE production save
    #
    # VIDEO is authoritative for take numbering.
    # Companion IMAGE inherits the VIDEO take number.
    #
    # Video:
    #   CODE_SC001_SH001_YYMMDD_001.mp4
    #
    # Reference image:
    #   CODE_SC001_SH001_YYMMDD_REF_001.png
    # --------------------------------------------------------

    if video is not None and image is not None:

        output_root = output_root.strip()

        production_name = (
            _sanitize(production_name)
            or "Working Title"
        )

        production_code = (
            _sanitize(production_code)
            or "WT"
        )

        suffix = _sanitize(suffix).upper()

        date_stamp = datetime.now().strftime("%y%m%d")

        scene_id = f"SC{scene:03d}"
        shot_id = f"SH{shot:03d}{suffix}"

        # ----------------------------------------------------
        # Paired VIDEO / IMAGE folder hierarchy
        # ----------------------------------------------------

        production_path = os.path.join(
            output_root,
            production_name
        )

        scene_path = os.path.join(
            production_path,
            scene_id
        )

        video_path = os.path.join(
            scene_path,
            "Video"
        )

        image_path = os.path.join(
            scene_path,
            "Images"
        )

        os.makedirs(
            video_path,
            exist_ok=True
        )

        os.makedirs(
            image_path,
            exist_ok=True
        )

        # ----------------------------------------------------
        # VIDEO-authoritative take discovery
        # ----------------------------------------------------

        prefix = (
            f"{production_code}_"
            f"{scene_id}_"
            f"{shot_id}_"
            f"{date_stamp}_"
        )

        highest_take = 0

        for fname in os.listdir(video_path):

            if not fname.startswith(prefix):
                continue

            full_path = os.path.join(
                video_path,
                fname
            )

            if not os.path.isfile(full_path):
                continue

            extension = os.path.splitext(
                fname
            )[1].lower()

            if extension not in {
                ".mp4",
                ".webm",
                ".mov",
                ".mkv",
                ".avi",
                ".m4v",
            }:
                continue

            try:
                stem = os.path.splitext(fname)[0]
                take_str = stem.split("_")[-1]

                highest_take = max(
                    highest_take,
                    int(take_str)
                )

            except (ValueError, IndexError):
                pass

        take = highest_take + 1
        if prepared_latent is not None:
            take = max(take, next_latent_take(video_path, prefix))

        # VIDEO + IMAGE + AUDIO keeps VIDEO authoritative while
        # reserving a take number also free for AUDIO.
        if audio is not None:
            take = max(
                take,
                next_audio_take(os.path.join(scene_path, "Audio"), prefix)
            )

        # ----------------------------------------------------
        # Paired filenames
        # ----------------------------------------------------

        video_filename = (
            f"{production_code}_"
            f"{scene_id}_"
            f"{shot_id}_"
            f"{date_stamp}_"
            f"{take:03d}"
        )

        ref_filename = (
            f"{production_code}_"
            f"{scene_id}_"
            f"{shot_id}_"
            f"{date_stamp}_"
            f"REF_"
            f"{take:03d}"
        )

        mp4_path = os.path.join(
            video_path,
            video_filename + ".mp4"
        )

        ref_png_path = os.path.join(
            image_path,
            ref_filename + ".png"
        )

        frame_paths = plan_frame_stills(scene_path, video_filename, frame_stills)

        # ----------------------------------------------------
        # Save companion REF image
        # ----------------------------------------------------

        img = image[0].cpu().numpy()

        img = np.clip(
            img * 255.0,
            0,
            255
        ).astype(np.uint8)

        pil_image = Image.fromarray(img)

        png_metadata = PngInfo()

        if prompt is not None:
            png_metadata.add_text(
                "prompt",
                json.dumps(prompt)
            )

        if extra_pnginfo is not None:
            for key, value in extra_pnginfo.items():
                png_metadata.add_text(
                    key,
                    json.dumps(value)
                )

        _require_new(mp4_path)
        _require_new(ref_png_path)
        pil_image.save(
            ref_png_path,
            pnginfo=png_metadata
        )

        # ----------------------------------------------------
        # Save primary VIDEO
        # ----------------------------------------------------

        saved_metadata = None
        video_metadata = {}

        if extra_pnginfo is not None:
            video_metadata.update(
                extra_pnginfo
            )

        if prompt is not None:
            video_metadata["prompt"] = prompt

        if video_metadata:
            saved_metadata = video_metadata

        _require_new(mp4_path)
        video.save_to(
            mp4_path,
            format=Types.VideoContainer("auto"),
            codec="auto",
            metadata=saved_metadata,
            crf=None,
        )

         # VIDEO is the primary asset for paired saves.
        save_path = mp4_path
        if prepared_latent is not None:
            latent_path = os.path.join(
                video_path, video_filename + prepared_latent.extension
            )
            save_prepared_latent(prepared_latent, latent_path)

        audio_paths = []
        if audio is not None:
            audio_paths = save_production_audio(
                audio, output_root, production_name, production_code,
                scene, shot, suffix, audio_format, first_take=take,
                prompt=prompt,
                extra_pnginfo=extra_pnginfo,
                date_stamp=date_stamp,
            )
        save_frame_stills(video, mp4_path, frame_paths, prompt, extra_pnginfo)
        print(
            "🎬 Production Slate — PAIRED save\n"
            f"Production : {production_name}\n"
            f"Scene      : {scene_id}\n"
            f"Shot       : {shot_id}\n"
            f"Take       : {take:03d}\n"
            f"Video      : {video_filename}.mp4\n"
            f"Reference  : {ref_filename}.png\n"
            f"Video dir  : {video_path}\n"
            f"Image dir  : {image_path}"
        )
        return save_path
