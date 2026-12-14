from pathlib import Path

res = Path("android/app/src/main/res")
(res / "mipmap-anydpi-v26").mkdir(parents=True, exist_ok=True)
(res / "mipmap-anydpi").mkdir(parents=True, exist_ok=True)
(res / "drawable").mkdir(parents=True, exist_ok=True)
(res / "values").mkdir(parents=True, exist_ok=True)

# Modern minibus launcher mark, drawn natively as Android vector resources.
foreground = """<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="108dp" android:height="108dp"
    android:viewportWidth="108" android:viewportHeight="108">
    <path android:fillColor="#FFC928" android:pathData="M12,24 Q12,17 20,17 L88,17 Q96,17 96,25 L96,78 Q96,84 90,84 L18,84 Q12,84 12,78 Z"/>
    <path android:fillColor="#10243A" android:pathData="M19,32 Q19,26 26,26 L82,26 Q89,26 89,33 L89,57 L19,57 Z"/>
    <path android:fillColor="#DDF4FF" android:pathData="M24,32 L48,32 L48,52 L24,52 Z M53,32 L81,32 Q84,32 84,36 L84,52 L53,52 Z"/>
    <path android:fillColor="#FFFFFF" android:pathData="M18,59 L90,59 L90,73 Q90,78 85,78 L23,78 Q18,78 18,73 Z"/>
    <path android:fillColor="#10243A" android:pathData="M27,72a7,7 0,1 0,14 0a7,7 0,1 0,-14 0 M68,72a7,7 0,1 0,14 0a7,7 0,1 0,-14 0"/>
    <path android:fillColor="#FFC928" android:pathData="M19,61 L24,61 L24,67 L19,67 Z M84,61 L90,61 L90,67 L84,67 Z"/>
    <path android:fillColor="#10243A" android:pathData="M47,61 L61,61 L61,65 L47,65 Z"/>
    <path android:fillColor="#10243A" android:pathData="M35,18 L73,18 L73,22 L35,22 Z"/>
</vector>
"""
(res / "drawable" / "niquin_launcher_foreground.xml").write_text(foreground, encoding="utf-8")
(res / "values" / "niquin_icon_colors.xml").write_text("""<resources>
    <color name="niquin_icon_background">#10243A</color>
</resources>
""", encoding="utf-8")
adaptive = """<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@color/niquin_icon_background" />
    <foreground android:drawable="@drawable/niquin_launcher_foreground" />
</adaptive-icon>
"""
(res / "mipmap-anydpi-v26" / "ic_launcher.xml").write_text(adaptive, encoding="utf-8")
(res / "mipmap-anydpi-v26" / "ic_launcher_round.xml").write_text(adaptive, encoding="utf-8")
# Vector fallback for Android launchers that do not use adaptive icons.
(res / "mipmap-anydpi" / "ic_launcher.xml").write_text(foreground, encoding="utf-8")
(res / "mipmap-anydpi" / "ic_launcher_round.xml").write_text(foreground, encoding="utf-8")
print("Transportes Niquin launcher icon generated.")
