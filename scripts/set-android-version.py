from pathlib import Path
import re

candidates = [
    Path("android/app/build.gradle"),
    Path("android/app/build.gradle.kts"),
]
gradle = next((path for path in candidates if path.is_file()), None)
if gradle is None:
    raise SystemExit("No se encontró android/app/build.gradle ni build.gradle.kts")

content = gradle.read_text(encoding="utf-8")

if gradle.name.endswith(".kts"):
    content, code_count = re.subn(r"versionCode\\s*=\\s*\\d+", "versionCode = 5", content, count=1)
    content, name_count = re.subn(r'versionName\\s*=\\s*"[^"]+"', 'versionName = "1.1.2"', content, count=1)
else:
    content, code_count = re.subn(r"versionCode\\s+\\d+", "versionCode 5", content, count=1)
    content, name_count = re.subn(r'versionName\\s+[\\'"][^\\'"]+[\\'"]', 'versionName "1.1.2"', content, count=1)

if code_count != 1 or name_count != 1:
    raise SystemExit(f"No se pudo actualizar la versión de forma segura en {gradle}")

gradle.write_text(content, encoding="utf-8")
print(f"Android version set to 1.1.2 (versionCode 5) in {gradle}.")
