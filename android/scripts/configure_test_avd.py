"""Configure only the disposable CI AVD before boot, avoiding letterboxed wm-size screenshots."""
import os
from pathlib import Path

avd = Path(os.environ['ANDROID_AVD_HOME']) / 'horizon-api27.avd' / 'config.ini'
settings = {'hw.lcd.width': '600', 'hw.lcd.height': '800', 'hw.lcd.density': '160'}
lines = [line for line in avd.read_text().splitlines() if line.split('=', 1)[0].strip() not in settings]
lines.extend(f'{key}={value}' for key, value in settings.items())
avd.write_text('\n'.join(lines) + '\n')
