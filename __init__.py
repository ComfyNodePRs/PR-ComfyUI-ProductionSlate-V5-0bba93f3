"""Production Slate V5.0 by Colin Litster."""
import os
import uuid

import folder_paths
from comfy_api.latest import ComfyExtension, io, ui, Types

# Register the V5-only directory listing route.
from . import production_slate_browse
from .production_slate_audio_plot import audio_preview
from .production_slate_save import save_production_assets
from .production_slate_frames import FRAME_MODES
from .production_slate_latent_inspector import try_latent_inspection
from .production_slate_detection import resolve, LABELS


class ProductionSlateV5Preview001(io.ComfyNode):
    @classmethod
    def define_schema(cls):
        return io.Schema(
            node_id="ProductionSlateV5Preview001",
            display_name="Production Slate V5.0",
            category="Production Slate",
            description="Latent predictions appear below Latent Format. The saved format is reported after execution.",
            inputs=[
                io.Video.Input("video", optional=True),
                io.Image.Input("image", optional=True),
                io.Audio.Input("audio", optional=True),
                io.Latent.Input("latent", optional=True, tooltip="Original latent payload, saved in the selected format and passed through unchanged."),
                io.String.Input(
                    "output_root", display_name="Output",
                    default=os.path.join(folder_paths.get_output_directory(), "AI_Films"),
                    tooltip="Root directory for production output.",
                ),
                io.String.Input(
                    "production_name", display_name="Production",
                    default="Working Title", tooltip="Production / Folder.",
                ),
                io.String.Input(
                    "production_code", socketless=True, display_name="Code",
                    default="WT", tooltip="Short production code used in filenames.",
                ),
                io.Int.Input(
                    "scene", socketless=True, display_name="Scene", default=1, min=1, step=1,
                    tooltip="Scene number.",
                ),
                io.Int.Input(
                    "shot", socketless=True, display_name="Shot", default=1, min=1, step=1,
                    tooltip="Shot number.",
                ),
                io.String.Input(
                    "suffix", socketless=True, display_name="Shot Variation", default="",
                    tooltip="Optional variation of this shot. For example, enter A to save Shot 1 as SH001A. Leave blank to use the shot number alone.",
                ),
                io.String.Input(
                    "description", display_name="Slate Notes", default="",
                    tooltip="Slate Notes.",
                ),
                io.Combo.Input(
                    "audio_format", display_name="Audio Format",
                    options=["flac", "wav", "mp3"], default="flac",
                    tooltip="Production audio format; native preview is independent.",
                ),
                io.Combo.Input(
                    "latent_format", display_name="Latent Format",
                    options=["Auto Detect", "ComfyUI Standard (.latent)", "AV Nested (.avlatent)", "H3 Motion Context (.safetensors)"],
                    default="Auto Detect",
                    tooltip="Auto requires an H3 source and matching streams for Motion Context. Unknown data uses standard or AV storage with a warning. Select explicitly when the graph is ambiguous.",
                ),
                io.Combo.Input(
                    "frame_stills", display_name="Frame Stills",
                    options=list(FRAME_MODES), default="Off", optional=True,
                    tooltip="Save first and/or last VIDEO frames as matched PNG stills. Ignored without VIDEO.",
                ),
            ],
            outputs=[io.Video.Output("video"), io.Image.Output("image"), io.Audio.Output("audio"), io.Latent.Output("latent"), io.String.Output("save_path")],
            hidden=[io.Hidden.prompt, io.Hidden.extra_pnginfo, io.Hidden.unique_id],
            is_output_node=True,
        )

    @classmethod
    def execute(
        cls,
        output_root: str,
        production_name: str,
        production_code: str,
        scene: int,
        shot: int,
        suffix: str,
        description: str,
        audio_format: str = "flac",
        latent_format: str = "Auto Detect",
        video: io.Video.Type | None = None,
        image: io.Image.Type | None = None,
        audio: io.Audio.Type | None = None,
        latent: io.Latent.Type | None = None,
        frame_stills: str = "Off",
    ) -> io.NodeOutput:
        notice = None
        if latent is not None:
            report = try_latent_inspection(
                latent, latent_format,
                prompt=getattr(cls.hidden, "prompt", None),
                node_id=getattr(cls.hidden, "unique_id", None),
            )
            latent_format, warning = resolve(report, latent_format)
            saved_label = LABELS.get(latent_format, "standard or nested fallback")
            notice = {"format": saved_label, "warning": warning}
            if warning:
                print(f"[Production Slate] WARNING: {warning}. Requested storage: {saved_label}", flush=True)

        def with_notice(preview):
            if notice is None:
                return preview
            result = preview if isinstance(preview, dict) else preview.as_dict()
            return {**result, "ps_v5_latent_result": [notice]}

        save_path = save_production_assets(
            video=video, image=image, audio=audio, latent=latent,
            output_root=output_root, production_name=production_name,
            production_code=production_code, scene=scene, shot=shot,
            suffix=suffix, description=description, audio_format=audio_format,
            latent_format=latent_format, frame_stills=frame_stills, latent_notice=notice,
            prompt=getattr(cls.hidden, "prompt", None),
            extra_pnginfo=getattr(cls.hidden, "extra_pnginfo", None),
        )
        # Preview priority: VIDEO > IMAGE > AUDIO.
        # All supplied media pass through unchanged, regardless of preview.
        if video is None:
            if audio is not None and image is None:
                preview = audio_preview(audio, ui.PreviewAudio(audio), folder_paths.get_temp_directory())
                return io.NodeOutput(None, image, audio, latent, save_path, ui=with_notice(preview))
            if image is not None:
                # ComfyUI_frontend #25455: route stills outside the VIDEO renderer.
                # Keep ComfyUI's existing temporary PNG and all original outputs.
                preview = ui.PreviewImage(image)
                return io.NodeOutput(None, image, audio, latent, save_path,
                                     ui=with_notice({"ps_v5_still": preview.values[:1]}))
            if latent is not None:
                # Non-empty UI result signals completion without a media preview.
                return io.NodeOutput(None, None, None, latent, save_path, ui=with_notice({"production_slate_latent_saved": [os.path.basename(save_path)]}))
            raise ValueError("Production Slate requires a VIDEO, IMAGE, AUDIO or LATENT input.")

        temp_dir = folder_paths.get_temp_directory()
        os.makedirs(temp_dir, exist_ok=True)
        filename = f"production_slate_v5_preview_{uuid.uuid4().hex}.mp4"
        video.save_to(
            os.path.join(temp_dir, filename),
            format=Types.VideoContainer("auto"),
            codec="auto",
            metadata=None,
            crf=None,
        )
        return io.NodeOutput(
            video,
            image,
            audio,
            latent,
            save_path,
            ui=with_notice(ui.PreviewVideo([
                ui.SavedResult(filename, "", io.FolderType.temp)
            ])),
        )


class ProductionSlateV5DevelopmentExtension(ComfyExtension):
    async def get_node_list(self) -> list[type[io.ComfyNode]]:
        return [ProductionSlateV5Preview001]


async def comfy_entrypoint() -> ComfyExtension:
    return ProductionSlateV5DevelopmentExtension()


# Register the isolated identity extension; no custom layout logic.
WEB_DIRECTORY = "./web"
