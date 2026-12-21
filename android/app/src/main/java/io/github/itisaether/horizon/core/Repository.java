package io.github.itisaether.horizon.core;

import java.io.*;
import java.nio.file.Files;
import java.util.*;

/** A new file is committed before retention can touch any previous file. No directory-wide deletion. */
public final class Repository {
    public enum FileState { PRESENT, MISSING, MODIFIED, UNKNOWN }
    public enum Check { NEW, READY, UPDATE, RESTORE }
    public interface Catalog { List<OwnedIssue> load() throws IOException; void save(List<OwnedIssue> issues) throws IOException; }
    public interface Progress { void status(String text); }
    public interface Transport { void download(String url, File target, Progress progress) throws IOException; }
    public interface ExternalFiles {
        FileState inspect(OwnedIssue issue) throws IOException;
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
        List<OwnedIssue> records = catalog.load(); Collections.reverse(records);
        records.sort(Comparator.comparing((OwnedIssue i) -> i.issue.id).reversed());
        for (OwnedIssue item : records) if (usable(item)) return item;
        return null;
    }
    public synchronized Result obtain(Issue issue, boolean keepOnlyLatest, ExternalFiles external, Progress progress) throws IOException {
        return obtain(issue, keepOnlyLatest, external, progress, false);
    }
    private OwnedIssue newestRecord(Issue issue, List<OwnedIssue> records) {
        for (int i = records.size() - 1; i >= 0; i--) if (records.get(i).issue.id.equals(issue.id)) return records.get(i);
        return null;
    }
    private FileState inspect(ExternalFiles external, OwnedIssue record) {
        try { privateFile(record); return external.inspect(record); }
        catch (IOException e) { return FileState.UNKNOWN; }
    }
    public synchronized Check check(Issue issue, ExternalFiles external) throws IOException {
        OwnedIssue record = newestRecord(issue, catalog.load());
        if (record == null) return Check.NEW;
        if (!usable(record)) return Check.RESTORE;
        if (!issue.sha256.isEmpty() && !issue.sha256.equals(record.hash)) return Check.UPDATE;
        FileState state = inspect(external, record);
        return state == FileState.MISSING || state == FileState.MODIFIED ? Check.RESTORE : Check.READY;
    }
    private String cleanup(List<OwnedIssue> records, OwnedIssue added, boolean keepOnlyLatest, boolean downloaded, ExternalFiles external) {
        boolean newest = true;
        for (OwnedIssue record : records) if (record.issue.id.compareTo(added.issue.id) > 0) newest = false;
        List<OwnedIssue> retained = new ArrayList<>(), removed = new ArrayList<>();
        String warning = "";
        for (OwnedIssue old : records) {
            if (old == added || (!old.issue.id.equals(added.issue.id) && !(downloaded && keepOnlyLatest && newest))) { retained.add(old); continue; }
            try {
                privateFile(old);
                if (!external.removeOwned(old)) warning = "Изменённый пользователем файл оставлен в папке.";
                removed.add(old);
            } catch (IOException e) { retained.add(old); warning = "Не все прежние файлы удалось удалить; новый выпуск сохранён. Повторите получение для очистки."; }
        }
        if (!removed.isEmpty()) try {
            catalog.save(retained);
            for (OwnedIssue old : removed) { try { privateFile(old).delete(); } catch (IOException ignored) { } }
        } catch (IOException e) { warning = "Новый выпуск сохранён; очистка каталога будет повторена при получении."; }
        return warning;
    }
    public synchronized Result obtain(Issue issue, boolean keepOnlyLatest, ExternalFiles external, Progress progress, boolean force) throws IOException {
        List<OwnedIssue> before = catalog.load();
        OwnedIssue existing = newestRecord(issue, before);
        FileState state = existing == null ? FileState.MISSING : inspect(external, existing);
        boolean reusable = existing != null && usable(existing) && (issue.sha256.isEmpty() || issue.sha256.equals(existing.hash))
                && (state == FileState.PRESENT || state == FileState.UNKNOWN);
        if (!force && reusable) {
            String warning = cleanup(before, existing, keepOnlyLatest, state == FileState.PRESENT, external);
            if (state == FileState.UNKNOWN && warning.isEmpty()) warning = "Открываем проверенную копию; доступность папки сейчас проверить не удалось.";
            return new Result(existing, false, warning);
        }
        external.prepare();
        File stage = File.createTempFile("incoming-", ".part", editions); OwnedIssue added = null; boolean committed = false;
        try {
            progress.status("Скачиваем EPUB…"); transport.download(issue.epub, stage, progress);
            progress.status("Проверяем EPUB…"); String hash = EpubVerifier.verify(stage);
            if (!issue.sha256.isEmpty() && !issue.sha256.equals(hash)) throw new IOException("SHA-256 EPUB не совпадает с manifest. Прежний выпуск сохранён; обновите список и повторите.");
            // A forced transfer of identical bytes need not create another export.
            if (reusable && state == FileState.PRESENT && hash.equals(existing.hash))
                return new Result(existing, true, cleanup(before, existing, keepOnlyLatest, true, external));
            String name = prefix + issue.id + "-" + UUID.randomUUID().toString().replace("-", "").substring(0, 8) + ".epub";
            progress.status("Сохраняем выпуск…"); added = external.publish(issue, stage, name, hash);
            Files.move(stage.toPath(), privateFile(added).toPath()); // No REPLACE_EXISTING.
            List<OwnedIssue> after = new ArrayList<>(before); after.add(added); catalog.save(after); committed = true;
            String warning = cleanup(after, added, keepOnlyLatest, true, external);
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
