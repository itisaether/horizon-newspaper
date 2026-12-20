package io.github.itisaether.horizon;

import android.app.Activity;
import android.content.Intent;
import android.os.Bundle;
import java.io.InputStream;

/** Test APK only. Verifies that an external UID can actually read the granted content URI. */
public final class ProbeReader extends Activity {
    static final String ACTION = "io.github.itisaether.horizon.TEST_EPUB_READ";
    @Override public void onCreate(Bundle bundle) {
        super.onCreate(bundle); int bytes = 0; String error = "";
        try (InputStream input = getContentResolver().openInputStream(getIntent().getData())) {
            if (input == null) throw new java.io.IOException("No stream"); byte[] buffer = new byte[8192]; int n;
            while ((n = input.read(buffer)) != -1) bytes += n;
        } catch (Exception e) { bytes = -1; error = e.toString(); }
        sendBroadcast(new Intent(ACTION).setPackage("io.github.itisaether.horizon").putExtra("bytes", bytes)
                .putExtra("uri", String.valueOf(getIntent().getData())).putExtra("flags", getIntent().getFlags()).putExtra("error", error));
        finish();
    }
}
