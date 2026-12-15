"""Package the static app or preview it below a GitHub Pages-style folder."""
import argparse
import base64
import hashlib
import json
import mimetypes
import os
import re
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlsplit

ROOT = Path(__file__).resolve().parents[1]
# Explicit release inventory. A stray photo, test file or local export must
# never become a public URL just because it has a supported extension.
PUBLIC = """
index.html manifest.webmanifest sw.js
app/config.js app/demo.js app/gallery.js app/graphics.js app/photo-cache.js
app/photo.js app/push-consent.js app/register-sw.js app/store.js app/styles.css
app/ui.js app/visit-sheet.js
assets/icon.svg assets/icon-180.png assets/icon-192.png assets/icon-512.png
assets/bear-postmark.svg assets/village-cafe.webp
assets/fonts/OFL-baskervville.txt assets/fonts/OFL-dm-sans.txt
assets/fonts/baskervville-italic.ttf assets/fonts/baskervville-medium.ttf
assets/fonts/dm-sans-semibold.ttf assets/fonts/dm-sans.ttf
""".split()
mimetypes.add_type("application/manifest+json", ".webmanifest")
mimetypes.add_type("application/javascript", ".js")


def decode_url64(value):
    return base64.urlsafe_b64decode(value + "=" * (-len(value) % 4))


def public_config(require_live=False):
    url = os.getenv("SUPABASE_URL", "").strip().rstrip("/")
    key = os.getenv("SUPABASE_PUBLISHABLE_KEY", "").strip()
    vapid = os.getenv("VAPID_PUBLIC_KEY", "").strip()
    if require_live and not (url and key):
        raise ValueError("Set SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY in the repository's Actions variables before publishing.")
    if not (url or key or vapid):
        return None
    parsed = urlsplit(url)
    if (not re.fullmatch(r"https://[a-zA-Z0-9.-]+", url) or not parsed.hostname or parsed.username or parsed.password
            or parsed.path or parsed.query or parsed.fragment):
        raise ValueError("SUPABASE_URL must be an HTTPS project origin.")
    if not re.fullmatch(r"sb_publishable_[A-Za-z0-9_-]+", key):
        try:
            _, payload, _ = key.split(".")
            claims = json.loads(decode_url64(payload))
            role = claims.get("role") if isinstance(claims, dict) else None
        except (ValueError, TypeError):
            role = None
        if role != "anon":
            raise ValueError("Supply only a publishable or legacy anon key.")
    if vapid:
        try:
            public_key = decode_url64(vapid)
        except ValueError:
            public_key = b""
        if len(public_key) != 65 or public_key[0] != 4:
            raise ValueError("VAPID_PUBLIC_KEY must be an uncompressed P-256 public key.")
    value = {"supabaseUrl": url, "supabaseKey": key, "vapidPublicKey": vapid}
    return ("export const config = " + json.dumps(value) + ";\n").encode()


def inventory(require_live=False):
    files = {}
    for name in PUBLIC:
        path = ROOT / name
        if path.resolve() != path or not path.is_file():
            raise ValueError("Invalid public file: " + name)
        files[name] = path.read_bytes()
    config = public_config(require_live)
    if config:
        files["app/config.js"] = config
        origin = os.environ["SUPABASE_URL"].strip().rstrip("/").encode("ascii")
        files["index.html"] = files["index.html"].replace(
            b"connect-src 'self';", b"connect-src 'self' " + origin + b";")
    # Home Screen icons can outlive the page cache. Give each artwork revision
    # a distinct URL while keeping the original available to older installs.
    touch_icon = "assets/icon-180.png"
    artwork = files[touch_icon]
    revision = hashlib.sha256(artwork).hexdigest()[:12]
    revised_icon = f"assets/icon-180-{revision}.png"
    files[revised_icon] = artwork
    files["index.html"] = files["index.html"].replace(touch_icon.encode(), revised_icon.encode())
    if "sw.js" in files:
        checksum = hashlib.sha256()
        for name, data in sorted(files.items()):
            checksum.update(name.encode() + b"\0" + data + b"\0")
        public = ["./" + name for name in sorted(files) if name != "sw.js"]
        # A CDN can serve an older asset while a new release propagates.
        # The worker installs only if every response matches this exact build.
        integrity = {
            path: "sha256-" + base64.b64encode(hashlib.sha256(files[path[2:]]).digest()).decode("ascii")
            for path in public
        }
        sw = files["sw.js"].decode()
        sw = re.sub(r"^const RELEASE = .*?;$", "const RELEASE = '" + checksum.hexdigest()[:20] + "';", sw, flags=re.M)
        sw = re.sub(r"^const SHELL_FILES = .*?;$", lambda _: "const SHELL_FILES = " + json.dumps(public) + ";", sw, flags=re.M)
        sw = re.sub(r"^const INTEGRITY = .*?;$", lambda _: "const INTEGRITY = " + json.dumps(integrity) + ";", sw, flags=re.M)
        files["sw.js"] = sw.encode()
    return files


def build(output, require_live=False):
    files = inventory(require_live)
    required = {"index.html", "app/config.js", "app/store.js", "app/ui.js", "app/styles.css", "sw.js", "manifest.webmanifest"}
    missing = required.difference(files)
    if missing:
        raise ValueError("Missing app files: " + ", ".join(sorted(missing)))
    if output.exists() and any(output.iterdir()):
        raise ValueError("Choose an empty output folder so only app files are deployed.")
    for name, content in files.items():
        target = output / name
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(content)
    print(f"Packaged {len(files)} public files in {output}")


def serve(prefix, port):
    prefix = "/" + prefix.strip("/")
    if prefix != "/":
        prefix += "/"

    class Handler(BaseHTTPRequestHandler):
        def do_HEAD(self):
            self.respond(False)

        def do_GET(self):
            self.respond(True)

        def respond(self, body):
            path = unquote(urlsplit(self.path).path)
            if path == "/" and prefix != "/" or path == prefix.rstrip("/"):
                self.send_response(302)
                self.send_header("Location", prefix)
                self.end_headers()
                return
            if not path.startswith(prefix):
                self.send_error(404)
                return
            name = path[len(prefix):] or "index.html"
            files = inventory()
            if name not in files:
                self.send_error(404)
                return
            content = files[name]
            self.send_response(200)
            self.send_header("Content-Type", mimetypes.guess_type(name)[0] or "application/octet-stream")
            self.send_header("Content-Length", str(len(content)))
            self.send_header("Cache-Control", "no-cache")
            self.end_headers()
            if body:
                self.wfile.write(content)

        def log_request(self, code="-", size="-"):
            # Omit URL query strings, which may contain sign-in credentials.
            pass

    with ThreadingHTTPServer(("127.0.0.1", port), Handler) as server:
        print(f"Preview at http://localhost:{port}{prefix}", flush=True)
        server.serve_forever()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    package = commands.add_parser("build")
    package.add_argument("--output", type=Path, default=ROOT / "dist")
    package.add_argument("--require-live", action="store_true",
                         help="Require the public Supabase configuration for a private app release.")
    preview = commands.add_parser("serve")
    preview.add_argument("--prefix", default="/our_usual/")
    preview.add_argument("--port", type=int, default=4173)
    args = parser.parse_args()
    try:
        if args.command == "build":
            build(args.output, args.require_live)
        else:
            serve(args.prefix, args.port)
    except ValueError as error:
        parser.exit(2, f"{error}\n")
