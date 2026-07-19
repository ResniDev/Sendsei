"""Deterministic evidence pipeline: landmarks + holds -> cv_evidence.json.

Stages (each inspectable, no narrative output):
  io        load landmark dumps and hold maps into typed tracks
  smoothing Savitzky-Golay on high-visibility spans, raw kept alongside
  contacts  limb-point / hold-polygon overlap -> contact events
  phases    contact-state changes -> phases with evidence quality
  metrics   observable 2D measurements per phase
  topout    truncate analysis at the top-out (the descent is not climbing)
  timeline  deterministic per-phase flags + key-moment ranking
  evidence  assemble contract-valid CvEvidence + annotated frames
"""

PIPELINE_VERSION = "cv-0.2.0"
