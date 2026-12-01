import sys
from pathlib import Path

# Точка входа Vercel для пакета в каталоге src.
sys.path.insert(0, str(Path(__file__).resolve().parent / "src"))

from backend.main import app as app
