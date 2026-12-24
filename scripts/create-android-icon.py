from pathlib import Path

res = Path("android/app/src/main/res")
for folder in ("mipmap-anydpi-v26", "mipmap-anydpi", "drawable", "values"):
    (res / folder).mkdir(parents=True, exist_ok=True)

# Premium Transportes Niquin minibus emblem: midnight navy + champagne gold.
foreground = """<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="108dp" android:height="108dp"
    android:viewportWidth="108" android:viewportHeight="108">
    <path android:fillColor="#F2BC4B" android:pathData="M15,42 L23,25 Q26,19 34,18 L72,14 Q81,13 86,21 L96,42 L96,78 Q96,85 88,86 L22,91 Q14,91 13,82 Z"/>
    <path android:fillColor="#10243A" android:pathData="M24,39 L31,26 Q33,23 38,22 L70,19 Q77,18 80,24 L88,40 Z"/>
    <path android:fillColor="#CBE4EF" android:pathData="M31,36 L37,27 L55,25 L55,33 Z M59,24 L70,22 Q75,22 77,27 L82,34 L59,36 Z"/>
    <path android:fillColor="#F7F8F5" android:pathData="M19,45 L91,43 L91,75 Q91,80 85,81 L23,86 Q18,86 18,80 Z"/>
    <path android:fillColor="#173650" android:pathData="M22,51 L87,49 L87,68 L22,74 Z"/>
    <path android:fillColor="#F2BC4B" android:pathData="M22,48 L89,46 L89,51 L22,54 Z"/>
    <path android:fillColor="#DCEAF0" android:pathData="M28,55 L39,54 L39,68 L28,69 Z M44,53 L55,53 L55,67 L44,68 Z M60,52 L71,51 L71,66 L60,67 Z M76,51 L83,51 L83,65 L76,66 Z"/>
    <path android:fillColor="#F2BC4B" android:pathData="M17,72 L28,71 L28,78 L17,79 Z M81,67 L92,66 L92,73 L81,74 Z"/>
    <path android:fillColor="#10243A" android:pathData="M43,75 L66,73 L66,78 L43,80 Z"/>
    <path android:fillColor="#071522" android:pathData="M27,82a7,7 0,1 0,14 0a7,7 0,1 0,-14 0 M69,78a7,7 0,1 0,14 0a7,7 0,1 0,-14 0"/>
    <path android:fillColor="#D5E2E9" android:pathData="M31,82a3,3 0,1 0,6 0a3,3 0,1 0,-6 0 M73,78a3,3 0,1 0,6 0a3,3 0,1 0,-6 0"/>
</vector>
"""
(res / "drawable" / "niquin_launcher_foreground.xml").write_text(foreground, encoding="utf-8")
(res / "values" / "niquin_icon_colors.xml").write_text(
    '<resources><color name="niquin_icon_background">#0B1B2A</color></resources>\n',
    encoding="utf-8"
)
adaptive = """<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@color/niquin_icon_background" />
    <foreground android:drawable="@drawable/niquin_launcher_foreground" />
</adaptive-icon>
"""
(res / "mipmap-anydpi-v26" / "ic_launcher.xml").write_text(adaptive, encoding="utf-8")
(res / "mipmap-anydpi-v26" / "ic_launcher_round.xml").write_text(adaptive, encoding="utf-8")
(res / "mipmap-anydpi" / "ic_launcher.xml").write_text(foreground, encoding="utf-8")
(res / "mipmap-anydpi" / "ic_launcher_round.xml").write_text(foreground, encoding="utf-8")
print("Premium Transportes Niquin adaptive launcher icon generated.")
