from pathlib import Path
import re

path = Path("capacitor.config.ts")
text = path.read_text(encoding="utf-8")
text, count = re.subn(r'appId:\s*"[^"]+"', 'appId: "pe.niquin.transportesniquin.pasajeros"', text, count=1)
if count != 1:
    raise SystemExit("No se pudo configurar el ID de la app de pasajeros")
text, count = re.subn(r'appName:\s*"[^"]+"', 'appName: "Transportes Niquin Pasajeros"', text, count=1)
if count != 1:
    raise SystemExit("No se pudo configurar el nombre de la app de pasajeros")
path.write_text(text, encoding="utf-8")
print("Capacitor configurado para Transportes Niquin Pasajeros.")
