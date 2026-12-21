package io.github.itisaether.horizon;

import android.Manifest;
import android.app.*;
import android.content.*;
import android.content.pm.PackageManager;
import android.graphics.*;
import android.graphics.drawable.*;
import android.net.Uri;
import android.os.*;
import android.provider.DocumentsContract;
import android.text.TextUtils;
import android.view.*;
import android.widget.*;
import io.github.itisaether.horizon.core.*;
import org.json.JSONObject;
import java.time.LocalDate;
import java.time.format.DateTimeFormatter;
import java.util.Locale;

public final class MainActivity extends Activity implements HorizonApp.Listener {
    private static final int STORAGE = 10, FOLDER = 11;
    private HorizonApp app;
    private TextView date, title, status, folder;
    private Button primary, saved, archive, settings;
    private CheckBox keep;
    private boolean resumed, accessInFlight, retryForce;
    private Issue retryIssue;
    private boolean compact, dense;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state); app = (HorizonApp) getApplication();
        if (state != null) {
            accessInFlight = state.getBoolean("access");
            retryForce = state.getBoolean("force");
            try { if (state.containsKey("retry")) retryIssue = Issue.from(new JSONObject(state.getString("retry"))); } catch (Exception ignored) { }
        }
        getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
        compact = getResources().getDisplayMetrics().heightPixels / getResources().getDisplayMetrics().density < 600;
        dense = getResources().getDisplayMetrics().heightPixels / getResources().getDisplayMetrics().density < 500;
        LinearLayout root = column(); root.setPadding(dp(18), dp(dense ? 4 : compact ? 8 : 20), dp(18), dp(dense ? 6 : 12)); root.setBackgroundColor(Color.WHITE);
        root.setOnApplyWindowInsetsListener((view, insets) -> {
            // Required for target 35 on newer devices; Android 8.1 receives normal system-bar insets.
            if (Build.VERSION.SDK_INT >= 35) view.setPadding(dp(18) + insets.getSystemWindowInsetLeft(), dp(8) + insets.getSystemWindowInsetTop(), dp(18) + insets.getSystemWindowInsetRight(), dp(12) + insets.getSystemWindowInsetBottom());
            return insets;
        });
        TextView logo = text("Горизонт.", dense ? 28 : compact ? 38 : 50, true); logo.setTypeface(Typeface.SERIF, Typeface.BOLD); root.addView(logo);
        date = text("Ежедневная цифровая газета", dense ? 11 : 13, false);
        if (dense) { date.setMaxLines(1); date.setEllipsize(TextUtils.TruncateAt.END); }
        root.addView(date); divider(root);
        title = text("Свежий выпуск", dense ? 20 : compact ? 22 : 27, true); title.setTypeface(Typeface.SERIF, Typeface.BOLD); title.setMaxLines(compact ? 2 : 3); title.setEllipsize(TextUtils.TruncateAt.END); add(root, title, dense ? 4 : compact ? 8 : 16);
        status = text(app.status, compact ? 14 : 16, false); status.setMaxLines(dense ? 2 : 3); status.setMinLines(dense ? 1 : 2); add(root, status, dense ? 6 : 10);
        View space = new View(this); root.addView(space, new LinearLayout.LayoutParams(-1, 0, 1));
        primary = button("Получить и читать", true); primary.setOnClickListener(v -> app.receiveAndRead()); add(root, primary, dense ? 6 : 10);
        saved = button("Открыть сохранённый", false); saved.setOnClickListener(v -> app.openLocal()); if (!dense) add(root, saved, 4);
        LinearLayout actions = new LinearLayout(this);
        // A two-line saved label must not be shifted below the row by baseline alignment.
        actions.setBaselineAligned(false);
        archive = button("Архив", false); settings = button("Настройки", false);
        if (dense) { saved.setTextSize(12); archive.setTextSize(12); settings.setTextSize(12); actions.addView(saved, new LinearLayout.LayoutParams(0, -2, 1)); }
        actions.addView(archive, new LinearLayout.LayoutParams(0, -2, 1)); actions.addView(settings, new LinearLayout.LayoutParams(0, -2, 1)); add(root, actions, 4);
        archive.setOnClickListener(v -> showArchive(0)); settings.setOnClickListener(v -> showSettings());
        keep = new CheckBox(this); keep.setText("Хранить только последний выпуск"); keep.setTextSize(14); keep.setTextColor(Color.BLACK); keep.setMinHeight(dp(44)); keep.setMinimumHeight(dp(44)); keep.setPadding(0, 4, 0, 0);
        keep.setButtonDrawable(checkDrawable()); keep.setStateListAnimator(null); keep.setChecked(app.keepLatest());
        // CompoundButton.setButtonDrawable resets TextView's min height to the drawable height on API 27.
        keep.setMinHeight(dp(44)); keep.setMinimumHeight(dp(44));
        keep.setBackgroundColor(Color.TRANSPARENT);
        keep.setOnCheckedChangeListener((view, checked) -> app.prefs.edit().putBoolean("keepLatest", checked).apply()); add(root, keep, 6);
        if (dense) keep.setVisibility(View.GONE);
        folder = text("Папка: Books", 11, false); folder.setMaxLines(2); folder.setEllipsize(TextUtils.TruncateAt.MIDDLE); add(root, folder, 4);
        if (dense) folder.setVisibility(View.GONE);
        setContentView(root); render();
    }
    @Override protected void onResume() { super.onResume(); resumed = true; app.listener = this; changed(); }
    @Override protected void onPause() { resumed = false; if (app.listener == this) app.listener = null; super.onPause(); }
    @Override protected void onSaveInstanceState(Bundle state) {
        super.onSaveInstanceState(state); state.putBoolean("access", accessInFlight);
        state.putBoolean("force", retryForce);
        try { if (retryIssue != null) state.putString("retry", retryIssue.json().toString()); } catch (Exception ignored) { }
    }
    @Override public void changed() {
        if (isFinishing() || isDestroyed()) return; render();
        if (resumed && app.accessIssue != null && !accessInFlight) {
            retryIssue = app.accessIssue; retryForce = app.accessForce; app.accessIssue = null; accessInFlight = true;
            if (app.needPermission) requestPermissions(new String[]{Manifest.permission.READ_EXTERNAL_STORAGE, Manifest.permission.WRITE_EXTERNAL_STORAGE}, STORAGE);
            else chooseFolder();
        }
        if (resumed && app.pendingOpen != null) { OwnedIssue file = app.pendingOpen; app.pendingOpen = null; new ReaderOpener(this, app).open(file, false); }
    }
    private void render() {
        Issue issue = app.current();
        setText(title, issue == null ? "Свежий выпуск" : issue.title);
        title.setContentDescription(issue == null ? "Свежий выпуск" : issue.title);
        setText(date, issue == null ? "Ежедневная цифровая газета" : date(issue.id) + (issue.demo ? " · ДЕМОНСТРАЦИЯ" : ""));
        setText(status, app.status);
        primary.setEnabled(!app.busy || (app.refreshing && !app.readWhenReady));
        setText(primary, app.readWhenReady ? "Проверяем выпуск…" : app.busy && !app.refreshing ? "Получаем выпуск…" : app.updateAvailable ? "Обновить выпуск" : "Получить и читать");
        saved.setVisibility(app.local == null ? View.GONE : View.VISIBLE);
        if (app.local != null) setText(saved, dense ? "Сохранённый" : "Открыть сохранённый · " + date(app.local.issue.id));
        archive.setEnabled(!app.busy && app.manifest != null); settings.setEnabled(!app.busy);
        keep.setEnabled(!app.busy);
        String path = app.prefs.getString("folder", "");
        setText(folder, path.isEmpty() ? "Папка: Books" : "Папка: " + Uri.decode(path.substring(path.lastIndexOf('/') + 1)));
    }
    private void showSettings() {
        String[] items = {"Папка сохранения", "Выбрать читалку", "Только последний — " + (app.keepLatest() ? "вкл." : "выкл."), "Проверка и загрузка"};
        new AlertDialog.Builder(this).setTitle("Настройки").setItems(items, (dialog, index) -> {
            if (index == 0) {
                new AlertDialog.Builder(this).setTitle("Папка для EPUB").setItems(new String[]{"Books", "Выбрать другую папку"}, (d, which) -> {
                    if (which == 0) { app.prefs.edit().remove("folder").apply(); app.status = Build.VERSION.SDK_INT <= 28 ? "Следующие выпуски будут сохранены в Books" : "При следующей загрузке выберите Books в системном диалоге"; render(); }
                    else { retryIssue = null; accessInFlight = true; chooseFolder(); }
                }).setNegativeButton("Закрыть", null).show();
            } else if (index == 1) {
                app.prefs.edit().remove("reader").apply();
                if (app.local != null) new ReaderOpener(this, app).open(app.local, true);
                else { app.status = "Выбор читалки появится после получения EPUB"; render(); }
            } else if (index == 2) { keep.setChecked(!app.keepLatest()); app.status = "Режим хранения изменён; файлы сейчас не удаляются."; render(); }
            else new AlertDialog.Builder(this).setTitle("Проверка и загрузка")
                    .setItems(new String[]{"Проверить свежий выпуск", "Скачать текущий заново"}, (d, which) -> { if (which == 0) app.refresh(); else app.forceCurrent(); })
                    .setNegativeButton("Закрыть", null).show();
        }).setNegativeButton("Закрыть", null).show();
    }
    private void chooseFolder() {
        Intent pick = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
        pick.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION | Intent.FLAG_GRANT_PREFIX_URI_PERMISSION);
        pick.putExtra(DocumentsContract.EXTRA_INITIAL_URI, Uri.parse("content://com.android.externalstorage.documents/document/primary%3ABooks"));
        try { startActivityForResult(pick, FOLDER); }
        catch (ActivityNotFoundException e) { accessInFlight = false; retryIssue = null; app.status = "На устройстве нет выбора папок. На Android 8.1 используйте Books и разрешение на накопитель."; render(); }
    }
    @Override public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(code, permissions, results);
        if (code != STORAGE) return; accessInFlight = false;
        boolean granted = results.length == 2; for (int result : results) granted &= result == PackageManager.PERMISSION_GRANTED;
        if (granted) retryAccess();
        else {
            Issue waiting = retryIssue; retryIssue = null; app.status = "Доступ к Books не разрешён. Можно выбрать папку в настройках или открыть уже сохранённый номер."; render();
            new AlertDialog.Builder(this).setMessage("Для Books нужен доступ к накопителю. Альтернатива — предоставить доступ только к выбранной папке.")
                    .setPositiveButton("Выбрать папку", (d, w) -> { retryIssue = waiting; accessInFlight = true; chooseFolder(); }).setNegativeButton("Позже", null).show();
        }
    }
    @Override protected void onActivityResult(int code, int result, Intent data) {
        super.onActivityResult(code, result, data); if (code != FOLDER) return; accessInFlight = false;
        if (result != RESULT_OK || data == null || data.getData() == null) { retryIssue = null; app.status = "Выбор папки отменён. Прежние файлы сохранены."; render(); return; }
        Uri uri = data.getData();
        try {
            int flags = data.getFlags() & (Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
            if ((flags & (Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION)) != (Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION)) throw new SecurityException();
            getContentResolver().takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
            app.prefs.edit().putString("folder", uri.toString()).commit(); app.status = "Папка выбрана для следующих загрузок. Полученные выпуски не перемещаются."; retryAccess(); render();
        } catch (SecurityException e) { retryIssue = null; app.status = "Не удалось сохранить доступ к папке. Выберите локальную папку снова."; render(); }
    }
    private void retryAccess() { Issue issue = retryIssue; boolean force = retryForce; retryIssue = null; retryForce = false; if (issue != null) app.requestIssue(issue, force); }
    private void showArchive(int page) {
        if (app.manifest == null) return;
        LinearLayout body = column(); body.setPadding(dp(16), 0, dp(16), 0); int perPage = compact ? 2 : 3;
        int pages = (app.manifest.issues.size() + perPage - 1) / perPage;
        AlertDialog dialog = new AlertDialog.Builder(this).setTitle("Архив · " + (page + 1) + "/" + pages).setView(body).setNegativeButton("Закрыть", null).create();
        for (int i = page * perPage; i < Math.min(app.manifest.issues.size(), (page + 1) * perPage); i++) {
            Issue issue = app.manifest.issues.get(i); Button row = button(date(issue.id) + (issue.demo ? " · ДЕМО" : "") + "\n" + issue.title, false);
            row.setTextSize(15); row.setMaxLines(3); row.setEllipsize(TextUtils.TruncateAt.END); row.setGravity(Gravity.START | Gravity.CENTER_VERTICAL); add(body, row, 6);
            row.setOnClickListener(v -> {
                dialog.dismiss();
                if (app.keepLatest() && issue.id.compareTo(app.manifest.latest.id) < 0) {
                    new AlertDialog.Builder(this).setTitle("Сохранить архивный номер?").setMessage("Будет выключено «Хранить только последний выпуск», чтобы оставить архивный номер рядом со свежим.")
                            .setPositiveButton("Сохранить оба", (d, w) -> { app.prefs.edit().putBoolean("keepLatest", false).apply(); keep.setChecked(false); app.requestIssue(issue); }).setNegativeButton("Отмена", null).show();
                } else app.requestIssue(issue);
            });
        }
        LinearLayout navigation = new LinearLayout(this); Button previous = button("←", false), next = button("→", false);
        navigation.addView(previous, new LinearLayout.LayoutParams(0, -2, 1)); navigation.addView(next, new LinearLayout.LayoutParams(0, -2, 1)); add(body, navigation, 8);
        previous.setEnabled(page > 0); next.setEnabled(page + 1 < pages);
        previous.setOnClickListener(v -> { dialog.dismiss(); showArchive(page - 1); }); next.setOnClickListener(v -> { dialog.dismiss(); showArchive(page + 1); }); dialog.show();
    }
    private int dp(int value) { return Math.round(value * getResources().getDisplayMetrics().density); }
    private LinearLayout column() { LinearLayout result = new LinearLayout(this); result.setOrientation(LinearLayout.VERTICAL); return result; }
    private TextView text(String value, int size, boolean bold) { TextView view = new TextView(this); view.setText(value); view.setTextColor(Color.BLACK); view.setTextSize(size); if (bold) view.setTypeface(Typeface.DEFAULT, Typeface.BOLD); return view; }
    private Button button(String text, boolean filled) {
        Button result = new Button(this); result.setText(text); result.setAllCaps(false); result.setTextSize(16); result.setTextColor(filled ? Color.WHITE : Color.BLACK); result.setMinHeight(dp(filled ? 52 : 44)); result.setMinimumHeight(dp(filled ? 52 : 44)); result.setPadding(dp(10), dp(6), dp(10), dp(6));
        GradientDrawable background = new GradientDrawable(); background.setColor(filled ? Color.BLACK : Color.WHITE); background.setStroke(dp(1), Color.BLACK); result.setBackground(background); result.setStateListAnimator(null); return result;
    }
    private void add(LinearLayout parent, View child, int top) { LinearLayout.LayoutParams layout = new LinearLayout.LayoutParams(-1, -2); layout.topMargin = dp(top); parent.addView(child, layout); }
    private void divider(LinearLayout root) { View line = new View(this); line.setBackgroundColor(Color.BLACK); LinearLayout.LayoutParams layout = new LinearLayout.LayoutParams(-1, dp(1)); layout.topMargin = dp(8); layout.bottomMargin = dp(4); root.addView(line, layout); }
    private static void setText(TextView view, String text) { if (!view.getText().toString().equals(text)) view.setText(text); }
    private static String date(String value) { try { return LocalDate.parse(value).format(DateTimeFormatter.ofPattern("d MMMM uuuu", new Locale("ru"))); } catch (Exception e) { return value; } }
    private Drawable checkDrawable() {
        return new Drawable() {
            final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
            @Override public void draw(Canvas canvas) {
                paint.setColor(Color.BLACK); paint.setStyle(Paint.Style.STROKE); paint.setStrokeWidth(dp(2));
                canvas.drawRect(dp(2), dp(4), dp(22), dp(24), paint);
                if (keep != null && keep.isChecked()) { Path path = new Path(); path.moveTo(dp(6), dp(13)); path.lineTo(dp(11), dp(19)); path.lineTo(dp(19), dp(9)); canvas.drawPath(path, paint); }
            }
            @Override public int getIntrinsicWidth() { return dp(30); }
            @Override public int getIntrinsicHeight() { return dp(28); }
            @Override public boolean isStateful() { return true; }
            @Override protected boolean onStateChange(int[] state) { invalidateSelf(); return true; }
            @Override public void setAlpha(int alpha) { paint.setAlpha(alpha); }
            @Override public void setColorFilter(ColorFilter filter) { paint.setColorFilter(filter); }
            @Override public int getOpacity() { return PixelFormat.TRANSLUCENT; }
        };
    }
}
