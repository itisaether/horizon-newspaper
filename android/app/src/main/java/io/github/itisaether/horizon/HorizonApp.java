package io.github.itisaether.horizon;

import android.app.Application;
import android.content.SharedPreferences;
import android.os.Handler;
import android.os.Looper;
import io.github.itisaether.horizon.core.*;
import java.io.*;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public final class HorizonApp extends Application {
    interface Listener { void changed(); }
    final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    SharedPreferences prefs;
    Repository repository;
    ManifestData manifest;
    OwnedIssue local, pendingOpen;
    Issue accessIssue;
    boolean needPermission, refreshing, readWhenReady, autoOpen;
    volatile boolean busy;
    volatile boolean initialized;
    Issue afterRefresh;
    String status = "Проверяем свежий выпуск…";
    Listener listener;
    private final Network network = new Network();

    @Override public void onCreate() {
        super.onCreate(); prefs = getSharedPreferences("settings", 0);
        String token = prefs.getString("installToken", "");
        if (token.isEmpty()) { token = UUID.randomUUID().toString().replace("-", "").substring(0, 8); prefs.edit().putString("installToken", token).commit(); }
        try {
            repository = new Repository(new File(getFilesDir(), "editions"), new FileCatalog(new File(getFilesDir(), "catalog.json")), network, token);
        } catch (IOException e) { status = "Не удалось открыть хранилище приложения"; }
        refresh();
        initialized = true;
    }
    Issue current() { return manifest != null ? manifest.latest : local != null ? local.issue : null; }
    boolean keepLatest() { return prefs.getBoolean("keepLatest", true); }
    void changed() { if (listener != null) listener.changed(); }
    void refresh() {
        if (busy || repository == null) return;
        busy = true; refreshing = true; status = "Проверяем свежий выпуск…"; changed();
        worker.execute(() -> {
            OwnedIssue newest = null; ManifestData available = null; boolean online = false; String message;
            try {
                newest = repository.latest();
                final OwnedIssue early = newest; main.post(() -> { local = early; changed(); });
                String raw = network.manifest(); available = ManifestData.parse(raw);
                prefs.edit().putString("manifest", raw).commit(); online = true;
                message = available.latest.demo ? "Демонстрационный выпуск · не новости" : "Свежий выпуск готов";
            } catch (Exception e) {
                try { available = ManifestData.parse(prefs.getString("manifest", "")); } catch (Exception ignored) { }
                message = newest != null ? "Без сети: можно открыть сохранённый выпуск" : "Не удалось проверить выпуск. Подключитесь к Wi-Fi и повторите.";
            }
            final OwnedIssue found = newest; final ManifestData data = available; final boolean connected = online; final String text = message;
            main.post(() -> {
                local = found; manifest = data; busy = false; refreshing = false; status = text;
                boolean requested = readWhenReady; readWhenReady = false;
                if (afterRefresh != null) { Issue next = afterRefresh; afterRefresh = null; obtain(next); }
                else if (requested) {
                    if (!connected && local != null) { pendingOpen = local; changed(); }
                    else if (current() != null) obtain(current()); else changed();
                } else changed();
            });
        });
    }
    void receiveAndRead() {
        if (busy) {
            if (refreshing) { readWhenReady = true; status = "Проверяем выпуск, затем откроем его…"; changed(); }
            return;
        }
        if (current() == null) { readWhenReady = true; refresh(); } else obtain(current());
    }
    void obtain(Issue issue) {
        if (busy || repository == null) return;
        busy = true; autoOpen = true; status = "Готовим выпуск…"; changed();
        AndroidStorage storage = new AndroidStorage(this);
        worker.execute(() -> {
            try {
                Repository.Result result = repository.obtain(issue, keepLatest(), storage, value -> main.post(() -> { status = value; changed(); }));
                OwnedIssue newest = repository.latest();
                if (result.downloaded) storage.scan(result.file.scanPath);
                main.post(() -> {
                    busy = false; local = newest; if (autoOpen) pendingOpen = result.file;
                    status = result.warning.isEmpty() ? (result.downloaded ? "EPUB сохранён и готов к чтению" : "Выпуск уже получен") : result.warning;
                    changed();
                });
            } catch (AndroidStorage.AccessRequired e) {
                main.post(() -> { busy = false; accessIssue = issue; needPermission = e.permission; status = e.getMessage(); changed(); });
            } catch (Exception e) {
                main.post(() -> {
                    busy = false; status = e.getMessage() == null ? "Не удалось получить выпуск. Прежний EPUB сохранён." : e.getMessage();
                    if (autoOpen && e instanceof Network.Unavailable && local != null) { pendingOpen = local; status = "Без сети: открываем сохранённый выпуск " + local.issue.id; }
                    changed();
                });
            }
        });
    }
    void openLocal() {
        if (local == null || repository == null) return;
        // Already checked off the UI thread, before the manifest request. Never wait for a network timeout.
        autoOpen = false; readWhenReady = false; afterRefresh = null; pendingOpen = local; changed();
    }
    void requestIssue(Issue issue) { if (busy && refreshing) afterRefresh = issue; else obtain(issue); }
    File file(OwnedIssue record) throws IOException { return repository.privateFile(record); }
}
