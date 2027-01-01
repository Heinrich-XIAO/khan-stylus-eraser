"""patch.py <folder apktool made>: the changes to the Khan Academy app. Each must fit exactly, or nothing is built."""
import pathlib, re, sys

app = pathlib.Path(sys.argv[1])
OLD, NEW = "org.khanacademy.android", "org.khanacademy.android.finger"  # another name, so that it stands beside the real app
WEBVIEW = "com/reactnativecommunity/webview"
LOAD = "Lapp/kapatch/KaPatch;->load(Landroid/webkit/WebView;Ljava/lang/String;"


def edit(path, *changes):
    text = path.read_text()
    for pattern, new, times in changes:
        text, n = re.subn(pattern, new, text)
        if n != times:
            sys.exit(f"{path.name}: {pattern!r} fits {n} times, not {times}. The app has changed.")
    path.write_text(text)


def smali(having):
    found = [f for f in app.glob(f"smali*/{WEBVIEW}/*.smali") if having in f.read_text()]
    if len(found) != 1:
        sys.exit(f"{having!r} is in {len(found)} classes, not one. The app has changed.")
    return found[0]


VIEW = r"Landroid/webkit/WebView;->loadUrl\(Ljava/lang/String;"
edit(smali("->loadUrl("),
     (rf"invoke-virtual (\{{\w+, \w+, \w+\}}), {VIEW}Ljava/util/Map;\)V", rf"invoke-static \1, {LOAD}Ljava/util/Map;)V", 1),
     (rf"invoke-virtual (\{{\w+, \w+\}}), {VIEW}\)V", rf"invoke-static \1, {LOAD})V", 2))
FINISHED = r"(    invoke-super \{p0, p1, p2\}, Landroid/webkit/WebViewClient;->onPageFinished\(Landroid/webkit/WebView;Ljava/lang/String;\)V\n)"
edit(smali("Landroid/webkit/WebViewClient;->onPageFinished("),
     (FINISHED, r"\1\n    invoke-static {p1, p2}, Lapp/kapatch/KaPatch;->finished(Landroid/webkit/WebView;Ljava/lang/String;)V\n", 1))

# Dark mode's colors: every background of the app's own screens, the bar at their top, and the status bar.
BACKGROUND = r"(\.method public static final n\(Landroid/view/View;Ljava/lang/Integer;\)V\n    \.locals \d+\n)"
edit(next(app.glob("smali*/com/facebook/react/uimanager/a.smali")),
     (BACKGROUND, r"\1\n    invoke-static {p0, p1}, Lapp/kapatch/Dark;->shade(Landroid/view/View;Ljava/lang/Integer;)Ljava/lang/Integer;\n\n    move-result-object p1\n", 1))
edit(next(app.glob("smali*/com/swmansion/rnscreens/t0.smali")),
     (r"invoke-virtual (\{\w+, \w+\}), Landroid/view/View;->setBackgroundColor\(I\)V", r"invoke-static \1, Lapp/kapatch/Dark;->header(Landroid/view/View;I)V", 2))
edit(next(app.glob("smali*/com/facebook/react/modules/statusbar/StatusBarModule$b.smali")),
     (r"invoke-virtual (\{\w+, \w+\}), Landroid/view/Window;->setStatusBarColor\(I\)V", r"invoke-static \1, Lapp/kapatch/Dark;->statusBar(Landroid/view/Window;I)V", 2))

# The app only starts in a process with one of Khan Academy's own names; its internal "tools" build gives up its place.
edit(next(app.glob("smali*/org/khanacademy/android/Application.smali")), (rf'"{re.escape(OLD)}\.tools"', f'"{NEW}"', 1))

manifest = app / "AndroidManifest.xml"
text = manifest.read_text()
text = re.sub(rf'(android:authorities="){re.escape(OLD)}', rf"\1{NEW}", text)
text = text.replace(f'"{OLD}.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION"', f'"{NEW}.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION"')
text = text.replace(f'package="{OLD}"', f'package="{NEW}"', 1)
text = re.sub(r' android:(requiredSplitTypes|splitTypes)="[^"]*"', "", text)
text = re.sub(r'\n\s*<meta-data android:name="com\.android\.(vending\.splits(\.required)?|stamp\.[a-z]+|vending\.derived\.apk\.id)"[^>]*/>', "", text)
text = re.sub(r"(<manifest[^>]*>)", r'\1\n    <uses-permission android:name="android.permission.RECORD_AUDIO"/>\n    <uses-permission android:name="android.permission.MODIFY_AUDIO_SETTINGS"/>\n    <uses-permission android:name="android.permission.REQUEST_INSTALL_PACKAGES"/>\n    <uses-permission android:name="android.permission.UPDATE_PACKAGES_WITHOUT_USER_ACTION"/>', text, count=1)
text = text.replace("</application>", f'''    <provider android:name="app.kapatch.FeedRow" android:authorities="{NEW}.feedrow" android:exported="false"/>
        <activity android:name="app.kapatch.SiteActivity" android:exported="false" android:theme="@android:style/Theme.Material.Light.NoActionBar" android:windowSoftInputMode="adjustResize" android:configChanges="keyboard|keyboardHidden|orientation|screenLayout|screenSize|smallestScreenSize|uiMode"/>
    </application>''', 1)
manifest.write_text(text)
