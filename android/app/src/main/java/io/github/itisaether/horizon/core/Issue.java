package io.github.itisaether.horizon.core;

import org.json.JSONException;
import org.json.JSONObject;
import java.io.IOException;
import java.net.URI;
import java.time.LocalDate;

public final class Issue {
    public static final URI BASE = URI.create("https://itisaether.github.io/horizon-newspaper/");
    public final String id, title, epub, sha256;
    public final boolean demo;
    public Issue(String id, String title, String epub, boolean demo) throws IOException {
        this(id, title, epub, demo, "");
    }
    public Issue(String id, String title, String epub, boolean demo, String sha256) throws IOException {
        try {
            if (!id.matches("\\d{4}-\\d{2}-\\d{2}") || !LocalDate.parse(id).toString().equals(id)
                    || title.trim().isEmpty() || title.length() > 1000) throw new IllegalArgumentException();
            URI resolved = BASE.resolve(epub).normalize();
            if (!safeUrl(resolved) || !resolved.getPath().endsWith(".epub")) throw new IllegalArgumentException();
            if (sha256 == null || (!sha256.isEmpty() && !sha256.matches("[a-fA-F0-9]{64}"))) throw new IllegalArgumentException();
            this.id = id; this.title = title; this.epub = resolved.toString(); this.demo = demo;
            this.sha256 = sha256.toLowerCase(java.util.Locale.ROOT);
        } catch (RuntimeException e) { throw new IOException("Некорректная запись выпуска", e); }
    }
    public static boolean safeUrl(URI uri) {
        return "https".equals(uri.getScheme()) && "itisaether.github.io".equals(uri.getHost())
                && (uri.getPort() == -1 || uri.getPort() == 443) && uri.getUserInfo() == null
                && uri.getQuery() == null && uri.getFragment() == null
                && uri.getPath().startsWith(BASE.getPath()) && !uri.getPath().contains("/../")
                && !uri.getPath().contains("\\");
    }
    public JSONObject json() throws JSONException {
        JSONObject obj = new JSONObject().put("id", id).put("date", id).put("title", title).put("epub", epub).put("demo", demo);
        if (!sha256.isEmpty()) obj.put("sha256", sha256);
        return obj;
    }
    public static Issue from(JSONObject obj) throws IOException, JSONException {
        if (!(obj.get("id") instanceof String) || !(obj.get("date") instanceof String) || !(obj.get("title") instanceof String)
                || !(obj.get("epub") instanceof String) || !(obj.get("demo") instanceof Boolean) || !obj.getString("id").equals(obj.getString("date")))
            throw new IOException("Некорректная дата или demo");
        if (obj.has("sha256") && (!(obj.get("sha256") instanceof String) || !obj.getString("sha256").matches("[a-fA-F0-9]{64}")))
            throw new IOException("Некорректная SHA-256 выпуска");
        return new Issue(obj.getString("id"), obj.getString("title"), obj.getString("epub"), obj.getBoolean("demo"), obj.optString("sha256", ""));
    }
}
