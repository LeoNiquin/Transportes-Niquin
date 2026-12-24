from pathlib import Path
import re

gradle = Path("android/app/build.gradle")
content = gradle.read_text(encoding="utf-8")
content, code_count = re.subn(r"versionCode\\s+\\d+", "versionCode 2", content, count=1)
content, name_count = re.subn(r"versionName\\s+['\"][^'\"]+['\"]", 'versionName "1.1.0"', content, count=1)
if code_count != 1 or name_count != 1:
    raise SystemExit("Could not safely set Android versionCode/versionName in app/build.gradle")
gradle.write_text(content, encoding="utf-8")
print("Android version set to 1.1.0 (versionCode 2).")
