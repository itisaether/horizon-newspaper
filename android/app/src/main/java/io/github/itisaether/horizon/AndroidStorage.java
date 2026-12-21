package io.github.itisaether.horizon;

import android.Manifest;
import android.content.*;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.*;
import android.provider.DocumentsContract;
import android.provider.OpenableColumns;
import io.github.itisaether.horizon.core.*;
import java.io.*;
import java.nio.file.Files;

final class AndroidStorage implements Repository.ExternalFiles {
    static final class AccessRequired extends IOException {
        final boolean permission;
        AccessRequired(boolean permission) { super(permission ? "Нужно разрешение на сохранение в Books" : "Выберите доступную папку для EPUB"); this.permission = permission; }
    }
    private final Context context;
    private final String folder;
    AndroidStorage(Context context) { this.context = context; folder = context.getSharedPreferences("settings", 0).getString("folder", ""); }
    static File books() { return new File(Environment.getExternalStorageDirectory(), "Books"); }
    @Override public Repository.FileState inspect(OwnedIssue record) throws IOException {
        Uri uri = Uri.parse(record.location);
        try {
            if ("file".equals(uri.getScheme())) {
                if (Build.VERSION.SDK_INT >= 29 || context.checkSelfPermission(Manifest.permission.READ_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED)
                    return Repository.FileState.UNKNOWN;
                if (uri.getPath() == null) return Repository.FileState.MODIFIED;
                File f = new File(uri.getPath());
                if (!record.name.equals(f.getName()) || Files.isSymbolicLink(f.toPath())) return Repository.FileState.MODIFIED;
                if (!Environment.MEDIA_MOUNTED.equals(Environment.getExternalStorageState())) return Repository.FileState.UNKNOWN;
                if (!f.exists()) return Repository.FileState.MISSING;
                return record.hash.equals(EpubVerifier.digest(new FileInputStream(f))) ? Repository.FileState.PRESENT : Repository.FileState.MODIFIED;
            }
            if (!"content".equals(uri.getScheme())) return Repository.FileState.MODIFIED;
            if (context.checkUriPermission(uri, android.os.Process.myPid(), android.os.Process.myUid(), Intent.FLAG_GRANT_READ_URI_PERMISSION) != PackageManager.PERMISSION_GRANTED)
                return Repository.FileState.UNKNOWN;
            if (!record.name.equals(displayName(uri))) return Repository.FileState.MODIFIED;
            return record.hash.equals(hash(uri)) ? Repository.FileState.PRESENT : Repository.FileState.MODIFIED;
        } catch (FileNotFoundException e) { return Repository.FileState.MISSING; }
        catch (SecurityException | IllegalArgumentException e) { return Repository.FileState.UNKNOWN; }
    }
    @Override public void prepare() throws IOException {
        if (folder.isEmpty()) {
            if (Build.VERSION.SDK_INT >= 29) throw new AccessRequired(false);
            if (context.checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED
                    || context.checkSelfPermission(Manifest.permission.READ_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED) throw new AccessRequired(true);
            if (!Environment.MEDIA_MOUNTED.equals(Environment.getExternalStorageState())) throw new IOException("Накопитель недоступен");
            if (!books().isDirectory() && !books().mkdirs()) throw new IOException("Не удалось создать Books; выберите другую папку");
        } else {
            try {
                Uri directory = treeDocument(Uri.parse(folder));
                try (Cursor c = context.getContentResolver().query(directory, new String[]{DocumentsContract.Document.COLUMN_FLAGS}, null, null, null)) {
                    if (c == null || !c.moveToFirst() || (c.getInt(0) & DocumentsContract.Document.FLAG_DIR_SUPPORTS_CREATE) == 0) throw new AccessRequired(false);
                }
            } catch (SecurityException | IllegalArgumentException e) { throw new AccessRequired(false); }
        }
    }
    @Override public OwnedIssue publish(Issue issue, File valid, String name, String hash) throws IOException {
        if (folder.isEmpty()) return plain(issue, valid, name, hash);
        ContentResolver resolver = context.getContentResolver(); Uri created = null;
        try {
            created = DocumentsContract.createDocument(resolver, treeDocument(Uri.parse(folder)), "application/octet-stream", name + ".part");
            if (created == null) throw new IOException("Папка не создала файл");
            try (InputStream in = new FileInputStream(valid); OutputStream out = resolver.openOutputStream(created, "wt")) {
                if (out == null) throw new IOException("Нет доступа к файлу"); copy(in, out);
            }
            if (!hash.equals(hash(created))) throw new IOException("Запись EPUB в папку повреждена");
            Uri renamed = DocumentsContract.renameDocument(resolver, created, name);
            if (renamed == null) throw new IOException("Папка не поддерживает безопасное переименование EPUB");
            created = renamed;
            if (!name.equals(displayName(created)) || !hash.equals(hash(created))) throw new IOException("Не удалось проверить сохранённый EPUB");
            OwnedIssue result = new OwnedIssue(issue, name, created.toString(), localPath(created), hash); created = null; return result;
        } catch (SecurityException | IllegalArgumentException | UnsupportedOperationException e) { throw new IOException("Папка недоступна; выберите её заново", e); }
        finally { if (created != null) try { DocumentsContract.deleteDocument(resolver, created); } catch (Exception ignored) { } }
    }
    private OwnedIssue plain(Issue issue, File valid, String name, String hash) throws IOException {
        File stage = new File(books(), name + ".part"), target = new File(books(), name);
        if (!stage.createNewFile()) throw new IOException("Временный файл уже существует");
        try {
            try (InputStream in = new FileInputStream(valid); FileOutputStream out = new FileOutputStream(stage)) { copy(in, out); out.getFD().sync(); }
            if (!hash.equals(EpubVerifier.digest(new FileInputStream(stage)))) throw new IOException("Запись в Books повреждена");
            Files.move(stage.toPath(), target.toPath()); // Never replace an existing user file.
            return new OwnedIssue(issue, name, Uri.fromFile(target).toString(), target.getAbsolutePath(), hash);
        } finally { stage.delete(); }
    }
    @Override public boolean removeOwned(OwnedIssue record) throws IOException {
        Uri uri = Uri.parse(record.location);
        try {
            if ("file".equals(uri.getScheme())) {
                if (Build.VERSION.SDK_INT >= 29 || context.checkSelfPermission(Manifest.permission.READ_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED
                        || context.checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED) throw new IOException("Нет разрешения на прежнюю папку");
                if (uri.getPath() == null) return false;
                File f = new File(uri.getPath());
                if (!record.name.equals(f.getName()) || Files.isSymbolicLink(f.toPath())) return false;
                if (!f.exists()) return true;
                if (!record.hash.equals(EpubVerifier.digest(new FileInputStream(f)))) return false;
                if (!f.delete()) throw new IOException("Нет доступа к прежнему файлу");
                scan(record.scanPath); return true;
            }
            if (!"content".equals(uri.getScheme())) return false;
            String name;
            try { name = displayName(uri); } catch (FileNotFoundException e) { return true; }
            if (!record.name.equals(name) || !record.hash.equals(hash(uri))) return false;
            if (!DocumentsContract.deleteDocument(context.getContentResolver(), uri)) throw new IOException("Прежний EPUB не удалён");
            scan(record.scanPath); return true;
        } catch (SecurityException | IllegalArgumentException e) { throw new IOException("Нет доступа к прежней папке", e); }
    }
    void scan(String path) {
        if (path == null || path.isEmpty()) return; // A virtual provider need not expose a filesystem path.
        MediaScannerConnection.scanFile(context, new String[]{path}, new String[]{"application/epub+zip"}, null);
    }
    private String hash(Uri uri) throws IOException {
        InputStream in = context.getContentResolver().openInputStream(uri);
        if (in == null) throw new IOException("Файл недоступен"); return EpubVerifier.digest(in);
    }
    private String displayName(Uri uri) throws IOException {
        try (Cursor c = context.getContentResolver().query(uri, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (c == null || !c.moveToFirst()) throw new FileNotFoundException(); return c.getString(0);
        }
    }
    private static Uri treeDocument(Uri tree) { return DocumentsContract.buildDocumentUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree)); }
    private String localPath(Uri uri) {
        if (!"com.android.externalstorage.documents".equals(uri.getAuthority())) return "";
        try {
            String[] parts = DocumentsContract.getDocumentId(uri).split(":", 2); if (parts.length != 2) return "";
            File root = null;
            if ("primary".equals(parts[0])) root = Environment.getExternalStorageDirectory();
            else for (File appDir : context.getExternalFilesDirs(null)) {
                if (appDir == null) continue; File volume = appDir;
                for (int i = 0; i < 4 && volume != null; i++) volume = volume.getParentFile();
                if (volume != null && parts[0].equalsIgnoreCase(volume.getName())) { root = volume; break; }
            }
            if (root == null) return "";
            File target = new File(root, parts[1]).getCanonicalFile();
            return target.getPath().startsWith(root.getCanonicalPath() + File.separator) ? target.getPath() : "";
        } catch (Exception e) { return ""; }
    }
    private static void copy(InputStream in, OutputStream out) throws IOException {
        byte[] buffer = new byte[16384]; int n; while ((n = in.read(buffer)) != -1) out.write(buffer, 0, n);
    }
}
