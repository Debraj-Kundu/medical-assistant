"""Run: python test_keys.py"""
import os
import tempfile
from pathlib import Path

import keys

keys.STATE_DIR = Path(tempfile.mkdtemp())
os.environ["X_KEY"] = "a, b ,c"
assert keys.keys("X_KEY") == ["a", "b", "c"]
firsts = [keys.rotated("X_KEY")[0] for _ in range(6)]
assert firsts == ["a", "b", "c", "a", "b", "c"], firsts
assert keys.rotated("X_KEY") == ["a", "b", "c"]  # backups follow in order
os.environ["Y_KEY"] = "only"
assert keys.rotated("Y_KEY") == ["only"]
os.environ["Z_KEY"] = ""
assert keys.rotated("Z_KEY") == []
print("keys ok")
