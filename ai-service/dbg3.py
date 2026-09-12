import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "src"))

import cv2
import numpy as np

rng = np.random.default_rng(7)
size = 128
y, x = np.mgrid[0:size, 0:size].astype(np.float64)
print("grid shapes:", y.shape, x.shape, x.dtype)
img = 0.5 + 0.3 * np.sin(x / 9 + rng.uniform(0, 6)) * np.cos(y / 11 + rng.uniform(0, 6))
print("pre-circle std:", img.std())
cx, cy, r, v = (rng.uniform(0, size) for _ in range(4))
print("circle args:", (int(cx), int(cy)), int(r * size / 12) + 2, float(v))
cv2.circle(img, (int(cx), int(cy)), int(r * size / 12) + 2, float(v), -1)
print("post-circle std:", img.std())
