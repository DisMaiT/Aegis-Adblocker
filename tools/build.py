#!/usr/bin/env python3
"""Assemble dist/chrome and dist/firefox from src/, generate icons, zip both."""
import json, os, shutil, subprocess, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "src")
DIST = os.path.join(ROOT, "dist")
VERSION = "1.1.1"

rulesets = json.load(open(os.path.join(SRC, "rules", "rulesets.json")))

COMMON = {
    "name": "Aegis Ad Blocker",
    "short_name": "Aegis",
    "version": VERSION,
    "description": "Fast, free, private ad & tracker blocking with element zapping and live stats. No accounts, no telemetry, no nags.",
    "manifest_version": 3,
    "icons": {s: f"icons/icon{s}.png" for s in ("16", "32", "48", "128")},
    "action": {
        "default_popup": "popup.html",
        "default_icon": {s: f"icons/icon{s}.png" for s in ("16", "32", "48", "128")},
    },
    "options_ui": {"page": "options.html", "open_in_tab": True},
    "content_scripts": [{
        "matches": ["http://*/*", "https://*/*"],
        "js": ["content.js"],
        "run_at": "document_start",
        "all_frames": True,
    }, {
        "matches": ["http://*/*", "https://*/*"],
        "js": ["stubs.js"],
        "run_at": "document_start",
        "world": "MAIN",
    }, {
        "matches": ["*://www.youtube.com/*", "*://m.youtube.com/*", "*://music.youtube.com/*"],
        "js": ["yt.js"],
        "run_at": "document_start",
        "world": "MAIN",
    }, {
        "matches": ["*://*.primevideo.com/*", "*://*.amazon.com/*", "*://*.amazon.co.uk/*",
                    "*://*.amazon.de/*", "*://*.amazon.co.jp/*", "*://*.amazon.ca/*"],
        "js": ["prime.js"],
        "run_at": "document_start",
        "world": "MAIN",
    }],
    "declarative_net_request": {"rule_resources": rulesets},
}

chrome = dict(COMMON)
chrome.update({
    "minimum_chrome_version": "121",
    "background": {"service_worker": "background.js"},
    "permissions": ["declarativeNetRequest", "declarativeNetRequestFeedback",
                    "storage", "tabs", "scripting", "webNavigation", "alarms"],
    "host_permissions": ["<all_urls>"],
})

firefox = dict(COMMON)
firefox.update({
    "background": {"scripts": ["background.js"]},
    "permissions": ["declarativeNetRequest", "storage", "tabs", "scripting",
                    "webNavigation", "webRequest", "alarms"],
    "host_permissions": ["<all_urls>"],
    "browser_specific_settings": {
        "gecko": {
            "id": "aegis@holovault.gg",
            "strict_min_version": "128.0",
            "data_collection_permissions": {"required": ["none"]},
        }
    },
})

FILES = ["background.js", "content.js", "yt.js", "stubs.js", "prime.js", "popup.html", "popup.js",
         "options.html", "options.js"]

def make_icons(icon_dir):
    from PIL import Image, ImageDraw
    os.makedirs(icon_dir, exist_ok=True)
    S = 512
    img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    # shield
    pts = [(256, 26), (466, 106), (466, 260), (430, 370), (340, 452), (256, 492),
           (172, 452), (82, 370), (46, 260), (46, 106)]
    # vertical gradient fill by drawing scanline-clipped polygons
    top, bot = (129, 140, 248), (79, 70, 229)
    mask = Image.new("L", (S, S), 0)
    ImageDraw.Draw(mask).polygon(pts, fill=255)
    grad = Image.new("RGBA", (S, S))
    gd = ImageDraw.Draw(grad)
    for y in range(S):
        t = y / S
        gd.line([(0, y), (S, y)], fill=tuple(int(a + (b - a) * t) for a, b in zip(top, bot)) + (255,))
    img.paste(grad, (0, 0), mask)
    # checkmark
    d = ImageDraw.Draw(img)
    d.line([(150, 262), (228, 340), (368, 190)], fill=(255, 255, 255, 255), width=52, joint="curve")
    for r in (150, 228, 368):
        pass
    for p in [(150, 262), (228, 340), (368, 190)]:
        d.ellipse([p[0]-26, p[1]-26, p[0]+26, p[1]+26], fill=(255, 255, 255, 255))
    for s in (16, 32, 48, 128):
        img.resize((s, s), Image.LANCZOS).save(os.path.join(icon_dir, f"icon{s}.png"))

def build(name, manifest):
    out = os.path.join(DIST, name)
    shutil.rmtree(out, ignore_errors=True)
    os.makedirs(out)
    for f in FILES:
        shutil.copy(os.path.join(SRC, f), out)
    shutil.copytree(os.path.join(SRC, "rules"), os.path.join(out, "rules"))
    os.remove(os.path.join(out, "rules", "rulesets.json"))
    if name == "chrome":
        # firefox needs blocked_domains for stats; chrome does not
        os.remove(os.path.join(out, "rules", "blocked_domains.json"))
    make_icons(os.path.join(out, "icons"))
    with open(os.path.join(out, "manifest.json"), "w") as f:
        json.dump(manifest, f, indent=1)
    zip_path = os.path.join(DIST, f"aegis-{name}-{VERSION}.zip")
    if os.path.exists(zip_path):
        os.remove(zip_path)
    subprocess.run(["zip", "-qr", zip_path, "."], cwd=out, check=True)
    print(f"built {name}: {out}  ->  {zip_path} ({os.path.getsize(zip_path)//1024} KB)")

build("chrome", chrome)
build("firefox", firefox)
