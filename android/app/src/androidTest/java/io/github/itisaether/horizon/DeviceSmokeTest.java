package io.github.itisaether.horizon;

import android.content.*;
import android.os.Build;
import android.test.InstrumentationTestCase;
import io.github.itisaether.horizon.core.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import java.util.zip.*;

public class DeviceSmokeTest extends InstrumentationTestCase {
    public void testMainControlsFitAvailableViewport() throws Exception {
        HorizonApp app = (HorizonApp) getInstrumentation().getTargetContext().getApplicationContext();
        long deadline = System.currentTimeMillis() + 45000;
        while ((!app.initialized || app.busy) && System.currentTimeMillis() < deadline) Thread.sleep(100);
        assertTrue("Application initialized", app.initialized);
        OwnedIssue previous = app.local; boolean previousUpdate = app.updateAvailable; app.updateAvailable = true;
        app.local = new OwnedIssue(new Issue("2026-12-19", "Тест", "issues/2026-12-19.epub", true), "test-only", "", "", "");
        MainActivity activity = (MainActivity) getInstrumentation().startActivitySync(new Intent(app, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        try {
            getInstrumentation().waitForIdleSync();
            CountDownLatch frame = new CountDownLatch(1);
            getInstrumentation().runOnMainSync(() -> activity.findViewById(android.R.id.content).postOnAnimation(frame::countDown));
            assertTrue("First layout completed", frame.await(5, TimeUnit.SECONDS));
            AtomicReference<Throwable> failure = new AtomicReference<>();
            getInstrumentation().runOnMainSync(() -> {
                try {
                    android.view.ViewGroup content = activity.findViewById(android.R.id.content);
                    assertControls(content.getChildAt(0), activity.getResources().getDisplayMetrics().density);
                    assertTrue("Update button is visible", findText(content, "Обновить выпуск"));
                } catch (Throwable problem) { failure.set(problem); }
            });
            if (failure.get() != null) throw new AssertionError(failure.get());
        } finally { app.local = previous; app.updateAvailable = previousUpdate; getInstrumentation().runOnMainSync(activity::finish); }
    }
    private boolean findText(android.view.View view, String text) {
        if (view instanceof android.widget.Button && ((android.widget.Button) view).getText().toString().equals(text)) return true;
        if (view instanceof android.view.ViewGroup) {
            android.view.ViewGroup group = (android.view.ViewGroup) view;
            for (int i = 0; i < group.getChildCount(); i++) if (findText(group.getChildAt(i), text)) return true;
        }
        return false;
    }
    public void testUpgradePreservesOriginalSettingsCatalogAndPermissions() throws Exception {
        HorizonApp app = (HorizonApp) getInstrumentation().getTargetContext().getApplicationContext();
        assertEquals(2, app.getPackageManager().getPackageInfo(app.getPackageName(), 0).versionCode);
        assertEquals("upg12345", app.prefs.getString("installToken", "")); assertFalse(app.keepLatest());
        assertEquals("remembered.reader/Reader", app.prefs.getString("reader", ""));
        assertEquals("content://com.android.externalstorage.documents/tree/primary%3ABooks", app.prefs.getString("folder", ""));
        assertEquals(android.content.pm.PackageManager.PERMISSION_GRANTED, app.checkSelfPermission(android.Manifest.permission.WRITE_EXTERNAL_STORAGE));
        OwnedIssue old = app.repository.latest(); assertNotNull(old); assertEquals("2026-12-19", old.issue.id);
        assertEquals("", old.issue.sha256); assertTrue(app.repository.usable(old));
        assertEquals(old.hash, EpubVerifier.verify(new File(old.scanPath)));
        assertEquals(old.hash, EpubVerifier.verify(new File(AndroidStorage.books(), "Horizon-test-unrelated.epub")));
    }
    public void testRevisionRecoveryAndHashFailureInRealBooks() throws Exception {
        HorizonApp app = (HorizonApp) getInstrumentation().getTargetContext().getApplicationContext();
        long deadline = System.currentTimeMillis() + 45000;
        while ((!app.initialized || app.busy) && System.currentTimeMillis() < deadline) Thread.sleep(100);
        String oldFolder = app.prefs.getString("folder", ""); app.prefs.edit().remove("folder").commit();
        File catalog = new File(app.getFilesDir(), "revision-test-catalog.json"); catalog.delete();
        File sample = new File(app.getCacheDir(), "revision-test.epub"); fixture(sample);
        AtomicReference<byte[]> bytes = new AtomicReference<>(java.nio.file.Files.readAllBytes(sample.toPath()));
        byte[] firstBytes = bytes.get();
        Repository repository = new Repository(new File(app.getFilesDir(), "editions"), new FileCatalog(catalog), (url, target, progress) -> java.nio.file.Files.write(target.toPath(), bytes.get()), app.prefs.getString("installToken", ""));
        AndroidStorage storage = new AndroidStorage(app); OwnedIssue result = null;
        try {
            Issue first = new Issue("2026-12-21", "Test", "issues/2026-12-21.epub", true, EpubVerifier.verify(sample));
            result = repository.obtain(first, false, storage, text -> { }).file; File original = new File(result.scanPath);
            fixture(sample, "A corrected edition"); bytes.set(java.nio.file.Files.readAllBytes(sample.toPath()));
            Issue revised = new Issue(first.id, first.title, first.epub, true, EpubVerifier.verify(sample));
            assertEquals(Repository.Check.UPDATE, repository.check(revised, storage));
            result = repository.obtain(revised, false, storage, text -> { }).file;
            assertFalse(original.exists()); assertEquals(revised.sha256, EpubVerifier.verify(new File(result.scanPath)));
            OwnedIssue same = repository.obtain(revised, false, storage, text -> { }, true).file; assertEquals(result.name, same.name);
            assertTrue(new File(result.scanPath).delete()); assertEquals(Repository.Check.RESTORE, repository.check(revised, storage));
            result = repository.obtain(revised, false, storage, text -> { }).file;
            bytes.set(firstBytes);
            try { repository.obtain(revised, false, storage, text -> { }, true); fail("Wrong hash must fail"); }
            catch (IOException expected) { assertTrue(expected.getMessage().contains("SHA-256")); }
            assertEquals(revised.sha256, EpubVerifier.verify(new File(result.scanPath))); assertTrue(repository.usable(result));
            assertEquals(1, new FileCatalog(catalog).load().size());
            assertTrue(new File(AndroidStorage.books(), "Horizon-test-unrelated.epub").exists());
        } finally {
            if (result != null) { storage.removeOwned(result); repository.privateFile(result).delete(); }
            catalog.delete(); sample.delete(); app.prefs.edit().putString("folder", oldFolder).commit();
        }
    }
    private void assertControls(android.view.View view, float density) {
        if (view.getVisibility() != android.view.View.VISIBLE) return;
        if (view instanceof android.widget.Button) {
            android.graphics.Rect visible = new android.graphics.Rect();
            assertTrue("Button is visible", view.getGlobalVisibleRect(visible));
            assertTrue("Button height is not clipped: " + ((android.widget.Button) view).getText() + ", height=" + view.getHeight() + ", rect=" + visible, visible.height() >= view.getHeight());
            assertTrue("Button width is not clipped: " + ((android.widget.Button) view).getText() + ", width=" + view.getWidth() + ", rect=" + visible, visible.width() >= view.getWidth());
            assertTrue("Touch target >=44 dp: " + ((android.widget.Button) view).getText() + ", height=" + view.getHeight() + ", density=" + density, view.getHeight() / density >= 44);
            assertFalse("No animated button background", view.getBackground() instanceof android.graphics.drawable.RippleDrawable);
        }
        if (view instanceof android.view.ViewGroup) {
            android.view.ViewGroup group = (android.view.ViewGroup) view;
            for (int i = 0; i < group.getChildCount(); i++) assertControls(group.getChildAt(i), density);
        }
    }
    public void testBooksExportAndCrossUidFileProviderRead() throws Exception {
        HorizonApp app = (HorizonApp) getInstrumentation().getTargetContext().getApplicationContext();
        long deadline = System.currentTimeMillis() + 45000;
        while ((!app.initialized || app.busy) && System.currentTimeMillis() < deadline) Thread.sleep(100);
        assertTrue("Application initialized", app.initialized);
        assertFalse("Initial refresh finished", app.busy);
        assertEquals("Smoke run targets Android 8.1", 27, Build.VERSION.SDK_INT);
        String oldReader = app.prefs.getString("reader", ""), oldFolder = app.prefs.getString("folder", "");
        Repository previous = app.repository;
        File catalog = new File(app.getFilesDir(), "smoke-catalog.json"); catalog.delete();
        String token = app.prefs.getString("installToken", "");
        Repository repository = new Repository(new File(app.getFilesDir(), "editions"), new FileCatalog(catalog), (url, target, progress) -> fixture(target), token);
        app.prefs.edit().remove("folder").putString("reader", new ComponentName(getInstrumentation().getContext().getPackageName(), ProbeReader.class.getName()).flattenToString()).commit();
        AndroidStorage storage = new AndroidStorage(app); OwnedIssue result = null; MainActivity activity = null;
        CountDownLatch read = new CountDownLatch(1); AtomicReference<Intent> received = new AtomicReference<>();
        BroadcastReceiver receiver = new BroadcastReceiver() { @Override public void onReceive(Context context, Intent intent) { received.set(intent); read.countDown(); } };
        if (Build.VERSION.SDK_INT >= 33) app.registerReceiver(receiver, new IntentFilter(ProbeReader.ACTION), Context.RECEIVER_EXPORTED);
        else app.registerReceiver(receiver, new IntentFilter(ProbeReader.ACTION));
        try {
            Issue issue = new Issue("2026-12-19", "Тест EPUB", "issues/2026-12-19.epub", true);
            result = repository.obtain(issue, false, storage, text -> { }).file;
            assertTrue("Actual public Books file exists", new File(result.scanPath).isFile());
            assertEquals(result.hash, EpubVerifier.verify(new File(result.scanPath)));
            storage.scan(result.scanPath); app.repository = repository;
            Intent launch = new Intent(app, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            activity = (MainActivity) getInstrumentation().startActivitySync(launch);
            MainActivity current = activity; OwnedIssue owned = result;
            getInstrumentation().runOnMainSync(() -> new ReaderOpener(current, app).open(owned, false));
            assertTrue("External reader received ACTION_VIEW", read.await(20, TimeUnit.SECONDS));
            assertEquals(received.get().getStringExtra("error"), repository.privateFile(result).length(), received.get().getIntExtra("bytes", -1));
            assertTrue(received.get().getStringExtra("uri").startsWith("content://io.github.itisaether.horizon.files/editions/"));
            assertTrue((received.get().getIntExtra("flags", 0) & Intent.FLAG_GRANT_READ_URI_PERMISSION) != 0);
        } finally {
            app.unregisterReceiver(receiver); app.repository = previous;
            app.prefs.edit().putString("reader", oldReader).putString("folder", oldFolder).commit();
            if (activity != null) { MainActivity current = activity; getInstrumentation().runOnMainSync(current::finish); }
            if (result != null) { storage.removeOwned(result); repository.privateFile(result).delete(); }
            catalog.delete();
        }
    }
    private static void fixture(File target) throws IOException {
        fixture(target, "Horizon");
    }
    private static void fixture(File target, String sentence) throws IOException {
        try (ZipOutputStream zip = new ZipOutputStream(new FileOutputStream(target))) {
            item(zip, "mimetype", "application/epub+zip");
            item(zip, "META-INF/container.xml", "<container xmlns=\"urn:oasis:names:tc:opendocument:xmlns:container\"><rootfiles><rootfile full-path=\"content.opf\"/></rootfiles></container>");
            item(zip, "content.opf", "<package xmlns=\"http://www.idpf.org/2007/opf\" version=\"2.0\"><metadata/><manifest><item id=\"c\" href=\"chapter.xhtml\" media-type=\"application/xhtml+xml\"/></manifest><spine><itemref idref=\"c\"/></spine></package>");
            item(zip, "chapter.xhtml", "<html xmlns=\"http://www.w3.org/1999/xhtml\"><head><title>Test</title></head><body><p>" + sentence + "</p></body></html>");
        }
    }
    private static void item(ZipOutputStream zip, String path, String content) throws IOException {
        byte[] bytes = content.getBytes(StandardCharsets.UTF_8); CRC32 crc = new CRC32(); crc.update(bytes);
        ZipEntry entry = new ZipEntry(path); entry.setMethod(ZipEntry.STORED); entry.setSize(bytes.length); entry.setCompressedSize(bytes.length); entry.setCrc(crc.getValue());
        zip.putNextEntry(entry); zip.write(bytes); zip.closeEntry();
    }
}
