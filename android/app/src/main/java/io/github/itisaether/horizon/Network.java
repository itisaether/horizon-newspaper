package io.github.itisaether.horizon;

import io.github.itisaether.horizon.core.*;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;

final class Network implements Repository.Transport {
    static final class Unavailable extends IOException { Unavailable(String message, Throwable cause) { super(message, cause); } }
    private HttpURLConnection connect(String address) throws IOException {
        URI uri = URI.create(address);
        for (int i = 0; i < 4; i++) {
            if (!Issue.safeUrl(uri)) throw new IOException("Недопустимый адрес загрузки");
            HttpURLConnection connection = (HttpURLConnection) uri.toURL().openConnection();
            connection.setConnectTimeout(10000); connection.setReadTimeout(15000); connection.setUseCaches(false);
            connection.setInstanceFollowRedirects(false); connection.setRequestProperty("User-Agent", "Horizon-Android/1.0.1");
            connection.setRequestProperty("Cache-Control", "no-cache"); connection.setRequestProperty("Accept-Encoding", "identity");
            int code;
            try { code = connection.getResponseCode(); } catch (IOException e) { connection.disconnect(); throw e; }
            if (code == 200) return connection;
            String next = connection.getHeaderField("Location"); connection.disconnect();
            if (next != null && (code == 301 || code == 302 || code == 303 || code == 307 || code == 308)) { uri = uri.resolve(next).normalize(); }
            else throw new IOException("Сервер ответил HTTP " + code);
        }
        throw new IOException("Слишком много перенаправлений");
    }
    String manifest() throws IOException {
        HttpURLConnection connection = null;
        try {
            connection = connect(Issue.BASE.resolve("manifest.json").toString());
            try (InputStream in = connection.getInputStream(); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
                byte[] buffer = new byte[8192]; int n;
                while ((n = in.read(buffer)) != -1) { if (out.size() + n > 2 * 1024 * 1024) throw new IOException("Слишком большой manifest.json"); out.write(buffer, 0, n); }
                return new String(out.toByteArray(), StandardCharsets.UTF_8);
            }
        } catch (IOException e) { throw new Unavailable("Не удалось связаться с газетой", e); }
        finally { if (connection != null) connection.disconnect(); }
    }
    @Override public void download(String url, File target, Repository.Progress progress) throws IOException {
        HttpURLConnection connection = null;
        try {
            connection = connect(url); long expected = connection.getContentLengthLong();
            if (expected > EpubVerifier.MAX_FILE) throw new IOException("EPUB слишком большой");
            try (InputStream in = connection.getInputStream(); FileOutputStream out = new FileOutputStream(target)) {
                byte[] buffer = new byte[16384]; long total = 0, last = System.currentTimeMillis(); int n, bucket = -1;
                while ((n = in.read(buffer)) != -1) {
                    total += n; if (total > EpubVerifier.MAX_FILE) throw new IOException("EPUB слишком большой"); out.write(buffer, 0, n);
                    int next = expected > 0 ? (int) (total * 10 / expected) : 0;
                    if (next != bucket && System.currentTimeMillis() - last > 1000) { progress.status("Скачиваем EPUB… " + total / 1024 + " КБ"); last = System.currentTimeMillis(); bucket = next; }
                }
                if (expected >= 0 && total != expected) throw new IOException("Загрузка оборвалась"); out.getFD().sync();
            }
        } catch (IOException e) { throw new Unavailable("EPUB не скачан. Проверьте соединение", e); }
        finally { if (connection != null) connection.disconnect(); }
    }
}
