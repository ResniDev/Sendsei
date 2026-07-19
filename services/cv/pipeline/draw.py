"""Shared OpenCV drawing helpers for evidence frames and the review reel.

Pure rendering over data the pipeline already produced: hold polygons, limb
points, outlined labels. Draws nothing that is not in the input — no
measurements, no claims.
"""

from __future__ import annotations

import cv2
import numpy as np

POINT_NAMES = ("left_hand", "right_hand", "left_foot", "right_foot", "hip")
HOLD_COLOR = (60, 200, 255)
POINT_COLOR = {"left_hand": (0, 220, 0), "right_hand": (0, 220, 0),
               "left_foot": (255, 220, 0), "right_foot": (255, 220, 0),
               "hip": (255, 255, 255)}
POINT_RADIUS = 7


def draw_hold(img: np.ndarray, hold_id: str, poly_norm: np.ndarray) -> None:
    """Draw one hold polygon (normalized [x, y] rows) with its ID label."""
    h, w = img.shape[:2]
    pts = (poly_norm * [w, h]).astype(int)
    cv2.polylines(img, [pts], True, HOLD_COLOR, 2)
    cv2.putText(img, hold_id, tuple(pts[0]), cv2.FONT_HERSHEY_SIMPLEX, 0.6, HOLD_COLOR, 2)


def draw_point(img: np.ndarray, name: str, x_norm: float, y_norm: float) -> None:
    """Draw one limb/hip point in its fixed color."""
    h, w = img.shape[:2]
    cv2.circle(img, (int(x_norm * w), int(y_norm * h)), POINT_RADIUS, POINT_COLOR[name], -1)


def draw_outlined_text(img: np.ndarray, text: str, org: tuple[int, int],
                       scale: float = 1.1, thickness: int = 2,
                       color: tuple[int, int, int] = (255, 255, 255)) -> None:
    """White-on-black outlined label, the style used on evidence frames."""
    cv2.putText(img, text, org, cv2.FONT_HERSHEY_SIMPLEX, scale, (0, 0, 0), thickness + 3)
    cv2.putText(img, text, org, cv2.FONT_HERSHEY_SIMPLEX, scale, color, thickness)
