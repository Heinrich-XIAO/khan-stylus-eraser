package app.kapatch;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageInstaller;
import android.net.Uri;
import android.os.Build;
import android.os.SystemClock;
import android.provider.Settings;
import java.io.FileNotFoundException;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import org.json.JSONException;
import org.json.JSONObject;

/** The app's own updates: release.sh puts each build in a private repository, and the newest one installs over this one. */
final class Updates {
    /** What FeedRow shows above its row. */
    enum Step { NONE, AVAILABLE, DOWNLOADING, INSTALLING, FAILED }
    static volatile Step step = Step.NONE;
    static volatile int percent;

    private static final String DONE = "app.kapatch.INSTALLED";
    private static final long CHECK_EVERY_MS = 30 * 60000;
    private static final int TIMEOUT_MS = 25000;
    private static volatile long checkedAt = -CHECK_EVERY_MS;
    private static boolean asked; // for Android's permission
    private static volatile JSONObject newest; // its file, as GitHub describes it

    private Updates() {}

    /** When the home page comes to the front. */
    static void check(Activity activity) {
        if (asked) {
            asked = false;
            if (activity.getPackageManager().canRequestPackageInstalls()) start(activity);
        }
        if (step != Step.NONE || SystemClock.elapsedRealtime() - checkedAt < CHECK_EVERY_MS) return;
        checkedAt = SystemClock.elapsedRealtime();
        new Thread(() -> {
            try {
                JSONObject build = build(activity);
                if (build == null) return;
                JSONObject release;
                try (InputStream in = get(build.getString("latest"), build, "application/vnd.github+json").getInputStream()) { release = new JSONObject(KaPatch.read(in)); }
                if (release.getString("tag_name").equals(build.getString("tag"))) return;
                newest = release.getJSONArray("assets").getJSONObject(0);
                show(activity, Step.AVAILABLE);
            } catch (IOException | JSONException | RuntimeException e) {
                checkedAt = -CHECK_EVERY_MS; // perhaps there was no connection
                android.util.Log.w("KaPatch", "update check", e);
            }
        }).start();
    }

    /** What build.sh wrote: this build's release, where the newest is, and a key that only reads that repository. Null if it was built without one. */
    private static JSONObject build(Context c) throws IOException, JSONException {
        try (InputStream in = c.getAssets().open("ka/build.json")) { return new JSONObject(KaPatch.read(in)); }
        catch (FileNotFoundException e) { return null; }
    }

    private static HttpURLConnection get(String url, JSONObject build, String accept) throws IOException, JSONException {
        HttpURLConnection http = open(url);
        http.setInstanceFollowRedirects(false); // the file is on another host, which mustn't get the key
        http.setRequestProperty("Authorization", "Bearer " + build.getString("key"));
        http.setRequestProperty("Accept", accept);
        int status = http.getResponseCode();
        if (status == 302) { http = open(http.getHeaderField("Location")); status = http.getResponseCode(); }
        if (status != 200) throw new IOException("HTTP " + status);
        return http;
    }

    private static HttpURLConnection open(String url) throws IOException {
        HttpURLConnection http = (HttpURLConnection) new URL(url).openConnection();
        http.setConnectTimeout(TIMEOUT_MS);
        http.setReadTimeout(TIMEOUT_MS);
        return http;
    }

    /** Android has to allow this app to install apps, once. That's asked first, and the update carries on when the learner is back. */
    static void start(Activity activity) {
        if (step != Step.AVAILABLE && step != Step.FAILED) return;
        if (!activity.getPackageManager().canRequestPackageInstalls()) {
            asked = true;
            activity.startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + activity.getPackageName())));
            return;
        }
        percent = 0;
        show(activity, Step.DOWNLOADING);
        new Thread(() -> {
            try { install(activity); }
            catch (IOException | JSONException | RuntimeException e) { android.util.Log.w("KaPatch", "update", e); show(activity, Step.FAILED); }
        }).start();
    }

    /** From Android 12 on, an app may replace itself without Android asking again. */
    private static void install(Activity activity) throws IOException, JSONException {
        PackageInstaller installer = activity.getPackageManager().getPackageInstaller();
        for (PackageInstaller.SessionInfo old : installer.getMySessions()) installer.abandonSession(old.getSessionId()); // cut short
        PackageInstaller.SessionParams about = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
        about.setAppPackageName(activity.getPackageName());
        if (Build.VERSION.SDK_INT >= 31) about.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED);
        int id = installer.createSession(about);
        try (PackageInstaller.Session session = installer.openSession(id)) {
            long size = newest.getLong("size"), done = 0;
            try (InputStream in = get(newest.getString("url"), build(activity), "application/octet-stream").getInputStream(); OutputStream out = session.openWrite("app", 0, size)) {
                byte[] part = new byte[65536];
                for (int n; (n = in.read(part)) > 0;) {
                    out.write(part, 0, n);
                    done += n;
                    int now = (int) (100 * done / size);
                    if (now != percent) { percent = now; show(activity, Step.DOWNLOADING); }
                }
                session.fsync(out);
            }
            show(activity, Step.INSTALLING);
            session.commit(answer(activity));
        }
    }

    @SuppressLint("UnspecifiedRegisterReceiverFlag")
    private static android.content.IntentSender answer(Activity activity) {
        Context app = activity.getApplicationContext();
        BroadcastReceiver receiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context c, Intent said) {
                int status = said.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
                if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) { activity.startActivity(said.getParcelableExtra(Intent.EXTRA_INTENT)); return; }
                app.unregisterReceiver(this);
                android.util.Log.i("KaPatch", "update: " + status + " " + said.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE));
                show(activity, status == PackageInstaller.STATUS_FAILURE_ABORTED ? Step.AVAILABLE : Step.FAILED); // a success ends this process, and Android doesn't let it start again by itself
            }
        };
        if (Build.VERSION.SDK_INT >= 33) app.registerReceiver(receiver, new IntentFilter(DONE), Context.RECEIVER_NOT_EXPORTED);
        else app.registerReceiver(receiver, new IntentFilter(DONE));
        int flags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0); // Android adds its answer
        return PendingIntent.getBroadcast(app, 0, new Intent(DONE).setPackage(app.getPackageName()), flags).getIntentSender();
    }

    /** FeedRow looks whenever the page draws. */
    private static void show(Activity activity, Step now) {
        step = now;
        activity.getWindow().getDecorView().postInvalidate();
    }
}
