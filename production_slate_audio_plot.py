"""Small temporary audio plots. Never alter the production audio."""
import os
import uuid

import numpy as np
from PIL import Image, ImageDraw

_PALETTE = np.array([[15,10,31],[43,25,83],[90,45,146],[197,68,132],
                     [251,128,77],[255,230,139],[255,255,226]])
_LUT = np.stack([np.interp(np.arange(256), np.linspace(0,255,len(c)),c)
                 for c in _PALETTE.T], axis=1).astype('uint8')


def plots(samples, rate):
    """Peak envelope and channel-max short-time spectrum, in bounded blocks."""
    if samples.ndim != 2 or min(samples.shape) < 1 or rate <= 0:
        raise ValueError("Empty audio")
    count = samples.shape[1]
    width = min(2400, max(640, int(200 * count / rate)))
    height = 256
    length = min(4096, max(128, 2**round(np.log2(rate * .032))))
    window = np.hanning(length).astype('float32')
    bins = np.rint(np.expm1(np.linspace(np.log1p(min(rate/2, 8000)/700), 0, height))
                   * 700 * length / rate).astype(int).clip(0,length//2)
    spec = np.zeros((width, height), dtype='float32')
    edges = np.linspace(0, count, width+1, dtype=int)
    wave = Image.new('RGB', (width,height), '#100b20')
    draw = ImageDraw.Draw(wave)
    # Sample several windows per column on longer recordings. Preserve full
    # peak ranges for the waveform even when the spectrum is subsampled.
    per = min(6, max(1, int(np.ceil(count / width / (length / 3)))))
    offsets = np.arange(length) - length//2
    peaks = []
    for start in range(0, width, 64):
        end = min(start+64, width)
        left = edges[start:end,None]
        times = left + ((edges[start+1:end+1,None]-left) * ((np.arange(per)+.5)/per)).astype(int)
        indices = times[:,:,None] + offsets
        np.clip(indices,0,count-1,out=indices)
        for channel in samples:
            values = np.abs(np.fft.rfft(channel[indices] * window, axis=-1)).max(axis=1)
            np.maximum(spec[start:end], values[:,bins], out=spec[start:end])
        for col in range(start,end):
            part = samples[:,edges[col]:max(edges[col]+1, edges[col+1])]
            peaks.append((min(0,float(part.min())),max(0,float(part.max()))))
    for col,(lo,hi) in enumerate(peaks):
        draw.line((col,128-126*hi,col,128-126*lo),fill='#7ce3c1')
    db = 20*np.log10(np.maximum(spec.T * (2/window.sum()),1e-10))
    top = max(-60, float(db.max()) - 4)
    colors = _LUT[np.clip((db-top+58)*(255/58),0,255).astype('uint8')]
    return Image.fromarray(colors), wave


def audio_preview(audio, native, temp_dir):
    result = dict(native.as_dict())
    try:
        data = audio["waveform"][0].detach().float().cpu().numpy()
        rate = int(audio["sample_rate"])
        spec, wave = plots(data, rate)
        os.makedirs(temp_dir, exist_ok=True)
        prefix = "ps_audio_" + uuid.uuid4().hex
        files = [prefix + suffix for suffix in ("_spec.png", "_wave.png")]
        for plot, name in zip((spec,wave),files):
            plot.save(os.path.join(temp_dir,name), compress_level=1)
        result["ps_v5_audio_plot"] = [{"files": files, "duration": data.shape[-1]/rate}]
    except Exception as exc:
        print(f"[Production Slate] Audio plot unavailable ({type(exc).__name__}). Native playback retained.")
    return result
