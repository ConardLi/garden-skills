"""sound-studio: make, source, mix and deliver sound files.

Tier 0 (stdlib + ffmpeg): ff, mixgraph, deliver, sources, libs, report.
Tier 1 (+ numpy):         wav, dsp, meter, synth, recipes, score, sampler, png, analyze.
Tier 2 (+ pedalboard):    vst (Surge XT presets, sfizz).

Modules import their heavy dependencies lazily, so a missing tier never breaks a lower one.
"""
__version__ = "0.1.0"
SR = 48000
