package app.kapatch;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Typeface;
import android.content.res.ColorStateList;
import android.graphics.drawable.ColorDrawable;
import android.graphics.drawable.RippleDrawable;
import android.view.Gravity;
import android.view.View;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** The courses to take the feed's problems from, as the app's Explore page lists them. courses.js has what it takes. */
abstract class Courses extends ScrollView {
    private static final int INK = 0xff21242c;
    private final Context c;
    private final boolean dark = Dark.isOn();
    private final LinearLayout in;

    abstract void picked(String path, String name);
    abstract void pressed(String button);

    Courses(Context c, JSONObject list) throws JSONException {
        super(c);
        this.c = c;
        setBackgroundColor(dark ? Dark.SURFACE : Color.WHITE);
        setClickable(true);
        in = column();
        in.setPadding(0, 0, 0, Ui.dp(c, 24));
        addView(in);
        String message = list.getString("message"), button = list.getString("button");
        if (!message.isEmpty()) {
            TextView words = Ui.text(c, message, 16, dark ? Color.WHITE : INK, Typeface.NORMAL);
            words.setLineSpacing(Ui.dp(c, 4), 1);
            in.addView(words, space(16, 24));
        }
        if (!button.isEmpty()) {
            TextView go = Ui.primary(c, button);
            go.setOnClickListener((v) -> pressed(button));
            LinearLayout.LayoutParams at = space(16, 16);
            at.width = -2;
            at.height = Ui.dp(c, 40);
            in.addView(go, at);
        }
        JSONArray mine = list.getJSONArray("mine"), groups = list.getJSONArray("groups");
        if (mine.length() > 0) {
            heading("Your courses");
            courses(in, mine, 16);
        }
        if (groups.length() > 0) heading(mine.length() > 0 ? "All courses" : "Choose a course");
        for (int i = 0; i < groups.length(); i++) {
            JSONObject group = groups.getJSONObject(i);
            LinearLayout fold = column();
            fold.setVisibility(GONE);
            courses(fold, group.getJSONArray("courses"), 32);
            Row row = new Row(group.getString("title"), 16, true);
            row.setOnClickListener((v) -> { row.open = !row.open; fold.setVisibility(row.open ? VISIBLE : GONE); row.say(); });
            in.addView(row, new LinearLayout.LayoutParams(-1, -2));
            in.addView(fold);
        }
    }

    private LinearLayout column() {
        LinearLayout column = new LinearLayout(c);
        column.setOrientation(LinearLayout.VERTICAL);
        return column;
    }

    private LinearLayout.LayoutParams space(int side, int top) {
        LinearLayout.LayoutParams at = new LinearLayout.LayoutParams(-1, -2);
        at.setMargins(Ui.dp(c, side), Ui.dp(c, top), Ui.dp(c, side), 0);
        return at;
    }

    private void heading(String words) {
        TextView title = Ui.text(c, words, 24, dark ? Color.WHITE : INK, Typeface.BOLD);
        title.setAccessibilityHeading(true);
        title.setPadding(0, 0, 0, Ui.dp(c, 8));
        in.addView(title, space(16, 24));
        View line = new View(c);
        line.setBackgroundColor(dark ? Dark.LINE : Ui.HAIRLINE);
        in.addView(line, new LinearLayout.LayoutParams(-1, Ui.dp(c, 1)));
    }

    private void courses(LinearLayout to, JSONArray courses, int left) throws JSONException {
        for (int i = 0; i < courses.length(); i++) {
            String path = courses.getJSONObject(i).getString("path"), name = courses.getJSONObject(i).getString("title");
            Row row = new Row(name, left, false);
            row.setOnClickListener((v) -> picked(path, name));
            to.addView(row, new LinearLayout.LayoutParams(-1, -2));
        }
    }

    /** 65dp, with a line under it from where its words start, and an arrow if it folds. */
    private final class Row extends TextView {
        private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final boolean folds;
        boolean open;

        Row(String words, int left, boolean folds) {
            super(c);
            this.folds = folds;
            setText(words);
            setTextSize(16);
            setTextColor(dark ? Color.WHITE : INK);
            setTypeface(Typeface.createFromAsset(c.getAssets(), "fonts/Lato-Regular.ttf"));
            setGravity(Gravity.CENTER_VERTICAL);
            setMinHeight(Ui.dp(c, 65));
            setPadding(Ui.dp(c, left), Ui.dp(c, 12), Ui.dp(c, folds ? 56 : 16), Ui.dp(c, 12));
            setBackground(new RippleDrawable(ColorStateList.valueOf(dark ? 0x33ffffff : 0x1f21242c), null, new ColorDrawable(-1)));
            setFocusable(true);
            say();
        }
        void say() {
            if (folds && android.os.Build.VERSION.SDK_INT >= 30) setStateDescription(open ? "Expanded" : "Collapsed");
            invalidate();
        }
        @Override
        protected void onDraw(Canvas canvas) {
            super.onDraw(canvas);
            float d = getResources().getDisplayMetrics().density;
            paint.setStyle(Paint.Style.FILL);
            paint.setColor(dark ? Dark.LINE : Ui.HAIRLINE);
            if (!open) canvas.drawRect(folds ? getPaddingLeft() : 16 * d, getHeight() - d, getWidth(), getHeight(), paint);
            if (!folds) return;
            paint.setStyle(Paint.Style.STROKE);
            paint.setStrokeWidth(2.25f * d);
            paint.setColor(dark ? Color.WHITE : 0xff909296);
            float x = getWidth() - 23 * d, y = getHeight() / 2f, up = open ? -1 : 1;
            canvas.drawLine(x - 7 * d, y - 3.5f * d * up, x + .7f * d, y + 4.2f * d * up, paint);
            canvas.drawLine(x - .7f * d, y + 4.2f * d * up, x + 7 * d, y - 3.5f * d * up, paint);
        }
    }
}
