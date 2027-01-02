"""bundle.py <repo> <folder>: the extension for the app, in the order its manifest gives. In each script, KA_TOKEN stands for KaPatch.java's.
screen.js goes on the app's own exercise pages, site.js on the website's pages in the app's other screen, pages.js in the app's own two pages, which are in ext/ with what they load."""
import json, pathlib, re, shutil, sys

here, repo, out = pathlib.Path(__file__).parent, pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2])
manifest = json.loads((repo / "manifest.json").read_text())
STARTS = ["document_start", "document_end", "document_idle"]

read = lambda *files: "\n".join(f.read_text() for f in files)
scope = lambda text, params="", args="": f"(({params}) => {{\n{text}\n}})({args});\n"

worker = (repo / manifest["background"]["service_worker"]).read_text()
imported = [f for call in re.findall(r"^importScripts\((.*?)\);", worker, re.M | re.S) for f in re.findall(r'"([^"]+)"', call)]
background = scope(read(*(repo / f for f in imported)) + "\n" + worker, "chrome, fetch, importScripts", "backgroundChrome, backgroundFetch, () => {}")
shim = (here / "shim.js").read_text()


def scripts(world):
    groups = sorted((c for c in manifest["content_scripts"] if c.get("world", "ISOLATED") == world), key=lambda c: STARTS.index(c.get("run_at", "document_idle")))
    return [repo / f for c in groups for f in c["js"]]


def page(first=""):
    isolated = scope("const kaApp = { open: (path) => KaNative.exercise(KA_TOKEN, path) };\n" + read(*scripts("ISOLATED")), "chrome", "pageChrome")
    main = scope("const kaApp = { keepEdges: (px) => KaNative.keepEdges(KA_TOKEN, px) };\n" + read(*scripts("MAIN")))
    return f"if (!window.kaPhone) {{ window.kaPhone = true;\n{shim}\n{first}{background}{isolated}{main}}}"


out.mkdir(parents=True, exist_ok=True)
(out / "screen.js").write_text(page())
(out / "site.js").write_text(page((here / "site.js").read_text()))
(out / "pages.js").write_text(f"{shim}\n{read(here / 'pages.js', here / 'screens.js', here / 'courses.js')}\n{background}")
(out / "ext").mkdir(exist_ok=True)
for f in here.glob("*.html"):
    shutil.copy(f, out / "ext")
    for name in re.findall(r'<(?:script src|link rel="stylesheet" href)="([^"]+)"', f.read_text()):
        (out / "ext" / name).parent.mkdir(parents=True, exist_ok=True)
        shutil.copy(repo / name, out / "ext" / name)
for d in ["fonts", "icons", "mathjax"]:
    shutil.copytree(repo / d, out / "ext" / d, dirs_exist_ok=True, ignore=shutil.ignore_patterns("*.svg", "social*"))
