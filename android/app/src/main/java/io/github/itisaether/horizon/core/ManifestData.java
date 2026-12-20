package io.github.itisaether.horizon.core;

import org.json.JSONArray;
import org.json.JSONObject;
import java.io.IOException;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;

public final class ManifestData {
    public final List<Issue> issues;
    public final Issue latest;
    private ManifestData(List<Issue> issues, Issue latest) { this.issues = issues; this.latest = latest; }
    public static ManifestData parse(String source) throws IOException {
        if (source.length() > 2 * 1024 * 1024) throw new IOException("Слишком большой manifest.json");
        try {
            JSONObject root = new JSONObject(source);
            if (!(root.get("schema_version") instanceof Integer) || root.getInt("schema_version") != 1)
                throw new IOException("Неизвестный формат manifest.json");
            JSONArray entries = root.getJSONArray("issues");
            if (entries.length() < 1 || entries.length() > 10000) throw new IOException("Некорректный архив");
            List<Issue> issues = new ArrayList<>(); HashSet<String> ids = new HashSet<>(); Issue latest = null;
            String latestId = root.getString("latest");
            for (int i = 0; i < entries.length(); i++) {
                Issue issue = Issue.from(entries.getJSONObject(i));
                if (!ids.add(issue.id)) throw new IOException("Повтор выпуска в manifest.json");
                issues.add(issue); if (issue.id.equals(latestId)) latest = issue;
            }
            issues.sort(Comparator.comparing((Issue i) -> i.id).reversed());
            if (latest == null || !latest.id.equals(issues.get(0).id)) throw new IOException("Некорректный последний выпуск");
            return new ManifestData(issues, latest);
        } catch (org.json.JSONException | RuntimeException e) { throw new IOException("Не удалось прочитать manifest.json", e); }
    }
}
