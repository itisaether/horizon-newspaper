package io.github.itisaether.horizon.core;

import org.junit.*;
import org.junit.rules.TemporaryFolder;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.*;
import java.util.zip.*;
import static org.junit.Assert.*;

public class DownloaderTest {
    @Rule public TemporaryFolder temp = new TemporaryFolder();
    private final String container = "<?xml version=\"1.0\"?><container xmlns=\"urn:oasis:names:tc:opendocument:xmlns:container\"><rootfiles><rootfile full-path=\"OEBPS/content.opf\"/></rootfiles></container>";
    private final String opf = "<package xmlns=\"http://www.idpf.org/2007/opf\" version=\"2.0\"><metadata/><manifest><item id=\"c\" href=\"chapter.xhtml\" media-type=\"application/xhtml+xml\"/></manifest><spine><itemref idref=\"c\"/></spine></package>";
    private byte[] epub() throws Exception { return epub(container, opf, "hello", null); }
    private byte[] epub(String meta, String packageXml, String chapter, String extra) throws Exception {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        try (ZipOutputStream zip = new ZipOutputStream(out)) {
            entry(zip, "mimetype", "application/epub+zip"); entry(zip, "META-INF/container.xml", meta);
            entry(zip, "OEBPS/content.opf", packageXml);
            if (chapter != null) entry(zip, "OEBPS/chapter.xhtml", chapter);
            if (extra != null) entry(zip, extra, "extra");
        }
        return out.toByteArray();
    }
    private void entry(ZipOutputStream zip, String path, String text) throws Exception {
        byte[] bytes = text.getBytes(StandardCharsets.UTF_8); CRC32 crc = new CRC32(); crc.update(bytes);
        ZipEntry entry = new ZipEntry(path); entry.setMethod(ZipEntry.STORED); entry.setSize(bytes.length); entry.setCompressedSize(bytes.length); entry.setCrc(crc.getValue());
        zip.putNextEntry(entry); zip.write(bytes); zip.closeEntry();
    }
    private File file(byte[] bytes) throws Exception { File f = temp.newFile(); Files.write(f.toPath(), bytes); return f; }
    private Issue issue(String id) throws IOException { return new Issue(id, "Выпуск " + id, "issues/" + id + ".epub", true); }
    private String manifest(String latest, String entries) { return "{\"schema_version\":1,\"latest\":\"" + latest + "\",\"issues\":[" + entries + "]}"; }
    @Test public void realManifestContractAndSorting() throws Exception {
        ManifestData data = ManifestData.parse(manifest("2026-12-20", issue("2026-12-19").json() + "," + issue("2026-12-20").json()));
        assertEquals("2026-12-20", data.latest.id); assertEquals(data.latest, data.issues.get(0));
    }
    @Test public void rejectIncorrectLatestAndDuplicates() throws Exception {
        String old = issue("2026-12-19").json().toString(), newer = issue("2026-12-20").json().toString();
        assertThrows(IOException.class, () -> ManifestData.parse(manifest("2026-12-18", old)));
        assertThrows(IOException.class, () -> ManifestData.parse(manifest("2026-12-19", old + "," + old)));
        assertThrows(IOException.class, () -> ManifestData.parse(manifest("2026-12-19", old + "," + newer)));
        assertThrows(IOException.class, () -> ManifestData.parse("{\"schema_version\":true}"));
        assertThrows(IOException.class, () -> ManifestData.parse("not json"));
    }
    @Test public void rejectDatesAndUntrustedUrls() {
        for (String url : Arrays.asList("http://itisaether.github.io/horizon-newspaper/a.epub", "https://evil.org/a.epub", "../a.epub", "issues/%2e%2e/%2e%2e/a.epub", "issues/a.epub#x", "https://user@itisaether.github.io/horizon-newspaper/a.epub"))
            assertThrows(url, IOException.class, () -> new Issue("2026-12-19", "Газета", url, false));
        assertThrows(IOException.class, () -> issue("2026-02-30"));
        assertThrows(IOException.class, () -> issue("../2026-12-19"));
    }
    @Test public void validEpubAndDigest() throws Exception { assertEquals(64, EpubVerifier.verify(file(epub())).length()); }
    @Test public void existingWebsiteManifestAndEpubRemainCompatible() throws Exception {
        File site = new File(System.getProperty("horizon.site", "../_site")); File manifest = new File(site, "manifest.json");
        Assume.assumeTrue("Run python scripts/build.py before Android tests", manifest.isFile());
        ManifestData data = ManifestData.parse(new String(Files.readAllBytes(manifest.toPath()), StandardCharsets.UTF_8));
        for (Issue edition : data.issues) {
            String path = java.net.URI.create(edition.epub).getPath().substring(Issue.BASE.getPath().length());
            assertEquals(edition.sha256, EpubVerifier.verify(new File(site, path)));
        }
    }
    @Test public void truncatedZipIsRejected() throws Exception { byte[] data = epub(); assertThrows(IOException.class, () -> EpubVerifier.verify(file(Arrays.copyOf(data, data.length - 40)))); }
    @Test public void crcCorruptionIsRejected() throws Exception {
        byte[] data = epub(); byte[] word = "hello".getBytes(StandardCharsets.UTF_8);
        for (int i = 0; i < data.length - word.length; i++) if (data[i] == 'h' && data[i + 1] == 'e' && data[i + 2] == 'l') { data[i] = 'H'; break; }
        assertThrows(IOException.class, () -> EpubVerifier.verify(file(data)));
    }
    @Test public void missingChapterAndInvalidSpineAreRejected() throws Exception {
        assertThrows(IOException.class, () -> EpubVerifier.verify(file(epub(container, opf, null, null))));
        assertThrows(IOException.class, () -> EpubVerifier.verify(file(epub(container, opf.replace("idref=\"c\"", "idref=\"missing\""), "hello", null))));
    }
    @Test public void zipTraversalAndExternalXmlAreRejected() throws Exception {
        assertThrows(IOException.class, () -> EpubVerifier.verify(file(epub(container, opf, "hello", "../outside"))));
        assertThrows(IOException.class, () -> EpubVerifier.verify(file(epub("<!DOCTYPE container [<!ENTITY x SYSTEM 'file:///secret'>]>" + container, opf, "hello", null))));
    }
    @Test public void htmlErrorIsNotEpub() throws Exception { assertThrows(IOException.class, () -> EpubVerifier.verify(file("<html>404 not found</html>".getBytes(StandardCharsets.UTF_8)))); }

