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
import java.io.DataInputStream;
import java.io.FileNotFoundException;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.GeneralSecurityException;
import java.util.Arrays;
import javax.crypto.Cipher;
import javax.crypto.CipherInputStream;
import javax.crypto.SecretKeyFactory;
import javax.crypto.spec.IvParameterSpec;
import javax.crypto.spec.PBEKeySpec;
import javax.crypto.spec.SecretKeySpec;
import org.json.JSONException;
import org.json.JSONObject;

/** The app's own updates: release.sh puts each build, encrypted, in a public repository, and the newest one installs over this one. */
final class Updates {
    /** What FeedRow shows above its row. */
    enum Step { NONE, AVAILABLE, DOWNLOADING, INSTALLING, FAILED }
    static volatile Step step = Step.NONE;
    static volatile int percent;

    private static final String DONE = "app.kapatch.INSTALLED";
    private static final long CHECK_EVERY_MS = 30 * 60000;
    private static final int TIMEOUT_MS = 25000, HEAD = 16;
    private static volatile long checkedAt = -CHECK_EVERY_MS;
    private static boolean asked; // for Android's permission
    private static volatile String newest; // its tag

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
                newest = newest(build);
                if (newest.equals(build.getString("tag"))) return;
                show(activity, Step.AVAILABLE);
            } catch (IOException | JSONException | RuntimeException e) {
                checkedAt = -CHECK_EVERY_MS; // perhaps there was no connection
                android.util.Log.w("KaPatch", "update check", e);
            }
        }).start();
    }

    /** What build.sh wrote: this build's release, where the releases are, and the key they're encrypted with. Null if it was built without one. */
    private static JSONObject build(Context c) throws IOException, JSONException {
        try (InputStream in = c.getAssets().open("ka/build.json")) { return new JSONObject(KaPatch.read(in)); }
        catch (FileNotFoundException e) { return null; }
    }

    /** GitHub answers .../releases/latest with the address of the newest release, which ends in its tag. Unlike its API, that has no limit per address, which phones share. */
    private static String newest(JSONObject build) throws IOException, JSONException {
        HttpURLConnection http = open(build.getString("releases") + "/latest");
        http.setInstanceFollowRedirects(false);
        int status = http.getResponseCode();
        String to = http.getHeaderField("Location");
        http.disconnect();
        if (status != 302 || to == null || !to.contains("/releases/tag/")) throw new IOException("HTTP " + status + " " + to);
        return Uri.parse(to).getLastPathSegment();
    }

    /** What release.sh's "openssl enc" wrote: "Salted__", 8 bytes of salt, and the app. Whether it's really ours is for Android to check, by its signature. */
    private static InputStream decrypted(InputStream in, String key) throws IOException, GeneralSecurityException {
        byte[] head = new byte[HEAD];
        new DataInputStream(in).readFully(head);
        byte[] made = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(new PBEKeySpec(key.toCharArray(), Arrays.copyOfRange(head, 8, HEAD), 1, 384)).getEncoded();
        Cipher cipher = Cipher.getInstance("AES/CTR/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, new SecretKeySpec(made, 0, 32, "AES"), new IvParameterSpec(made, 32, 16));
        return new CipherInputStream(in, cipher);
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
            catch (IOException | JSONException | GeneralSecurityException | RuntimeException e) { android.util.Log.w("KaPatch", "update", e); show(activity, Step.FAILED); }
        }).start();
    }

    /** From Android 12 on, an app may replace itself without Android asking again. */
    private static void install(Activity activity) throws IOException, JSONException, GeneralSecurityException {
        PackageInstaller installer = activity.getPackageManager().getPackageInstaller();
        for (PackageInstaller.SessionInfo old : installer.getMySessions()) installer.abandonSession(old.getSessionId()); // cut short
        PackageInstaller.SessionParams about = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
        about.setAppPackageName(activity.getPackageName());
        if (Build.VERSION.SDK_INT >= 31) about.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED);
        int id = installer.createSession(about);
        try (PackageInstaller.Session session = installer.openSession(id)) {
            JSONObject build = build(activity);
            HttpURLConnection http = open(build.getString("releases") + "/download/" + newest + "/app.enc");
            if (http.getResponseCode() != 200) throw new IOException("HTTP " + http.getResponseCode());
            long size = http.getContentLengthLong() - HEAD, done = 0;
            try (InputStream in = decrypted(http.getInputStream(), build.getString("key")); OutputStream out = session.openWrite("app", 0, size)) {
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
