package io.github.itisaether.horizon.core;

import java.io.*;
import java.nio.file.Files;
import java.util.*;

/** A new file is committed before retention can touch any previous file. No directory-wide deletion. */
public final class Repository {
    public interface Catalog { List<OwnedIssue> load() throws IOException; void save(List<OwnedIssue> issues) throws IOException; }
    public interface Progress { void status(String text); }
    public interface Transport { void download(String url, File target, Progress progress) throws IOException; }
    public interface ExternalFiles {
        void prepare() throws IOException;
        OwnedIssue publish(Issue issue, File valid, String name, String hash) throws IOException;
        boolean removeOwned(OwnedIssue issue) throws IOException;
    }
    public static final class Result {
        public final OwnedIssue file; public final boolean downloaded; public final String warning;
        Result(OwnedIssue file, boolean downloaded, String warning) { this.file = file; this.downloaded = downloaded; this.warning = warning; }
    }
    private final File editions;
    private final Catalog catalog;
    private final Transport transport;
    private final String prefix;
    public Repository(File editions, Catalog catalog, Transport transport, String token) throws IOException {
        if (!token.matches("[a-z0-9]{8}")) throw new IOException("Некорректный идентификатор установки");
        this.editions = editions; this.catalog = catalog; this.transport = transport; this.prefix = "Horizon-" + token + "-";
        if (!editions.isDirectory() && !editions.mkdirs()) throw new IOException("Не удалось создать каталог приложения");
    }
    public File privateFile(OwnedIssue record) throws IOException {
        if (!record.name.startsWith(prefix) || !record.name.matches("Horizon-[a-z0-9]{8}-\\d{4}-\\d{2}-\\d{2}-[a-f0-9]{8}\\.epub")) throw new IOException("Файл не принадлежит этой установке");
        File result = new File(editions, record.name).getCanonicalFile();
        if (!editions.getCanonicalFile().equals(result.getParentFile())) throw new IOException("Недопустимый путь");
        return result;
    }
    public boolean usable(OwnedIssue record) {
        try { File f = privateFile(record); return f.isFile() && record.hash.equals(EpubVerifier.digest(new FileInputStream(f))); }
        catch (IOException e) { return false; }
    }
    public OwnedIssue latest() throws IOException {
        List<OwnedIssue> records = catalog.load(); records.sort(Comparator.comparing((OwnedIssue i) -> i.issue.id).reversed());
        for (OwnedIssue item : records) if (usable(item)) return item;
        return null;
    }
    public synchronized Result obtain(Issue issue, boolean keepOnlyLatest, ExternalFiles external, Progress progress) throws IOException {
        List<OwnedIssue> before = catalog.load();
        for (OwnedIssue item : before) if (item.issue.id.equals(issue.id) && usable(item)) return new Result(item, false, "");
        external.prepare();
        File stage = File.createTempFile("incoming-", ".part", editions); OwnedIssue added = null; boolean committed = false;
        try {
            progress.status("Скачиваем EPUB…"); transport.download(issue.epub, stage, progress);
            progress.status("Проверяем EPUB…"); String hash = EpubVerifier.verify(stage);
            String name = prefix + issue.id + "-" + UUID.randomUUID().toString().replace("-", "").substring(0, 8) + ".epub";
            progress.status("Сохраняем выпуск…"); added = external.publish(issue, stage, name, hash);
            Files.move(stage.toPath(), privateFile(added).toPath()); // No REPLACE_EXISTING.
            List<OwnedIssue> after = new ArrayList<>(before); after.add(added); catalog.save(after); committed = true;
            boolean newer = true;
            for (OwnedIssue old : before) if (old.issue.id.compareTo(issue.id) > 0) newer = false;
            String warning = "";
            if (keepOnlyLatest && newer && !before.isEmpty()) {
                List<OwnedIssue> retained = new ArrayList<>(); retained.add(added); List<OwnedIssue> removed = new ArrayList<>();
                for (OwnedIssue old : before) {
                    try {
                        privateFile(old); // Ownership gate before asking the platform to delete.
                        if (!external.removeOwned(old)) warning = "Изменённый пользователем файл оставлен в папке.";
                        removed.add(old); // Disown externally modified files, never retry deleting them.
                    } catch (IOException e) { retained.add(old); warning = "Не все прежние файлы удалось удалить; новый выпуск сохранён."; }
                }
                try {
                    catalog.save(retained);
                    for (OwnedIssue old : removed) { try { privateFile(old).delete(); } catch (IOException ignored) { /* Never outside app directory. */ } }
                } catch (IOException e) { warning = "Новый выпуск сохранён; очистка каталога будет повторена после следующей загрузки."; }
            }
            return new Result(added, true, warning);
        } finally {
            stage.delete();
            if (!committed && added != null) {
                try { external.removeOwned(added); } catch (IOException ignored) { /* Never touch previous files on rollback. */ }
                try { privateFile(added).delete(); } catch (IOException ignored) { }
            }
        }
    }
}
