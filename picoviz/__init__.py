"""PicoViz: lightweight, self-contained molecular web visualizations.

Convert PDB/XTC/DCD/HDF5/... trajectories into small, dependency-free HTML pages that
render with a native WebGL viewer instead of a heavy CDN library.
"""

__version__ = "0.1.0"

from . import format, html, loader, quantize, scene  # noqa: F401,E402

__all__ = ["format", "html", "loader", "quantize", "scene", "__version__"]