    private static final class Catalog implements Repository.Catalog {
        List<OwnedIssue> entries = new ArrayList<>(); int saves, failAt;
        public List<OwnedIssue> load() { return new ArrayList<>(entries); }
        public void save(List<OwnedIssue> next) throws IOException { if (++saves == failAt) throw new IOException("disk full"); entries = new ArrayList<>(next); }
    }
    private final class Transport implements Repository.Transport {
        int downloads; byte[] content; boolean fail;
        Transport() throws Exception { content = epub(); }
        public void download(String url, File target, Repository.Progress progress) throws IOException { downloads++; Files.write(target.toPath(), content); if (fail) throw new IOException("offline"); }
    }
    private static final class Destination implements Repository.ExternalFiles {
        Map<String, byte[]> files = new HashMap<>(); int removed; boolean denied, writeFail, deleteFail; Catalog catalog;
        public Repository.FileState inspect(OwnedIssue item) throws IOException {
            if (denied) return Repository.FileState.UNKNOWN;
            byte[] data = files.get(item.name);
            if (data == null) return Repository.FileState.MISSING;
            return item.hash.equals(EpubVerifier.digest(new ByteArrayInputStream(data))) ? Repository.FileState.PRESENT : Repository.FileState.MODIFIED;
        }
        public void prepare() throws IOException { if (denied) throw new IOException("permission denied"); }
        public OwnedIssue publish(Issue issue, File valid, String name, String hash) throws IOException {
            if (writeFail) throw new IOException("storage full"); if (files.containsKey(name)) throw new IOException("file exists");
            files.put(name, Files.readAllBytes(valid.toPath())); return new OwnedIssue(issue, name, "content://test/" + name, "", hash);
        }
        public boolean removeOwned(OwnedIssue item) throws IOException {
            if (deleteFail) throw new IOException("revoked");
            if (catalog != null) assertTrue("new receipt committed before removal", catalog.entries.size() >= 2);
            byte[] data = files.get(item.name); if (data == null) return true;
            if (!item.hash.equals(EpubVerifier.digest(new ByteArrayInputStream(data)))) return false;
            files.remove(item.name); removed++; return true;
        }
    }
    private final Repository.Progress quiet = status -> { };
    @Test public void cacheAvoidsNetworkAndPermissionEvenOffline() throws Exception {
        Catalog c = new Catalog(); Transport t = new Transport(); Destination d = new Destination(); Repository r = new Repository(temp.newFolder(), c, t, "1234abcd");
        OwnedIssue original = r.obtain(issue("2026-12-19"), true, d, quiet).file;
        t.fail = true; d.denied = true; assertSame(original, r.obtain(issue("2026-12-19"), true, d, quiet).file); assertEquals(1, t.downloads);
    }
    @Test public void denyPermissionBeforeDownloadingAnything() throws Exception {
        Catalog c = new Catalog(); Transport t = new Transport(); Destination d = new Destination(); d.denied = true;
        Repository r = new Repository(temp.newFolder(), c, t, "1234abcd"); assertThrows(IOException.class, () -> r.obtain(issue("2026-12-19"), true, d, quiet)); assertEquals(0, t.downloads);
    }
    @Test public void newSuccessDeletesOnlyLedgerOwnedAfterCommit() throws Exception {
        Catalog c = new Catalog(); Transport t = new Transport(); Destination d = new Destination(); Repository r = new Repository(temp.newFolder(), c, t, "1234abcd");
        OwnedIssue old = r.obtain(issue("2026-12-19"), true, d, quiet).file; d.files.put("user.epub", "user".getBytes()); d.catalog = c;
        OwnedIssue newer = r.obtain(issue("2026-12-20"), true, d, quiet).file;
        assertFalse(d.files.containsKey(old.name)); assertTrue(d.files.containsKey(newer.name)); assertTrue(d.files.containsKey("user.epub")); assertEquals(1, c.entries.size()); assertFalse(r.privateFile(old).exists());
    }
    @Test public void invalidNewDownloadNeverDeletesPrevious() throws Exception {
        Catalog c = new Catalog(); Transport t = new Transport(); Destination d = new Destination(); Repository r = new Repository(temp.newFolder(), c, t, "1234abcd");
        OwnedIssue old = r.obtain(issue("2026-12-19"), true, d, quiet).file; t.content = new byte[200];
        assertThrows(IOException.class, () -> r.obtain(issue("2026-12-20"), true, d, quiet)); assertTrue(r.usable(old)); assertTrue(d.files.containsKey(old.name)); assertEquals(0, d.removed); assertEquals(1, c.entries.size());
    }
    @Test public void interruptedDownloadNeverDeletesPrevious() throws Exception {
        Catalog c = new Catalog(); Transport t = new Transport(); Destination d = new Destination(); Repository r = new Repository(temp.newFolder(), c, t, "1234abcd");
        OwnedIssue old = r.obtain(issue("2026-12-19"), true, d, quiet).file; t.fail = true;
        assertThrows(IOException.class, () -> r.obtain(issue("2026-12-20"), true, d, quiet)); assertTrue(r.usable(old)); assertEquals(0, d.removed);
    }
    @Test public void failedExportNeverDeletesPrevious() throws Exception {
        Catalog c = new Catalog(); Transport t = new Transport(); Destination d = new Destination(); Repository r = new Repository(temp.newFolder(), c, t, "1234abcd");
        OwnedIssue old = r.obtain(issue("2026-12-19"), true, d, quiet).file; d.writeFail = true;
        assertThrows(IOException.class, () -> r.obtain(issue("2026-12-20"), true, d, quiet)); assertTrue(r.usable(old)); assertTrue(d.files.containsKey(old.name)); assertEquals(0, d.removed);
    }
    @Test public void failedCatalogCommitRollsBackOnlyNewExport() throws Exception {
        Catalog c = new Catalog(); Transport t = new Transport(); Destination d = new Destination(); Repository r = new Repository(temp.newFolder(), c, t, "1234abcd");
        OwnedIssue old = r.obtain(issue("2026-12-19"), true, d, quiet).file; c.failAt = c.saves + 1;
        assertThrows(IOException.class, () -> r.obtain(issue("2026-12-20"), true, d, quiet)); assertTrue(r.usable(old)); assertEquals(Collections.singleton(old.name), d.files.keySet()); assertEquals(1, c.entries.size());
    }
    @Test public void userModifiedFileIsDisownedAndNeverDeleted() throws Exception {
        Catalog c = new Catalog(); Transport t = new Transport(); Destination d = new Destination(); Repository r = new Repository(temp.newFolder(), c, t, "1234abcd");
        OwnedIssue old = r.obtain(issue("2026-12-19"), true, d, quiet).file; d.files.put(old.name, "User replacement".getBytes());
        Repository.Result result = r.obtain(issue("2026-12-20"), true, d, quiet); assertTrue(d.files.containsKey(old.name)); assertFalse(result.warning.isEmpty()); assertEquals(1, c.entries.size());
    }
    @Test public void archiveNeverEvictsNewerIssue() throws Exception {
        Catalog c = new Catalog(); Transport t = new Transport(); Destination d = new Destination(); Repository r = new Repository(temp.newFolder(), c, t, "1234abcd");
        r.obtain(issue("2026-12-20"), true, d, quiet); r.obtain(issue("2026-12-19"), true, d, quiet);
        assertEquals(2, c.entries.size()); assertEquals("2026-12-20", r.latest().issue.id); assertEquals(0, d.removed);
    }
    @Test public void retainingArchiveAndCleanupFailureKeepNewUsable() throws Exception {
        Catalog c = new Catalog(); Transport t = new Transport(); Destination d = new Destination(); Repository r = new Repository(temp.newFolder(), c, t, "1234abcd");
        r.obtain(issue("2026-12-19"), false, d, quiet); r.obtain(issue("2026-12-20"), false, d, quiet); assertEquals(2, c.entries.size());
        d.deleteFail = true; Repository.Result result = r.obtain(issue("2026-12-21"), true, d, quiet); assertTrue(r.usable(result.file)); assertEquals(3, c.entries.size()); assertFalse(result.warning.isEmpty());
    }
    @Test public void privatePathCannotEscapeOrCrossInstall() throws Exception {
        Repository r = new Repository(temp.newFolder(), new Catalog(), new Transport(), "1234abcd");
        assertThrows(IOException.class, () -> r.privateFile(new OwnedIssue(issue("2026-12-19"), "../user.epub", "", "", "")));
        assertThrows(IOException.class, () -> r.privateFile(new OwnedIssue(issue("2026-12-19"), "Horizon-aaaaaaaa-2026-12-19-12345678.epub", "", "", "")));
    }
    private Issue revision(String id, byte[] bytes) throws Exception {
        return new Issue(id, "Выпуск " + id, "issues/" + id + ".epub", false, EpubVerifier.digest(new ByteArrayInputStream(bytes)));
    }
    @Test public void optionalChecksumIsStrictAndOldRecordsStillParse() throws Exception {
        Issue old = issue("2026-12-19"); assertEquals("", Issue.from(old.json()).sha256);
        String hash = revision(old.id, epub()).sha256;
        assertEquals(hash, Issue.from(old.json().put("sha256", hash.toUpperCase(Locale.ROOT))).sha256);
        for (Object bad : Arrays.asList("", "xyz", String.join("", Collections.nCopies(63, "a")), true, 123, org.json.JSONObject.NULL)) {
            assertThrows(IOException.class, () -> Issue.from(old.json().put("sha256", bad)));
        }
        OwnedIssue receipt = new OwnedIssue(old, "legacy", "file:///Books/legacy.epub", "", hash);
        assertEquals("", OwnedIssue.from(receipt.json()).issue.sha256);
        assertEquals(hash, OwnedIssue.from(receipt.json()).hash);
    }
    @Test public void sameDateRevisionReplacesOldEvenWhenKeepingArchive() throws Exception {
        Catalog c = new Catalog(); Transport t = new Transport(); Destination d = new Destination(); Repository r = new Repository(temp.newFolder(), c, t, "1234abcd");
        Issue first = revision("2026-12-21", t.content); OwnedIssue old = r.obtain(first, false, d, quiet).file;
        assertEquals(Repository.Check.READY, r.check(first, d));
        t.content = epub(container, opf, "corrected story", null); Issue corrected = revision(first.id, t.content);
        assertEquals(Repository.Check.UPDATE, r.check(corrected, d));
        OwnedIssue next = r.obtain(corrected, false, d, quiet).file;
        assertNotEquals(old.hash, next.hash); assertEquals(1, c.entries.size()); assertEquals(Collections.singleton(next.name), d.files.keySet());
        assertEquals(next, r.latest()); assertFalse(r.privateFile(old).exists());
        assertSame(next, r.obtain(corrected, false, d, quiet).file); assertEquals(2, t.downloads);
    }
    @Test public void wrongChecksumNeverReplacesPrevious() throws Exception {
        Catalog c = new Catalog(); Transport t = new Transport(); Destination d = new Destination(); Repository r = new Repository(temp.newFolder(), c, t, "1234abcd");
        Issue original = revision("2026-12-21", t.content); OwnedIssue old = r.obtain(original, true, d, quiet).file;
        Issue advertised = revision(original.id, epub(container, opf, "different server revision", null));
        assertThrows(IOException.class, () -> r.obtain(advertised, true, d, quiet));
        assertTrue(r.usable(old)); assertEquals(Collections.singleton(old.name), d.files.keySet()); assertEquals(0, d.removed);
    }
    @Test public void missingPublicOrPrivateFileIsDownloadedAgain() throws Exception {
        Catalog c = new Catalog(); Transport t = new Transport(); Destination d = new Destination(); Repository r = new Repository(temp.newFolder(), c, t, "1234abcd");
        Issue current = revision("2026-12-21", t.content); OwnedIssue old = r.obtain(current, true, d, quiet).file;
        d.files.remove(old.name); assertEquals(Repository.Check.RESTORE, r.check(current, d));
        OwnedIssue restored = r.obtain(current, true, d, quiet).file; assertEquals(2, t.downloads);
        assertEquals(Collections.singleton(restored.name), d.files.keySet()); assertEquals(1, c.entries.size());
        assertTrue(r.privateFile(restored).delete()); assertEquals(Repository.Check.RESTORE, r.check(current, d));
        OwnedIssue next = r.obtain(current, true, d, quiet).file;
        assertEquals(3, t.downloads); assertEquals(Collections.singleton(next.name), d.files.keySet()); assertEquals(1, c.entries.size());
    }
    @Test public void forcedSameBytesTransferDoesNotCreateDuplicate() throws Exception {
        Catalog c = new Catalog(); Transport t = new Transport(); Destination d = new Destination(); Repository r = new Repository(temp.newFolder(), c, t, "1234abcd");
        Issue current = revision("2026-12-21", t.content); OwnedIssue old = r.obtain(current, false, d, quiet).file;
        assertSame(old, r.obtain(current, false, d, quiet, true).file);
        assertEquals(2, t.downloads); assertEquals(Collections.singleton(old.name), d.files.keySet()); assertEquals(1, c.entries.size());
        t.fail = true; assertThrows(IOException.class, () -> r.obtain(current, false, d, quiet, true)); assertTrue(r.usable(old));
    }
    @Test public void cleanupRetryUsesNewReceiptWithoutAnotherDownload() throws Exception {
        Catalog c = new Catalog(); Transport t = new Transport(); Destination d = new Destination(); Repository r = new Repository(temp.newFolder(), c, t, "1234abcd");
        OwnedIssue old = r.obtain(revision("2026-12-21", t.content), false, d, quiet).file;
        t.content = epub(container, opf, "new", null); Issue current = revision(old.issue.id, t.content); d.deleteFail = true;
        Repository.Result result = r.obtain(current, false, d, quiet); assertFalse(result.warning.isEmpty());
        assertEquals(result.file, r.latest()); assertEquals(2, c.entries.size());
        d.deleteFail = false; assertSame(result.file, r.obtain(current, false, d, quiet).file);
        assertEquals(2, t.downloads); assertEquals(1, c.entries.size()); assertEquals(Collections.singleton(result.file.name), d.files.keySet());
    }
    @Test public void modifiedSameIssueAndUnrelatedBooksStayUntouched() throws Exception {
        Catalog c = new Catalog(); Transport t = new Transport(); Destination d = new Destination(); Repository r = new Repository(temp.newFolder(), c, t, "1234abcd");
        Issue current = revision("2026-12-21", t.content); OwnedIssue old = r.obtain(current, true, d, quiet).file;
        byte[] mine = "user content".getBytes(StandardCharsets.UTF_8); d.files.put(old.name, mine); d.files.put("my-book.epub", mine);
        assertEquals(Repository.Check.RESTORE, r.check(current, d));
        Repository.Result next = r.obtain(current, true, d, quiet);
        assertFalse(next.warning.isEmpty()); assertArrayEquals(mine, d.files.get(old.name)); assertArrayEquals(mine, d.files.get("my-book.epub"));
        assertEquals(1, c.entries.size()); assertNotEquals(old.name, next.file.name);
    }
    @Test public void failedSameIssueCatalogCommitPreservesOldAndRemovesNew() throws Exception {
        Catalog c = new Catalog(); Transport t = new Transport(); Destination d = new Destination(); Repository r = new Repository(temp.newFolder(), c, t, "1234abcd");
        OwnedIssue old = r.obtain(revision("2026-12-21", t.content), false, d, quiet).file;
        t.content = epub(container, opf, "new", null); Issue current = revision(old.issue.id, t.content); c.failAt = c.saves + 1;
        assertThrows(IOException.class, () -> r.obtain(current, false, d, quiet));
        assertEquals(Collections.singleton(old.name), d.files.keySet()); assertSame(old, r.latest());
    }
}
