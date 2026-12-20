package io.github.itisaether.horizon;

import io.github.itisaether.horizon.core.*;
import org.json.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.*;

final class FileCatalog implements Repository.Catalog {
    private final File file;
    FileCatalog(File file) { this.file = file; }
    @Override public List<OwnedIssue> load() throws IOException {
        List<OwnedIssue> result = new ArrayList<>(); if (!file.exists()) return result;
        if (file.length() > 4 * 1024 * 1024) throw new IOException("Каталог приложения слишком большой");
        try {
            JSONArray entries = new JSONArray(new String(Files.readAllBytes(file.toPath()), StandardCharsets.UTF_8));
            for (int i = 0; i < entries.length(); i++) result.add(OwnedIssue.from(entries.getJSONObject(i)));
            return result;
        } catch (JSONException e) { throw new IOException("Каталог приложения повреждён; файлы в Books не изменены", e); }
    }
    @Override public void save(List<OwnedIssue> records) throws IOException {
        File stage = File.createTempFile("catalog-", ".tmp", file.getParentFile());
        try {
            JSONArray entries = new JSONArray(); for (OwnedIssue record : records) entries.put(record.json());
            try (FileOutputStream out = new FileOutputStream(stage)) { out.write(entries.toString().getBytes(StandardCharsets.UTF_8)); out.getFD().sync(); }
            Files.move(stage.toPath(), file.toPath(), StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
        } catch (JSONException e) { throw new IOException("Не удалось записать каталог", e); }
        finally { stage.delete(); }
    }
}
