package app.kapatch;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Typeface;
import android.graphics.drawable.ColorDrawable;
import android.os.SystemClock;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.SeekBar;
import android.widget.TextView;
import java.util.Locale;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** A recorded question: how its tries went, its picture, which is the page's (screens.js), and its time to replay it on. */
abstract class Question extends LinearLayout {
    private static final int SPEED = 4, FRAME_MS = 100;
    private final Context c;
    private final FrameLayout picture;

    abstract void act(int id);
    /** Shows the question as it was then; -1 is as it was left. */
    abstract void seek(double time);

    Question(Context c, JSONObject said, View web) throws JSONException {
        super(c);
        this.c = c;
        setOrientation(VERTICAL);
        setBackgroundColor(Screen.paper());
        setClickable(true);
        LinearLayout head = new LinearLayout(c);
        head.setGravity(Gravity.CENTER_VERTICAL);
        head.setPadding(Ui.dp(c, 16), 0, Ui.dp(c, 4), 0);
        head.addView(Screen.badges(c, said.getJSONArray("badges")), new LayoutParams(0, -2, 1));
        head.addView(new Arrow("Previous question", 90, said.optInt("before")), new LayoutParams(Ui.dp(c, 48), Ui.dp(c, 48)));
        head.addView(new Arrow("Next question", -90, said.optInt("after")), new LayoutParams(Ui.dp(c, 48), Ui.dp(c, 48)));
        addView(head, new LayoutParams(-1, Ui.dp(c, 56)));
        line();
        picture = new FrameLayout(c);
        ((ViewGroup) web.getParent()).removeView(web);
        picture.addView(web, new FrameLayout.LayoutParams(-1, -1));
        addView(picture, new LayoutParams(-1, 0, 1));
        if (said.isNull("time")) return;
        line();
        Track track = new Track(said.getJSONObject("time"));
        addView(track, new LayoutParams(-1, Ui.dp(c, 48)));
        LinearLayout foot = new LinearLayout(c);
        foot.setGravity(Gravity.CENTER_VERTICAL);
        foot.setPadding(Ui.dp(c, 16), 0, Ui.dp(c, 16), Ui.dp(c, 12));
        foot.addView(track.play, new LayoutParams(-2, Ui.dp(c, 40)));
        LayoutParams beside = new LayoutParams(0, -2, 1);
        beside.leftMargin = Ui.dp(c, 16);
        foot.addView(track.now, beside);
        addView(foot);
        track.show();
    }

    /** Before the screen goes: the web view is the activity's. */
    void release(View web) { if (web.getParent() == picture) picture.removeView(web); }

    private void line() {
        View line = new View(c);
        line.setBackgroundColor(Screen.line());
        addView(line, new LayoutParams(-1, Ui.dp(c, 1)));
    }

    static boolean isDot(String key) { return "correct incorrect calculator hint skip reload".contains(key); }

    static int color(String key) {
        boolean dark = Dark.isOn();
        switch (key) {
            case "working": return dark ? 0xff6b93d6 : 0xffa5c6fb;
            case "entering": return 0xff9059ff;
            case "stroke": return dark ? 0xffd6e4ff : 0xff1b50b3;
            case "erase": return 0xffe07b00;
            case "correct": return dark ? 0xff3fae49 : 0xff00880b;
            case "incorrect": return dark ? 0xfff0584a : 0xffd92916;
            case "calculator": return Screen.ink();
            case "hint": return 0xffffb100;
            case "hidden": return dark ? 0xff6d7078 : 0xffb8b9bb;
            case "idle": return dark ? 0x29ffffff : 0x1421242c; // the bare track
            default: return 0xff909296;
        }
    }

    private static String clock(double ms) { long s = Math.round(ms / 1000); return String.format(Locale.ROOT, "%d:%02d", s / 60, s % 60); }

    private final class Arrow extends View {
        private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final int turned;
        Arrow(String name, int turned, int id) {
            super(c);
            this.turned = turned;
            setContentDescription(name);
            setEnabled(id != 0);
            setAlpha(id == 0 ? .3f : 1);
            if (id == 0) return;
            Screen.press(this);
            setOnClickListener((v) -> act(id));
        }
        @Override
        protected void onDraw(Canvas canvas) { Screen.chevron(canvas, paint, getWidth() / 2f, getHeight() / 2f, getResources().getDisplayMetrics().density, turned); }
    }

