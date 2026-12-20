package io.github.itisaether.horizon;

import android.app.*;
import android.content.*;
import android.content.pm.*;
import android.net.Uri;
import androidx.core.content.FileProvider;
import io.github.itisaether.horizon.core.OwnedIssue;
import java.io.IOException;
import java.util.*;

/** Discovers real EPUB handlers. Never assumes a DIGMA package name. */
final class ReaderOpener {
    private final Activity activity;
    private final HorizonApp app;
    ReaderOpener(Activity activity, HorizonApp app) { this.activity = activity; this.app = app; }
    void open(OwnedIssue file, boolean forceChoice) {
        try {
            Uri uri = FileProvider.getUriForFile(activity, activity.getPackageName() + ".files", app.file(file));
            Intent base = new Intent(Intent.ACTION_VIEW).setDataAndType(uri, "application/epub+zip")
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            base.setClipData(ClipData.newRawUri("Горизонт EPUB", uri));
            PackageManager pm = activity.getPackageManager();
            List<ResolveInfo> handlers = pm.queryIntentActivities(base, PackageManager.MATCH_DEFAULT_ONLY);
            if (handlers.isEmpty()) { new AlertDialog.Builder(activity).setTitle("Нужна читалка EPUB").setMessage("Файл сохранён. Штатная читалка не объявила поддержку EPUB через ACTION_VIEW. Откройте Books в библиотеке книги или установите совместимую читалку.").setPositiveButton("Понятно", null).show(); return; }
            String saved = app.prefs.getString("reader", "");
            if (!forceChoice && !saved.isEmpty()) for (ResolveInfo candidate : handlers) {
                ComponentName component = component(candidate);
                if (component.flattenToString().equals(saved)) { launch(base, component); return; }
            }
            Set<String> browsers = new HashSet<>();
            Intent web = new Intent(Intent.ACTION_VIEW, Uri.parse("https://example.org/"));
            for (ResolveInfo browser : pm.queryIntentActivities(web, PackageManager.MATCH_DEFAULT_ONLY)) browsers.add(browser.activityInfo.packageName);
            List<ResolveInfo> readers = new ArrayList<>();
            for (ResolveInfo handler : handlers) if (!browsers.contains(handler.activityInfo.packageName)) readers.add(handler);
            List<ResolveInfo> choices = readers.isEmpty() ? handlers : readers;
            if (!forceChoice) {
                if (readers.size() == 1) { launch(base, component(readers.get(0))); return; }
                int best = 0; ResolveInfo winner = null; boolean tie = false;
                for (ResolveInfo candidate : readers) {
                    int score = score(candidate, pm);
                    if (score > best) { best = score; winner = candidate; tie = false; } else if (score == best) tie = true;
                }
                if (winner != null && !tie && best >= 100) { launch(base, component(winner)); return; }
            }
            String[] labels = new String[choices.size()];
            for (int i = 0; i < choices.size(); i++) labels[i] = choices.get(i).loadLabel(pm).toString();
            new AlertDialog.Builder(activity).setTitle(readers.isEmpty() ? "Читалка EPUB не найдена: выбрать программу" : "Открывать EPUB в программе")
                    .setItems(labels, (dialog, index) -> {
                        ComponentName selected = component(choices.get(index));
                        app.prefs.edit().putString("reader", selected.flattenToString()).apply(); launch(base, selected);
                    }).setNegativeButton("Отмена", null).show();
        } catch (IOException | IllegalArgumentException e) { app.status = "Не удалось открыть сохранённый EPUB"; app.changed(); }
    }
    private static ComponentName component(ResolveInfo info) { return new ComponentName(info.activityInfo.packageName, info.activityInfo.name); }
    private static int score(ResolveInfo info, PackageManager pm) {
        boolean system = (info.activityInfo.applicationInfo.flags & (ApplicationInfo.FLAG_SYSTEM | ApplicationInfo.FLAG_UPDATED_SYSTEM_APP)) != 0;
        String text = (info.activityInfo.packageName + " " + info.loadLabel(pm)).toLowerCase(Locale.ROOT);
        return (system ? 100 : 0) + (text.contains("digma") ? 50 : 0) + (text.contains("reader") || text.contains("book") || text.contains("книг") || text.contains("читал") ? 10 : 0);
    }
    private void launch(Intent base, ComponentName component) {
        try { activity.startActivity(new Intent(base).setComponent(component)); }
        catch (ActivityNotFoundException | SecurityException e) {
            app.prefs.edit().remove("reader").apply();
            new AlertDialog.Builder(activity).setMessage("Программа не смогла открыть EPUB. Файл сохранён; можно выбрать другую читалку в настройках.").setPositiveButton("Понятно", null).show();
        }
    }
}
