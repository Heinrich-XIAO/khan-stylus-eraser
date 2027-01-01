package app.kapatch;

import android.content.Context;
import android.text.SpannableStringBuilder;
import android.view.View;
import android.view.ViewGroup;
import android.widget.TextView;
import java.io.IOException;
import org.json.JSONException;
import org.json.JSONObject;

/** This build's release in the app's own line at the end of its settings: "Khan Academy 8.5.2 (104969)" becomes "Khan Academy 8.5.2-82f4975 (104969)". */
final class Version {
    private final String tag, theirs; // null in a build without a release; theirs is how the line has Khan Academy's version

    Version(Context c) {
        String tag = null;
        try {
            JSONObject build = Updates.build(c);
            if (build != null) tag = build.getString("tag");
        } catch (IOException | JSONException e) { android.util.Log.w("KaPatch", "version", e); }
        this.tag = tag;
        theirs = tag == null ? null : tag.substring(0, tag.lastIndexOf('-')) + " (";
    }

    /** Only what's shown changes: the app compares its version with the oldest one Khan Academy still supports. */
    void show(View view) {
        if (tag == null) return;
        if (view instanceof ViewGroup) {
            ViewGroup group = (ViewGroup) view;
            for (int i = 0; i < group.getChildCount(); i++) show(group.getChildAt(i));
        } else if (view instanceof TextView) {
            CharSequence text = ((TextView) view).getText();
            int at = text.toString().indexOf(theirs);
            // A builder keeps the spans, which have the colors and the links after the version.
            if (at >= 0) ((TextView) view).setText(new SpannableStringBuilder(text).replace(at, at + theirs.length(), tag + " ("));
        }
    }
}