    /** The question's time, with what was done when. Its position is in ms from the start. */
    private final class Track extends SeekBar implements SeekBar.OnSeekBarChangeListener {
        final TextView play = Ui.button(c, "Replay", Screen.blue(), Ui.BORDER), now = Ui.text(c, "", 14, Screen.muted(), Typeface.NORMAL);
        private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final JSONArray parts, dots, events;
        private final double start;
        private double at;
        private boolean playing;
        private long last;

        Track(JSONObject time) throws JSONException {
            super(c);
            parts = time.getJSONArray("parts");
            dots = time.getJSONArray("dots");
            events = time.getJSONArray("events");
            start = time.getDouble("start");
            setMax((int) Math.ceil(time.getDouble("end") - start));
            at = getMax();
            setProgress(getMax());
            setProgressDrawable(new ColorDrawable(0));
            setThumb(new ColorDrawable(0));
            setBackground(null);
            setPadding(Ui.dp(c, 24), 0, Ui.dp(c, 24), 0);
            setContentDescription("Replay position");
            setOnSeekBarChangeListener(this);
            now.setSingleLine();
            now.setEllipsize(android.text.TextUtils.TruncateAt.END);
            play.setOnClickListener((v) -> {
                if (!playing && at >= getMax()) at = 0;
                turn(!playing);
            });
        }

        private void turn(boolean on) {
            playing = on;
            play.setText(on ? "Pause" : "Replay");
            last = SystemClock.uptimeMillis();
            if (on) postOnAnimation(this::step);
        }
        private void step() {
            if (!playing || !isAttachedToWindow()) return;
            long time = SystemClock.uptimeMillis();
            at = Math.min(getMax(), at + SPEED * Math.min(FRAME_MS, time - last));
            last = time;
            setProgress((int) at);
            show();
            if (at >= getMax()) turn(false); else postOnAnimation(this::step);
        }

        void show() {
            boolean end = at >= getMax();
            String doing = "";
            for (int i = 0; !end && i < events.length() && events.optJSONArray(i).optDouble(0) <= start + at; i++) doing = " · " + events.optJSONArray(i).optString(1);
            now.setText(clock(at) + " / " + clock(getMax()) + doing);
            seek(end ? -1 : start + at);
        }

        @Override public void onProgressChanged(SeekBar bar, int progress, boolean byUser) { if (byUser) { at = progress; show(); } }
        @Override public void onStartTrackingTouch(SeekBar bar) { turn(false); }
        @Override public void onStopTrackingTouch(SeekBar bar) {}

        private float x(double ms) { return getPaddingLeft() + (float) (ms / Math.max(1, getMax())) * (getWidth() - getPaddingLeft() - getPaddingRight()); }

        @Override
        protected void onDraw(Canvas canvas) {
            float d = getResources().getDisplayMetrics().density, y = getHeight() / 2f, left = x(0), right = x(getMax());
            canvas.save();
            android.graphics.Path round = new android.graphics.Path();
            round.addRoundRect(left, y - 3 * d, right, y + 3 * d, 3 * d, 3 * d, android.graphics.Path.Direction.CW);
            canvas.clipPath(round);
            canvas.drawColor(color("idle"));
            for (int i = 0; i < parts.length(); i++) {
                JSONArray part = parts.optJSONArray(i);
                if (part.optString(0).equals("idle")) continue;
                float from = x(part.optDouble(1) - start);
                paint.setColor(color(part.optString(0)));
                canvas.drawRect(from, y - 3 * d, Math.max(from + d, x(part.optDouble(2) - start)), y + 3 * d, paint);
            }
            canvas.restore();
            for (int i = 0; i < dots.length(); i++) knob(canvas, x(dots.optJSONArray(i).optDouble(1) - start), y, 7 * d, color(dots.optJSONArray(i).optString(0)), d);
            knob(canvas, x(at), y, 9 * d, Screen.blue(), d);
        }
        private void knob(Canvas canvas, float x, float y, float r, int color, float d) {
            paint.setColor(Dark.isOn() && color == Screen.blue() ? Color.WHITE : Screen.paper());
            canvas.drawCircle(x, y, r, paint);
            paint.setColor(color);
            canvas.drawCircle(x, y, r - 2 * d, paint);
        }
    }
}
