#!/bin/sh
# Disposable emulator only. Seeds v1 data, then installs 1.0.1 with -r, without clearing data.
set -eu
test "$(adb shell getprop ro.kernel.qemu | tr -d '\r')" = 1
test "$(adb shell getprop ro.build.version.sdk | tr -d '\r')" = 27
python android/scripts/upgrade_fixture.py
adb uninstall io.github.itisaether.horizon >/dev/null 2>&1 || true
adb install baseline/android/app/build/outputs/apk/debug/app-debug.apk
adb shell pm grant io.github.itisaether.horizon android.permission.READ_EXTERNAL_STORAGE
adb shell pm grant io.github.itisaether.horizon android.permission.WRITE_EXTERNAL_STORAGE
adb shell am start -W -n io.github.itisaether.horizon/.MainActivity
adb shell am force-stop io.github.itisaether.horizon
adb shell 'run-as io.github.itisaether.horizon mkdir -p files/editions shared_prefs'
adb shell "run-as io.github.itisaether.horizon sh -c 'cat > shared_prefs/settings.xml'" < android/app/build/upgrade-fixture/settings.xml
adb shell "run-as io.github.itisaether.horizon sh -c 'cat > files/catalog.json'" < android/app/build/upgrade-fixture/catalog.json
adb shell "run-as io.github.itisaether.horizon sh -c 'cat > files/editions/Horizon-upg12345-2026-12-19-01234567.epub'" < android/app/build/upgrade-fixture/Horizon-upg12345-2026-12-19-01234567.epub
adb shell mkdir -p /sdcard/Books
adb push android/app/build/upgrade-fixture/Horizon-upg12345-2026-12-19-01234567.epub /sdcard/Books/Horizon-upg12345-2026-12-19-01234567.epub
adb push android/app/build/upgrade-fixture/Horizon-upg12345-2026-12-19-01234567.epub /sdcard/Books/Horizon-test-unrelated.epub
adb install -r android/app/build/outputs/apk/debug/app-debug.apk
