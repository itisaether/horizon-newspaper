package io.github.itisaether.horizon;

import io.github.itisaether.horizon.core.*;
import org.junit.*;
import org.junit.rules.TemporaryFolder;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.*;
import static org.junit.Assert.*;

public class FileCatalogTest {
    @Rule public TemporaryFolder temp = new TemporaryFolder();
    @Test public void receiptSurvivesFreshRepositoryInstanceAndReplacement() throws Exception {
        File path = new File(temp.getRoot(), "catalog.json"); FileCatalog catalog = new FileCatalog(path);
        Issue issue = new Issue("2026-12-19", "Мир и культура", "issues/2026-12-19.epub", true);
        OwnedIssue first = new OwnedIssue(issue, "Horizon-1234abcd-2026-12-19-12345678.epub", "content://folder/file", "/storage/emulated/0/Books/file.epub", "1234");
        assertTrue(catalog.load().isEmpty()); catalog.save(Collections.singletonList(first));
        OwnedIssue loaded = new FileCatalog(path).load().get(0); assertEquals(first.issue.title, loaded.issue.title); assertEquals(first.location, loaded.location); assertEquals(first.scanPath, loaded.scanPath);
        catalog.save(Collections.emptyList()); assertTrue(new FileCatalog(path).load().isEmpty());
    }
    @Test public void corruptedCatalogIsNotSilentlyResetOrOverwritten() throws Exception {
        File file = temp.newFile(); byte[] corrupt = "[invalid".getBytes(StandardCharsets.UTF_8); Files.write(file.toPath(), corrupt);
        assertThrows(IOException.class, () -> new FileCatalog(file).load()); assertArrayEquals(corrupt, Files.readAllBytes(file.toPath()));
    }
}
