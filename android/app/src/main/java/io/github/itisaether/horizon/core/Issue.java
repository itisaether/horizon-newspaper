package io.github.itisaether.horizon.core;

import org.json.JSONException;
import org.json.JSONObject;
import java.io.IOException;
import java.net.URI;
import java.time.LocalDate;

public final class Issue {
    public static final URI BASE = URI.create("https://itisaether.github.io/horizon-newspaper/");
    public final String id, title, epub;
    public final boolean demo;
    public Issue(String id, String title, String epub, boolean demo) throws IOException {
        try {
            if (!id.matches("\\d{4}-\\d{2}-\\d{2}") || !LocalDate.parse(id).toString().equals(id)
                    || title.trim().isEmpty() || title.length() > 1000) throw new IllegalArgumentException();
            URI resolved = BASE.resolve(epub).normalize();
            if (!safeUrl(resolved) || !resolved.getPath().endsWith(".epub")) throw new IllegalArgumentException();
            this.id = id; this.title = title; this.epub = resolved.toString(); this.demo = demo;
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
        return new JSONObject().put("id", id).put("date", id).put("title", title).put("epub", epub).put("demo", demo);
    }
    public static Issue from(JSONObject obj) throws IOException, JSONException {
        if (!(obj.get("id") instanceof String) || !(obj.get("date") instanceof String) || !(obj.get("title") instanceof String)
                || !(obj.get("epub") instanceof String) || !(obj.get("demo") instanceof Boolean) || !obj.getString("id").equals(obj.getString("date")))
            throw new IOException("Некорректная дата или demo");
        return new Issue(obj.getString("id"), obj.getString("title"), obj.getString("epub"), obj.getBoolean("demo"));
    }
}
