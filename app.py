#!/usr/bin/env python3
"""
SOMRAIY LG - AI Video Dubbing engine.

This module holds the dubbing pipeline (DubbingAPI). It is served over HTTP by
server.py, which also serves the Next.js UI build (out/). The desktop app is the
Electron shell in electron/, which starts server.py automatically.

Pipeline Stages:
1. Media Ingestion: Download MP4 video and audio stream using yt-dlp (or handle local file).
2. Audio Extraction: Convert audio to 16kHz mono uncompressed PCM WAV using ffmpeg.
3. Speech-to-Text: Run faster-whisper (int8 quantization) to extract timestamped dialogue segments.
4. Translation: Translate dialogue segments to Khmer (km) via deep-translator.
5. Voiceover Synthesis: Synthesize Khmer neural speech using edge-tts (Piseth or Sreymom).
6. Audio-Video Remux: Mix Khmer voiceover track with original video using ffmpeg.
"""

import os
import sys
import re
import json
import math
import time
import shutil
import wave
import asyncio
import threading
import subprocess
import traceback
from pathlib import Path

# Third-party imports are dynamically validated/imported with fallbacks
try:
    import numpy as np
except ImportError:
    np = None

# Suppress huggingface symlink warning on standard Windows installs
os.environ["HF_HUB_DISABLE_SYMLINKS_WARNING"] = "1"

# Automatically load .env file if present
_env_file = os.path.join(os.path.dirname(os.path.abspath(__file__)), ".env")
if os.path.isfile(_env_file):
    try:
        with open(_env_file, "r", encoding="utf-8") as _ef:
            for _line in _ef:
                _line = _line.strip()
                if _line and not _line.startswith("#") and "=" in _line:
                    _k, _v = _line.split("=", 1)
                    os.environ.setdefault(_k.strip(), _v.strip())
    except Exception:
        pass

def ensure_windows_runtime_dlls():
    """
    On Windows machines without global VC++ 2015-2022 redistributable, ensure ctranslate2
    can locate msvcp140.dll by copying from numpy.libs if needed.
    """
    if sys.platform != "win32":
        return
    try:
        import ctranslate2
    except (ImportError, OSError):
        try:
            import numpy
            numpy_dir = os.path.dirname(numpy.__file__)
            numpy_libs = os.path.join(os.path.dirname(numpy_dir), "numpy.libs")
            if os.path.isdir(numpy_libs):
                for f in os.listdir(numpy_libs):
                    if f.startswith("msvcp140") and f.endswith(".dll"):
                        src = os.path.join(numpy_libs, f)
                        ct_dir = os.path.join(os.path.dirname(numpy_dir), "ctranslate2")
                        if os.path.isdir(ct_dir):
                            dst = os.path.join(ct_dir, "msvcp140.dll")
                            if not os.path.isfile(dst):
                                shutil.copy2(src, dst)
                                os.add_dll_directory(ct_dir)
                                break
        except Exception:
            pass

ensure_windows_runtime_dlls()

def ensure_pyav_compatibility():
    """
    PyAV >= 14.0 removed the `metadata_errors` keyword argument from av.open().
    faster-whisper 1.0+ passes metadata_errors='ignore' in decode_audio().
    This monkeypatch strips metadata_errors to guarantee 100% compatibility across all PyAV versions.
    """
    try:
        import av
        _orig_open = av.open
        def _safe_open(*args, **kwargs):
            kwargs.pop("metadata_errors", None)
            return _orig_open(*args, **kwargs)
        av.open = _safe_open
    except Exception:
        pass

ensure_pyav_compatibility()

# Base Paths
APP_ROOT = os.path.dirname(os.path.abspath(__file__))
OUTPUT_DIR = os.path.join(APP_ROOT, "output")
STEMS_DIR = os.path.join(OUTPUT_DIR, "stems")
# Downloaded source videos + split episodes (two-phase prepare/dub flow)
LIBRARY_DIR = os.path.join(OUTPUT_DIR, "library")
# Static Next.js build produced by `npm run build` (output: export)
UI_DIR = os.path.join(APP_ROOT, "out")

os.makedirs(OUTPUT_DIR, exist_ok=True)
os.makedirs(STEMS_DIR, exist_ok=True)
os.makedirs(LIBRARY_DIR, exist_ok=True)


def _ffmpeg_binary_name() -> str:
    return "ffmpeg.exe" if sys.platform == "win32" else "ffmpeg"


def _ffprobe_binary_name() -> str:
    return "ffprobe.exe" if sys.platform == "win32" else "ffprobe"


def resolve_ffmpeg_path() -> str:
    """
    Locates the ffmpeg executable on Windows, macOS, and Linux:
    1. Checks system PATH
    2. Checks imageio_ffmpeg bundled binary
    3. Checks local project bin directory
    4. Checks standard platform installation paths (Homebrew, apt, Chocolatey, WinGet)
    """
    binary_name = _ffmpeg_binary_name()

    # 1. Check system PATH
    for candidate in ("ffmpeg", "ffmpeg.exe"):
        ffmpeg_exe = shutil.which(candidate)
        if ffmpeg_exe and os.path.isfile(ffmpeg_exe):
            _ensure_in_path(os.path.dirname(ffmpeg_exe))
            return os.path.abspath(ffmpeg_exe)

    # 2. Check imageio_ffmpeg if installed
    try:
        import imageio_ffmpeg
        exe = imageio_ffmpeg.get_ffmpeg_exe()
        if exe and os.path.isfile(exe):
            bin_dir = os.path.dirname(exe)
            standard_ffmpeg = os.path.join(bin_dir, binary_name)
            if not os.path.isfile(standard_ffmpeg):
                try:
                    shutil.copy2(exe, standard_ffmpeg)
                    os.chmod(standard_ffmpeg, 0o755)
                except Exception:
                    pass
            _ensure_in_path(bin_dir)
            return standard_ffmpeg if os.path.isfile(standard_ffmpeg) else os.path.abspath(exe)
    except Exception:
        pass

    # 3. Check local ./bin/ffmpeg(.exe)
    local_bin = os.path.join(APP_ROOT, "bin", binary_name)
    if os.path.isfile(local_bin):
        _ensure_in_path(os.path.dirname(local_bin))
        return local_bin

    # 4. Check common platform install locations
    common_locations = [
        # Windows
        r"C:\ffmpeg\bin\ffmpeg.exe",
        r"C:\Program Files\ffmpeg\bin\ffmpeg.exe",
        r"C:\ProgramData\chocolatey\bin\ffmpeg.exe",
        os.path.expanduser(r"~\AppData\Local\Microsoft\WinGet\Links\ffmpeg.exe"),
        # macOS (Homebrew Apple Silicon / Intel, MacPorts)
        "/opt/homebrew/bin/ffmpeg",
        "/usr/local/bin/ffmpeg",
        "/opt/local/bin/ffmpeg",
        # Linux
        "/usr/bin/ffmpeg",
        "/usr/local/bin/ffmpeg",
        "/snap/bin/ffmpeg",
    ]
    for loc in common_locations:
        if os.path.isfile(loc):
            _ensure_in_path(os.path.dirname(loc))
            return loc

    return "ffmpeg"


def resolve_ffprobe_path(ffmpeg_exe: str = None) -> str:
    """Locates ffprobe on PATH, next to ffmpeg, or in common platform locations."""
    for candidate in ("ffprobe", "ffprobe.exe"):
        probe = shutil.which(candidate)
        if probe and os.path.isfile(probe):
            return os.path.abspath(probe)

    search_dirs = []
    if ffmpeg_exe:
        search_dirs.append(os.path.dirname(ffmpeg_exe))
    try:
        import imageio_ffmpeg
        search_dirs.append(os.path.dirname(imageio_ffmpeg.get_ffmpeg_exe()))
    except Exception:
        pass

    for directory in search_dirs:
        candidate = os.path.join(directory, _ffprobe_binary_name())
        if os.path.isfile(candidate):
            return candidate

    for loc in (
        "/opt/homebrew/bin/ffprobe",
        "/usr/local/bin/ffprobe",
        "/usr/bin/ffprobe",
        "/snap/bin/ffprobe",
        r"C:\ffmpeg\bin\ffprobe.exe",
    ):
        if os.path.isfile(loc):
            return loc

    return "ffprobe"


def _ensure_in_path(directory: str):
    """Ensures the directory containing ffmpeg/ffprobe is prepended to os.environ['PATH']."""
    if directory and os.path.isdir(directory):
        current_path = os.environ.get("PATH", "")
        if directory.lower() not in current_path.lower():
            os.environ["PATH"] = directory + os.pathsep + current_path


def format_timestamp(seconds: float) -> str:
    """Format seconds into HH:MM:SS.mmm or MM:SS.mmm"""
    m, s = divmod(seconds, 60)
    h, m = divmod(m, 60)
    if h > 0:
        return f"{int(h):02d}:{int(m):02d}:{s:06.3f}"
    return f"{int(m):02d}:{s:06.3f}"


def sanitize_filename(name: str) -> str:
    """Clean filename by removing illegal filesystem characters."""
    clean = re.sub(r'[\\/*?:"<>|]', "", name)
    clean = clean.replace(" ", "_")
    return clean[:60] if len(clean) > 60 else clean


_KHMER_RE = re.compile(r"[\u1780-\u17FF]")

# MyMemory expects RFC3066 codes (e.g. zh-CN), not bare ISO 639-1 codes.
_MYMEMORY_LANG_MAP = {
    "zh": "zh-CN", "zh-cn": "zh-CN", "zh-tw": "zh-TW",
    "en": "en-GB", "ja": "ja-JP", "ko": "ko-KR",
    "th": "th-TH", "vi": "vi-VN", "id": "id-ID",
    "fr": "fr-FR", "de": "de-DE", "es": "es-ES",
    "ru": "ru-RU", "ar": "ar-SA", "hi": "hi-IN",
    "pt": "pt-PT", "tr": "tr-TR", "km": "km-KH",
}


def contains_khmer(text: str) -> bool:
    """True if the text contains at least one Khmer script character."""
    return bool(text and _KHMER_RE.search(text))


def clean_translated_text(text: str) -> str:
    """Normalize provider output (decode entities, strip HTML/spacing artifacts)."""
    if not text:
        return ""
    import html as _html
    text = _html.unescape(text)
    text = text.replace("\u00a0", " ").replace("\u200b", "").replace("\ufeff", "")
    text = re.sub(r"&\s*#\s*\d+\s*;", "", text)   # e.g. "& # 160;"
    text = re.sub(r"&#?\w+;", "", text)
    text = re.sub(r"[ \t]+", " ", text)
    return text.strip()


DRAMA_EXACT_MAP = {
    # Urgent shouts & commands
    "住手": "ឈប់ភ្លាម!",
    "住手！": "ឈប់ភ្លាម!",
    "住嘴": "បិទមាត់ភ្លាម!",
    "住嘴！": "បិទមាត់ភ្លាម!",
    "闭嘴": "បិទមាត់ភ្លាម!",
    "闭嘴！": "បិទមាត់ភ្លាម!",
    "放肆": "ហ៊ានណាស់!",
    "放肆！": "ហ៊ានណាស់!",
    "大胆": "ថ្លើមពាសមេឃ!",
    "大胆！": "ថ្លើមពាសមេឃ!",
    "滚": "ចេញទៅ!",
    "滚！": "ចេញទៅ!",
    "给我滚": "ចេញពីមុខខ្ញុំភ្លាម!",
    "给我滚！": "ចេញពីមុខខ្ញុំភ្លាម!",
    "滚开": "ចេញទៅឱ្យឆ្ងាយ!",
    "滚开！": "ចេញទៅឱ្យឆ្ងាយ!",
    "快走": "ឆាប់រត់ទៅ!",
    "快走！": "ឆាប់រត់ទៅ!",
    "快逃": "ឆាប់គេចខ្លួនទៅ!",
    "快逃！": "ឆាប់គេចខ្លួនទៅ!",
    "快跑": "ឆាប់រត់ទៅ!",
    "快跑！": "ឆាប់រត់ទៅ!",
    "救命": "ជួយផង!",
    "救命啊": "ជួយខ្ញុំផង!",
    "救命！": "ជួយផង!",
    "救命啊！": "ជួយខ្ញុំផង!",
    "受死吧": "ទៅស្លាប់ទៅ!",
    "受死吧！": "ទៅស្លាប់ទៅ!",
    "纳命来": "ប្រគល់ជីវិតមក!",
    "纳命来！": "ប្រគល់ជីវិតមក!",
    "找死": "ចង់ងាប់មែនទេ!",
    "找死！": "ចង់ងាប់មែនទេ!",
    "你找死": "ឯងចង់ងាប់មែនទេ!",
    "你找死！": "ឯងចង់ងាប់មែនទេ!",
    "饶命": "លើកលែងជីវិតឱ្យខ្ញុំផង!",
    "饶命啊": "លើកលែងជីវិតឱ្យខ្ញុំផង!",
    "饶命！": "លើកលែងជីវិតឱ្យខ្ញុំផង!",
    "饶了我吧": "លើកលែងជីវិតឱ្យខ្ញុំផង!",
    "来人": "ឆ្មាំទាហានមកទីនេះ!",
    "来人啊": "នរណានៅខាងក្រៅ! ឆ្មាំទាហាន!",
    "遵命": "សូមទទួលបញ្ជា!",
    "遵命！": "សូមទទួលបញ្ជា!",
    "属下遵命": "កូនចៅសូមទទួលបញ្ជា!",
    "微臣遵命": "ទូលបង្គំសូមទទួលបញ្ជា!",
    "谨遵圣谕": "សូមទទួលព្រះរាជបញ្ជា!",
    "谢主隆恩": "អរព្រះគុណព្រះអង្គ!",
    "岂有此理": "គ្មានហេតុផលសោះ!",
    "不自量力": "មិនចេះស្គាល់កម្លាំងខ្លួនឯង!",
    "休得无礼": "កុំឈ្លើយឱ្យសោះ!",
    "休想": "កុំសង្ឃឹមឱ្យសោះ!",
    "后会有期": "ជួបគ្នានៅថ្ងៃក្រោយ!",
    "原来是你": "តាមពិតគឺជាឯងសោះ!",
    "原来是你！": "តាមពិតគឺជាឯងសោះ!",
    "没事吧": "មិនអីទេមែនទេ?",
    "你没事吧": "ឯងមិនអីទេមែនទេ?",
    "何方神圣": "តើជាកំពូលមនុស្សមកពីណា?",
    "一言为定": "និយាយមួយម៉ាត់គឺមួយម៉ាត់!",
    "一言为定！": "និយាយមួយម៉ាត់គឺមួយម៉ាត់!",
    "对不起": "សុំទោស",
    "谢谢": "អរគុណ",
    "多谢": "អរគុណច្រើន",
    "保重": "ថែរក្សាខ្លួនផង",
    "小心": "ប្រយ័ត្ន!",
    "小心！": "ប្រយ័ត្ន!",
    "等等": "ចាំបន្តិចសិន!",
    "慢着": "ឈប់សិន!",
}

GOOGLE_MISTRANSLATION_FIXES = [
    (re.compile(r"រមៀល\b"), "ចេញទៅ"),
    (re.compile(r"ឈប់ដៃ\b"), "ឈប់ភ្លាម"),
    (re.compile(r"អ្នកកំពុងស្វែងរកការស្លាប់\b"), "ឯងចង់ងាប់មែនទេ"),
    (re.compile(r"ស្វែងរកការស្លាប់\b"), "ចង់ងាប់"),
    (re.compile(r"ទទួលការស្លាប់\b"), "ទៅស្លាប់ទៅ"),
    (re.compile(r"ជីវិតទំនេរ\b"), "លើកលែងជីវិតឱ្យខ្ញុំផង"),
    (re.compile(r"មនុស្សមក\b"), "ឆ្មាំទាហានមកទីនេះ"),
    (re.compile(r"ដើរលឿន\b"), "ឆាប់ទៅ"),
    (re.compile(r"កាត់ស្មៅកម្ចាត់ឫស\b"), "កម្ចាត់ស្មៅត្រូវរំលើងឫស"),
    (re.compile(r"មិនប្រុងប្រយ័ត្ន\b"), "ហ៊ានណាស់"),
    (re.compile(r"ទាសករ(?=[សនបខ្ញុំ])"), "ខ្ញុំម្ចាស់"),
]


def enhance_khmer_drama_translation(original_cn: str, km_text: str) -> str:
    """Post-processes and elevates translation to authentic Khmer cinema dubbing quality."""
    if not km_text:
        return ""
    clean_cn = re.sub(r"[\s!?,.。！？，]+$", "", original_cn or "").strip()
    if clean_cn in DRAMA_EXACT_MAP:
        return DRAMA_EXACT_MAP[clean_cn]

    enhanced = km_text
    for pattern, replacement in GOOGLE_MISTRANSLATION_FIXES:
        enhanced = pattern.sub(replacement, enhanced)

    return clean_translated_text(enhanced)


def mymemory_language_code(lang: str) -> str:
    """Map an ISO 639-1 language code to a MyMemory-compatible code."""
    if not lang:
        return ""
    return _MYMEMORY_LANG_MAP.get(lang.lower(), lang)


_AUTO_PROXY_CACHE = {"ts": 0.0, "value": {}}


def get_configured_proxies(user_proxy: str = "") -> dict:
    """Returns proxy dictionary for requests, deep-translator, and edge-tts."""
    if user_proxy and user_proxy.strip():
        p = user_proxy.strip()
        if not (p.startswith("http://") or p.startswith("https://") or p.startswith("socks5://")):
            p = f"http://{p}"
        return {"http": p, "https": p}

    for k in ("HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy", "ALL_PROXY", "all_proxy"):
        val = os.environ.get(k)
        if val:
            return {"http": val, "https": val}

    now = time.time()
    if now - _AUTO_PROXY_CACHE["ts"] < 30.0:
        return dict(_AUTO_PROXY_CACHE["value"])

    # Auto-detect local proxy ports if running (e.g. Clash 7890, v2ray 10809)
    import socket
    detected = {}
    for port in (7890, 10809, 10808):
        try:
            with socket.create_connection(("127.0.0.1", port), timeout=0.08):
                p = f"http://127.0.0.1:{port}"
                detected = {"http": p, "https": p}
                break
        except (OSError, socket.timeout):
            pass
    _AUTO_PROXY_CACHE["ts"] = now
    _AUTO_PROXY_CACHE["value"] = detected
    return dict(detected)



_JS_RUNTIME_CACHE = {}


def detect_js_runtimes() -> dict:
    """Finds a JavaScript runtime for yt-dlp's YouTube challenge solver.

    yt-dlp only looks for deno by default, and the desktop app's PATH often
    misses user installs like ~/.local/node/bin or ~/.bun/bin.
    """
    if "value" in _JS_RUNTIME_CACHE:
        return _JS_RUNTIME_CACHE["value"]
    home = os.path.expanduser("~")
    extra_dirs = [
        os.path.join(home, ".deno", "bin"),
        os.path.join(home, ".bun", "bin"),
        os.path.join(home, ".local", "node", "bin"),
        os.path.join(home, ".local", "bin"),
        os.path.join(home, ".volta", "bin"),
        "/opt/homebrew/bin",
        "/usr/local/bin",
    ]
    search_path = os.pathsep.join([os.environ.get("PATH", "")] + extra_dirs)
    found = {}
    for name in ("deno", "node", "bun"):
        exe = shutil.which(name, path=search_path)
        if exe:
            found[name] = {"path": exe}
    _JS_RUNTIME_CACHE["value"] = found
    return found


# Browser cookies read once and kept in memory, so macOS asks for the Keychain
# ("Chrome Safe Storage") at most once per app run instead of on every
# download and preview. Never written to disk.
_BROWSER_COOKIES = {"spec": None, "jar": None, "ts": 0.0}
_BROWSER_COOKIES_LOCK = threading.Lock()
_BROWSER_COOKIES_TTL = 6 * 3600


def _browser_cookie_spec() -> tuple:
    browser = os.environ.get("YTDLP_COOKIES_FROM_BROWSER", "").strip()
    if not browser:
        return None
    name, _, profile = browser.partition(":")
    return (name.strip().lower(), profile.strip() or None)


def resolve_cookies_file(cookies_file: str = "") -> str:
    """Returns an existing Netscape cookies.txt path from the request or .env.

    An explicit file chosen in the UI wins over YTDLP_COOKIES_FILE, so users can
    avoid the macOS Keychain prompt and the "cookies rotated" browser problem.
    """
    for raw in (cookies_file, os.environ.get("YTDLP_COOKIES_FILE", "")):
        path = (raw or "").strip()
        if not path:
            continue
        expanded = os.path.expanduser(path)
        if os.path.isfile(expanded):
            return expanded
    return ""


def _describe_jar(jar, source: str) -> str:
    yt = [c for c in jar if c.domain.endswith("youtube.com")]
    signed_in = any(c.name in ("SAPISID", "__Secure-3PAPISID", "LOGIN_INFO") for c in yt)
    return (f"Cookies from {source}: {len(jar)} total, {len(yt)} for YouTube, "
            f"{'signed in' if signed_in else 'NOT signed in to YouTube'}.")


def attach_browser_cookies(ydl, cookies_file: str = "") -> str:
    """Gives a YoutubeDL instance a copy of the cached browser cookies.

    Reads the browser (one Keychain prompt) only on first use or after the TTL.
    Does nothing when a cookies.txt file is configured or no browser is set.
    Returns a one-line summary for the activity log.
    """
    if ydl.params.get("cookiefile") or resolve_cookies_file(cookies_file):
        try:
            return _describe_jar(ydl.cookiejar, "cookies file")
        except Exception as e:
            return f"Cookies file could not be read: {e}"
    spec = _browser_cookie_spec()
    if not spec:
        return "No cookies configured (YouTube may ask for a bot check)."
    from yt_dlp.cookies import extract_cookies_from_browser, YoutubeDLCookieJar

    with _BROWSER_COOKIES_LOCK:
        cache = _BROWSER_COOKIES
        fresh = cache["jar"] is not None and cache["spec"] == spec \
            and time.time() - cache["ts"] < _BROWSER_COOKIES_TTL
        if not fresh:
            jar = extract_cookies_from_browser(spec[0], spec[1])
            # Only cache a jar that actually holds cookies, so a denied Keychain
            # prompt is retried next time instead of being remembered.
            if len(jar) > 0:
                cache.update(spec=spec, jar=jar, ts=time.time())
            else:
                ydl.cookiejar = jar
                return (f"Read 0 cookies from {spec[0]}: the Keychain was denied "
                        f"or the cookies could not be decrypted.")
        copy = YoutubeDLCookieJar()
        for cookie in cache["jar"]:
            copy.set_cookie(cookie)
    ydl.cookiejar = copy
    return _describe_jar(copy, spec[0] + (f" ({spec[1]})" if spec[1] else ""))


def apply_ytdlp_auth(ydl_opts: dict, cookies_file: str = "") -> dict:
    """Adds auth to yt-dlp options.

    YouTube often answers "Sign in to confirm you're not a bot" for anonymous
    requests; passing cookies from a signed-in browser or a cookies.txt avoids
    that. Priority: explicit cookies_file > YTDLP_COOKIES_FILE > browser cookies.
      YTDLP_COOKIES_FROM_BROWSER=chrome   (or firefox, edge, brave, safari, chrome:Profile 1)
      YTDLP_COOKIES_FILE=/path/to/cookies.txt   (Netscape format)
    """
    cookie_path = resolve_cookies_file(cookies_file)
    if cookie_path:
        ydl_opts["cookiefile"] = cookie_path
    # Browser cookies are attached per instance by attach_browser_cookies().
    runtimes = detect_js_runtimes()
    if runtimes:
        ydl_opts["js_runtimes"] = runtimes
    return ydl_opts


def friendly_download_error(err: Exception) -> str:
    """Turns common yt-dlp failures into an actionable message."""
    msg = str(err)
    low = msg.lower()
    if "confirm you" in low and "bot" in low:
        if os.environ.get("YTDLP_COOKIES_FROM_BROWSER") or os.environ.get("YTDLP_COOKIES_FILE"):
            return ("YouTube bot check: your browser cookies were rejected for this video "
                    "(YouTube rotates them while Chrome is open). Quit Chrome completely and retry, "
                    "sign in to YouTube in Chrome again, or export a fresh cookies.txt and set "
                    "YTDLP_COOKIES_FILE in .env. A proxy/VPN in Settings may also help.")
        return ("YouTube bot check: set YTDLP_COOKIES_FROM_BROWSER=chrome (Chrome signed in to "
                "YouTube) in .env, or export a cookies.txt and set YTDLP_COOKIES_FILE, then restart "
                "the app. A proxy/VPN in Settings may also help.")
    if "sign in to confirm your age" in low or "age-restricted" in low:
        return "This video is age-restricted. Set YTDLP_COOKIES_FROM_BROWSER in .env (signed-in browser) to download it."
    if "private video" in low or "members-only" in low or "join this channel" in low:
        return "This video is private or members-only and can't be downloaded."
    if "not available in your country" in low or ("geo" in low and "restrict" in low):
        return "This video is blocked in your region. Set a proxy/VPN in Settings and try again."
    if "drm" in low:
        return "This video is DRM-protected and can't be downloaded."
    if "unsupported url" in low:
        return "This website isn't supported for download. Try a direct video link or a local file."
    return msg


def get_media_duration(file_path: str, ffmpeg_exe: str) -> float:
    """Determines media duration using ffprobe or ffmpeg metadata parse."""
    ffprobe_exe = resolve_ffprobe_path(ffmpeg_exe)

    if ffprobe_exe and (os.path.isfile(ffprobe_exe) or shutil.which(ffprobe_exe)):
        try:
            cmd = [
                ffprobe_exe, "-v", "error",
                "-show_entries", "format=duration",
                "-of", "default=noprint_wrappers=1:nokey=1",
                file_path
            ]
            res = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, check=True)
            return float(res.stdout.strip())
        except Exception:
            pass

    # Fallback: parse ffmpeg stderr
    try:
        cmd = [ffmpeg_exe, "-i", file_path]
        res = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        match = re.search(r"Duration:\s*(\d+):(\d+):(\d+\.\d+)", res.stderr)
        if match:
            h, m, s = match.groups()
            return int(h) * 3600 + int(m) * 60 + float(s)
    except Exception:
        pass

    return 60.0  # Safe default


# Gemini text models for translation/recap, tried in order. Flash-Lite first: its
# free tier allows far more requests per day than Flash. "-latest" aliases follow
# Google's newest model, so the list keeps working when versions are retired.
GEMINI_TEXT_MODELS = ("gemini-3.5-flash-lite", "gemini-flash-lite-latest", "gemini-3.8-flash", "gemini-flash-latest")

# Natural AI voice (Google Gemini). Each model has its own daily request limit,
# so the second one takes over when the first runs out.
GEMINI_TTS_MODELS = ("gemini-3.8-flash-tts", "gemini-3.8-flash-lite-tts")
GEMINI_VOICES = {"km-KH-PisethNeural": "Algieba", "km-KH-SreymomNeural": "Sulafat"}
GEMINI_REQUEST_GAP_SEC = 6.5  # about 10 requests per minute are allowed


class NaturalVoiceUnavailable(Exception):
    """The natural voice cannot be used for the rest of this job (bad key or daily limit)."""


def group_lines_for_speech(segments: list, max_gap: float = 0.6, max_length: float = 14.0) -> list:
    """Joins Khmer lines spoken back to back, so they are voiced in one request."""
    groups = []
    for seg in segments:
        prev = groups[-1] if groups else None
        if (
            prev
            and contains_khmer(seg.get("km_text", ""))
            and contains_khmer(prev[-1].get("km_text", ""))
            and seg["start"] - prev[-1]["end"] <= max_gap
            and seg["end"] - prev[0]["start"] <= max_length
        ):
            prev.append(seg)
        else:
            groups.append([seg])
    return groups


class DubbingAPI:
    """
    Dubbing pipeline orchestrator, driven over HTTP by server.py.
    """

    def __init__(self):
        self._global_aborted = False
        self._tls = threading.local()
        self._current_cancel_event = None
        self._pipeline_thread = None
        self._prepare_thread = None
        self._active_proc = None
        self._active_job_id = 0
        self._job_state = {
            "is_running": False,
            "stage": 0,
            "stage_name": "Idle",
            "progress": 0,
            "message": "Ready. Add a video to start.",
            "url": "",
            "source_path": "",
            "segments": [],
        }
        self._ffmpeg_path = resolve_ffmpeg_path()
        # callback(event_name, data) set by server.py to stream events to the UI
        self._event_sink = None
        self._voice_note = ""  # shown when part of a job could not use the natural voice
        self._search_session = None
        self._search_cache = {}
        self._search_lock = threading.Lock()
        # Pre-warm search TLS connection and default query in the background
        threading.Thread(target=self._prewarm_search, daemon=True).start()

    @property
    def _is_aborted(self) -> bool:
        ev = getattr(self._tls, "cancel_event", None)
        if ev is not None:
            return ev.is_set()
        return self._global_aborted

    @_is_aborted.setter
    def _is_aborted(self, value: bool):
        self._global_aborted = bool(value)
        if value and self._current_cancel_event is not None:
            self._current_cancel_event.set()

    def _prewarm_search(self):
        try:
            self.search_movies("chinese drama short", limit=12)
        except Exception:
            pass

    def _get_search_session(self):
        if self._search_session is not None:
            return self._search_session
        import requests
        from requests.adapters import HTTPAdapter
        from urllib3.util.retry import Retry

        session = requests.Session()
        retry = Retry(total=2, backoff_factor=0.15, allowed_methods=["POST", "GET"])
        adapter = HTTPAdapter(pool_connections=4, pool_maxsize=8, max_retries=retry)
        session.mount("https://", adapter)
        session.mount("http://", adapter)
        session.headers.update({
            "User-Agent": (
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
                "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
            ),
            "Accept-Language": "en-US,en;q=0.9",
        })
        self._search_session = session
        return session

    def _set_event_sink(self, sink):
        self._event_sink = sink

    def _broadcast(self, event_name: str, data: dict):
        """Dispatches structured events to the event sink (server.py -> SSE)."""
        if self._event_sink:
            try:
                self._event_sink(event_name, data)
            except Exception as e:
                print(f"[Event Sink Error] {e}", file=sys.stderr)

    def _emit_progress(self, stage: int, stage_name: str, progress: float, message: str = "",
                      log_level: str = "INFO", log_text: str = "", khmer_text: str = None,
                      segment: dict = None, segment_status: str = ""):
        """
        Helper to send engine update events. Pass `segment` to also update that
        line in the UI subtitle grid, with `segment_status` one of:
        transcribed, translated, untranslated, voiced, voice_failed.
        """
        thread_seq = getattr(self._tls, "job_seq", 0)
        if thread_seq and thread_seq != self._active_job_id:
            return
        # When dubbing multiple episodes, each episode reports 0-100% for its own
        # run. Scale that into one overall 0-100% bar across all episodes.
        episode_index = getattr(self._tls, "episode_index", None)
        episode_count = getattr(self._tls, "episode_count", 0) or 0
        if episode_index is not None and episode_count > 1:
            progress = ((episode_index + (progress / 100.0)) / episode_count) * 100.0
        rounded = round(progress, 1)
        self._job_state.update({
            "stage": stage,
            "stage_name": stage_name,
            "progress": rounded,
            "message": message,
        })
        payload = {
            "stage": stage,
            "stage_name": stage_name,
            "progress": rounded,
            "message": message,
            "log": {
                "level": log_level,
                "text": log_text or message,
                "khmer": khmer_text
            }
        }
        if segment is not None:
            row = {
                "id": segment["id"],
                "start": float(segment["start"]),
                "end": float(segment["end"]),
                "text": segment["text"],
                "km_text": segment.get("km_text", ""),
                "status": segment_status,
            }
            rows = self._job_state["segments"]
            if row["id"] < len(rows):
                rows[row["id"]] = row
            else:
                rows.append(row)
            payload["segment"] = row
        self._broadcast("onEngineUpdate", payload)

    def _run_abortable_subprocess(self, cmd: list) -> tuple:
        """Runs a subprocess and terminates it immediately if pipeline is cancelled."""
        proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        self._active_proc = proc
        try:
            # communicate() keeps draining stdout/stderr while waiting; polling
            # without reading lets ffmpeg's log fill the pipe and freeze forever.
            while True:
                try:
                    stdout, stderr = proc.communicate(timeout=0.3)
                    return proc.returncode, stdout, stderr
                except subprocess.TimeoutExpired:
                    pass
                if self._is_aborted:
                    try:
                        proc.terminate()
                        proc.wait(timeout=2)
                    except Exception:
                        try:
                            proc.kill()
                        except Exception:
                            pass
                    raise InterruptedError("Cancelled by user")
        finally:
            if self._active_proc is proc:
                self._active_proc = None

    # -------------------------------------------------------------
    # JavaScript Callable Methods
    # -------------------------------------------------------------

    def get_status(self) -> dict:
        """Returns current backend pipeline status for UI state sync."""
        alive = bool(self._pipeline_thread and self._pipeline_thread.is_alive() and not self._is_aborted)
        alive = alive or bool(self._prepare_thread and self._prepare_thread.is_alive())
        state = dict(self._job_state)
        state["is_running"] = alive
        state["segments"] = list(state["segments"])
        return state

    def start_pipeline(self, options: dict) -> dict:
        """
        Receives parameters from UI and triggers pipeline in a background thread.
        """
        if self._pipeline_thread and self._pipeline_thread.is_alive() and not self._is_aborted:
            return {"error": "A dubbing job is already in progress.", "already_running": True}
        if self._prepare_thread and self._prepare_thread.is_alive():
            return {"error": "A download is still in progress. Please wait.", "already_running": True}

        self._is_aborted = False
        self._active_job_id += 1
        job_seq = self._active_job_id
        cancel_event = threading.Event()
        self._current_cancel_event = cancel_event
        self._job_state.update({
            "is_running": True,
            "stage": 1,
            "stage_name": "Starting",
            "progress": 0,
            "message": "Starting...",
            "url": (options.get("url") or "").strip(),
            "source_path": "",
            "segments": [],
        })
        self._pipeline_thread = threading.Thread(
            target=self._run_pipeline_worker,
            args=(options, job_seq, cancel_event),
            daemon=True
        )
        self._pipeline_thread.start()
        return {"status": "started"}

    def cancel_pipeline(self) -> dict:
        """Cancels any currently running dubbing pipeline."""
        self._is_aborted = True
        self._job_state.update({
            "is_running": False,
            "stage_name": "Cancelled",
            "progress": 0,
            "message": "Operation cancelled by user.",
        })
        proc = self._active_proc
        if proc and proc.poll() is None:
            try:
                proc.terminate()
            except Exception:
                pass
        self._emit_progress(
            stage=1,
            stage_name="Cancelled",
            progress=0,
            message="Operation cancelled by user.",
            log_level="WARN",
            log_text="Cancellation signal sent to pipeline engine."
        )
        self._broadcast("onJobCancelled", {"message": "Operation cancelled by user."})
        return {"status": "cancelled"}

    def _extract_youtubei_page(self, data: dict) -> tuple:
        """Extracts video items and next continuation token from youtubei search JSON."""
        videos = []
        seen_ids = set()
        next_cont = ""

        def _runs_text(obj):
            if not isinstance(obj, dict):
                return ""
            if "simpleText" in obj:
                return obj["simpleText"]
            runs = obj.get("runs")
            if isinstance(runs, list):
                return "".join(r.get("text", "") for r in runs if isinstance(r, dict))
            return ""

        def _walk(node):
            nonlocal next_cont
            if isinstance(node, dict):
                if "videoRenderer" in node:
                    v = node["videoRenderer"]
                    vid_id = v.get("videoId") or ""
                    if vid_id and vid_id not in seen_ids:
                        seen_ids.add(vid_id)
                        title = _runs_text(v.get("title")) or "Untitled Video"
                        dur = _runs_text(v.get("lengthText")) or "Video"
                        uploader = _runs_text(v.get("ownerText")) or _runs_text(v.get("shortBylineText")) or "Online"
                        thumbs = v.get("thumbnail", {}).get("thumbnails") or []
                        thumb = thumbs[-1].get("url") if thumbs else f"https://i.ytimg.com/vi/{vid_id}/hqdefault.jpg"
                        videos.append({
                            "id": vid_id,
                            "title": title,
                            "url": f"https://www.youtube.com/watch?v={vid_id}",
                            "thumbnail": thumb,
                            "duration": dur,
                            "uploader": uploader,
                        })
                    return
                if not next_cont and "continuationItemRenderer" in node:
                    token = (
                        node["continuationItemRenderer"]
                        .get("continuationEndpoint", {})
                        .get("continuationCommand", {})
                        .get("token")
                    )
                    if token:
                        next_cont = token
                    return
                for val in node.values():
                    _walk(val)
            elif isinstance(node, list):
                for item in node:
                    _walk(item)

        _walk(data)
        return videos, next_cont

    def _search_youtube_fast(self, query: str, limit: int, proxies: dict, continuation: str = "") -> dict:
        """Fast YouTube search using keep-alive innertube JSON endpoint."""
        session = self._get_search_session()
        payload = {
            "context": {
                "client": {
                    "clientName": "WEB",
                    "clientVersion": "2.20241101.00.00",
                    "hl": "en",
                    "gl": "US",
                }
            }
        }
        if continuation:
            payload["continuation"] = continuation
        else:
            payload["query"] = query
            payload["params"] = "EgIQAQ%3D%3D"  # Videos only

        resp = session.post(
            "https://www.youtube.com/youtubei/v1/search",
            json=payload,
            proxies=proxies or None,
            timeout=8,
        )
        resp.raise_for_status()
        data = resp.json()
        videos, next_cont = self._extract_youtubei_page(data)
        if not videos and not continuation:
            return None
        return {
            "results": videos[:limit] if limit and not continuation else videos,
            "count": len(videos),
            "continuation": next_cont,
            "has_more": bool(next_cont),
        }

    def search_movies(self, query: str, limit: int = 8, proxy: str = None, offset: int = 0, continuation: str = "", cookies_file: str = "") -> dict:
        """Searches online dramas and movies quickly with keep-alive HTTP + TTL cache + yt-dlp fallback."""
        query = (query or "").strip()
        continuation = (continuation or "").strip()
        if not query and not continuation:
            return {"results": [], "count": 0}

        proxies = get_configured_proxies(proxy or "")
        configured_proxy = proxies.get("https") or proxies.get("http") or ""
        search_limit = min(max(int(limit), 1), 24)
        search_offset = min(max(int(offset or 0), 0), 480)
        cache_key = (query.lower(), search_limit, search_offset if not continuation else 0, continuation, configured_proxy)

        now = time.time()
        with self._search_lock:
            cached = self._search_cache.get(cache_key)
            if cached and (now - cached[0]) < 300.0:
                return dict(cached[1])

        # Fast path: YouTube innertube JSON (page 1 or continuation-based pagination)
        if continuation or search_offset == 0:
            try:
                fast_res = self._search_youtube_fast(query, search_limit, proxies, continuation=continuation)
                if fast_res and fast_res.get("results"):
                    fast_res["offset"] = search_offset
                    with self._search_lock:
                        if len(self._search_cache) >= 64:
                            oldest_key = min(self._search_cache, key=lambda k: self._search_cache[k][0])
                            self._search_cache.pop(oldest_key, None)
                        self._search_cache[cache_key] = (time.time(), dict(fast_res))
                    return fast_res
            except Exception:
                pass

        # Fallback path: yt-dlp flat extraction
        try:
            import yt_dlp
            ydl_opts = {
                "extract_flat": True,
                "skip_download": True,
                "quiet": True,
                "no_warnings": True,
                "noplaylist": True,
                "socket_timeout": 12
            }
            if configured_proxy:
                ydl_opts["proxy"] = configured_proxy
            apply_ytdlp_auth(ydl_opts, cookies_file)

            search_target = f"ytsearch{search_offset + search_limit}:{query}"
            ydl_opts["playlist_items"] = f"{search_offset + 1}-{search_offset + search_limit}"

            with yt_dlp.YoutubeDL(ydl_opts) as ydl:
                attach_browser_cookies(ydl, cookies_file)
                info = ydl.extract_info(search_target, download=False)
                entries = info.get("entries", []) if info else []

                results = []
                for e in entries:
                    if not e:
                        continue
                    vid_id = e.get("id") or ""
                    raw_dur = e.get("duration")
                    if raw_dur:
                        try:
                            m, s = divmod(int(raw_dur), 60)
                            h, m = divmod(m, 60)
                            dur_str = f"{h}:{m:02d}:{s:02d}" if h > 0 else f"{m}:{s:02d}"
                        except Exception:
                            dur_str = str(raw_dur)
                    else:
                        dur_str = "Video"

                    thumb = e.get("thumbnail")
                    if not thumb and e.get("thumbnails"):
                        thumb = e["thumbnails"][-1].get("url")
                    if not thumb and vid_id:
                        thumb = f"https://i.ytimg.com/vi/{vid_id}/hqdefault.jpg"

                    video_url = e.get("url") or (f"https://www.youtube.com/watch?v={vid_id}" if vid_id else "")
                    if not video_url.startswith("http"):
                        video_url = f"https://www.youtube.com/watch?v={video_url}"

                    results.append({
                        "id": vid_id,
                        "title": e.get("title") or "Untitled Video",
                        "url": video_url,
                        "thumbnail": thumb or "",
                        "duration": dur_str,
                        "uploader": e.get("uploader") or e.get("channel") or "Online"
                    })

                res_payload = {
                    "results": results,
                    "count": len(results),
                    "offset": search_offset,
                    "has_more": len(entries) >= search_limit and search_offset + search_limit < 500,
                }
                with self._search_lock:
                    if len(self._search_cache) >= 64:
                        oldest_key = min(self._search_cache, key=lambda k: self._search_cache[k][0])
                        self._search_cache.pop(oldest_key, None)
                    self._search_cache[cache_key] = (time.time(), dict(res_payload))
                return res_payload
        except Exception as e:
            return {"error": str(e), "results": []}

    def resolve_preview(self, url: str, proxy: str = "", cookies_file: str = "") -> dict:
        """Resolves a direct playable media stream URL and metadata for an online video."""
        target = (url or "").strip()
        if not target:
            return {"error": "No URL provided"}
        if os.path.isfile(target):
            return {
                "stream_url": "",
                "local_path": os.path.abspath(target),
                "title": Path(target).stem,
            }
        try:
            import yt_dlp
            configured_proxy = (proxy or "").strip() or os.environ.get("HTTP_PROXY") or os.environ.get("HTTPS_PROXY")
            if not configured_proxy:
                configured_proxy = get_configured_proxies().get("https", "")

            ydl_opts = {
                "format": "best[ext=mp4][vcodec^=avc1][acodec!=none]/best[ext=mp4][acodec!=none]/best[acodec!=none]/best",
                "skip_download": True,
                "quiet": True,
                "no_warnings": True,
                "noplaylist": True,
                "socket_timeout": 15,
            }
            if configured_proxy:
                ydl_opts["proxy"] = configured_proxy
            apply_ytdlp_auth(ydl_opts, cookies_file)

            with yt_dlp.YoutubeDL(ydl_opts) as ydl:
                attach_browser_cookies(ydl, cookies_file)
                info = ydl.extract_info(target, download=False)
                if not info:
                    return {"error": "Could not resolve video stream"}
                if "entries" in info and info["entries"]:
                    info = info["entries"][0]
                stream_url = info.get("url") or ""
                if not stream_url:
                    # Pick first progressive format with both audio and video
                    for fmt in reversed(info.get("formats") or []):
                        if fmt.get("url") and fmt.get("vcodec") != "none" and fmt.get("acodec") != "none":
                            stream_url = fmt["url"]
                            break
                raw_dur = info.get("duration")
                dur_str = ""
                if raw_dur:
                    try:
                        m, s = divmod(int(raw_dur), 60)
                        h, m = divmod(m, 60)
                        dur_str = f"{h}:{m:02d}:{s:02d}" if h > 0 else f"{m}:{s:02d}"
                    except Exception:
                        dur_str = str(raw_dur)
                return {
                    "stream_url": stream_url,
                    "title": info.get("title") or "Video Preview",
                    "duration": dur_str,
                    "thumbnail": info.get("thumbnail") or "",
                }
        except Exception as e:
            return {"error": friendly_download_error(e)}

    def list_library(self) -> dict:
        """Returns list of exported videos in the output directory."""
        items = []
        if os.path.isdir(OUTPUT_DIR):
            for fname in sorted(os.listdir(OUTPUT_DIR), reverse=True):
                fpath = os.path.join(OUTPUT_DIR, fname)
                if os.path.isfile(fpath) and fname.lower().endswith((".mp4", ".mkv", ".mov", ".webm", ".avi")):
                    try:
                        stat = os.stat(fpath)
                        size_mb = stat.st_size / (1024 * 1024)
                        mtime_str = time.strftime("%Y-%m-%d %H:%M", time.localtime(stat.st_mtime))
                        items.append({
                            "filename": fname,
                            "path": fpath,
                            "size_mb": round(size_mb, 2),
                            "created_at": mtime_str
                        })
                    except Exception:
                        pass
        return {"items": items, "count": len(items), "output_dir": OUTPUT_DIR}

    # -------------------------------------------------------------
    # Two-phase flow: prepare (download) -> split episodes -> dub
    # -------------------------------------------------------------

    def _write_manifest(self, item_dir: str, manifest: dict):
        try:
            os.makedirs(item_dir, exist_ok=True)
            with open(os.path.join(item_dir, "manifest.json"), "w", encoding="utf-8") as f:
                json.dump(manifest, f, ensure_ascii=False, indent=2)
        except Exception as e:
            print(f"[Library] manifest write failed: {e}", file=sys.stderr)

    def prepare_source(self, options: dict) -> dict:
        """Starts downloading the selected video into the episode library."""
        url = (options.get("url") or "").strip()
        if not url:
            return {"error": "Please choose a video first."}
        if self._prepare_thread and self._prepare_thread.is_alive():
            return {"error": "A download is already in progress.", "already_running": True}
        if self._pipeline_thread and self._pipeline_thread.is_alive() and not self._is_aborted:
            return {"error": "A dubbing job is already in progress.", "already_running": True}

        self._is_aborted = False
        self._active_job_id += 1
        job_seq = self._active_job_id
        cancel_event = threading.Event()
        self._current_cancel_event = cancel_event
        self._job_state.update({
            "is_running": True,
            "stage": 1,
            "stage_name": "Media Ingestion",
            "progress": 0,
            "message": "Downloading video...",
            "url": url,
            "source_path": "",
            "segments": [],
        })
        self._prepare_thread = threading.Thread(
            target=self._prepare_worker,
            args=(options, job_seq, cancel_event),
            daemon=True,
        )
        self._prepare_thread.start()
        return {"status": "started"}

    def _prepare_worker(self, options: dict, job_seq: int, cancel_event: threading.Event):
        self._tls.job_seq = job_seq
        self._tls.cancel_event = cancel_event
        url = (options.get("url") or "").strip()
        try:
            stamp = time.strftime("%Y%m%d_%H%M%S")
            item_dir = os.path.join(LIBRARY_DIR, f"item_{stamp}")
            os.makedirs(item_dir, exist_ok=True)

            self._emit_progress(
                stage=1,
                stage_name="Media Ingestion",
                progress=2.0,
                message="Downloading video...",
                log_level="INFO",
                log_text=f"Preparing source: {url}",
            )
            source_path, title, duration = self._stage_1_ingest(
                url, item_dir, (options.get("proxy") or "").strip(),
                (options.get("cookies_file") or "").strip(),
            )

            # Give the item folder a readable name derived from the title.
            safe_title = sanitize_filename(title)[:40] or "video"
            final_dir = os.path.join(LIBRARY_DIR, f"{stamp}_{safe_title}")
            try:
                if os.path.abspath(final_dir) != os.path.abspath(item_dir):
                    os.rename(item_dir, final_dir)
                    if os.path.abspath(source_path).startswith(os.path.abspath(item_dir)):
                        source_path = os.path.abspath(source_path).replace(
                            os.path.abspath(item_dir), os.path.abspath(final_dir)
                        )
                    item_dir = final_dir
            except Exception:
                pass

            manifest = {
                "id": os.path.basename(item_dir),
                "title": title,
                "source_path": os.path.abspath(source_path),
                "duration": duration,
                "created_at": time.strftime("%Y-%m-%d %H:%M"),
                "episodes": [],
            }
            self._write_manifest(item_dir, manifest)

            self._job_state.update({
                "source_path": os.path.abspath(source_path),
                "is_running": False,
                "progress": 100,
                "message": "Video downloaded.",
            })
            self._emit_progress(
                stage=1,
                stage_name="Media Ingestion",
                progress=100.0,
                message="Video downloaded.",
                log_level="SUCCESS",
                log_text=f"Source ready: {source_path}",
            )
            self._broadcast("onSourcePrepared", {
                "item_dir": item_dir,
                "id": os.path.basename(item_dir),
                "source_path": os.path.abspath(source_path),
                "title": title,
                "duration": duration,
            })
        except InterruptedError:
            self._broadcast("onJobCancelled", {"message": "Download cancelled by user."})
        except Exception as e:
            traceback.print_exc()
            self._broadcast("onPrepareError", {"error": str(e)})
        finally:
            self._job_state["is_running"] = False

    def split_source_into_episodes(self, source_path: str, title: str = "", item_dir: str = "",
                                   min_minutes: float = 5, max_minutes: float = 12) -> dict:
        """Splits a prepared source into balanced episodes and saves a manifest."""
        source_path = (source_path or "").strip()
        if not source_path or not os.path.isfile(source_path):
            return {"error": "Source video not found. Please download it again."}
        self._is_aborted = False

        duration = get_media_duration(source_path, self._ffmpeg_path)
        if not duration:
            return {"error": "Could not read the video duration."}

        min_s = max(1.0, float(min_minutes)) * 60.0
        max_s = max(min_s + 1.0, float(max_minutes)) * 60.0
        cuts = self._plan_episode_cuts(duration, min_s, max_s)
        if len(cuts) < 2:
            return {"error": "This video is too short to split into multiple 5-12 min episodes."}

        if not item_dir or not os.path.isdir(item_dir):
            parent = os.path.dirname(os.path.abspath(source_path))
            if os.path.isfile(os.path.join(parent, "manifest.json")):
                item_dir = parent
            else:
                stamp = time.strftime("%Y%m%d_%H%M%S")
                name = sanitize_filename(title or Path(source_path).stem)[:40] or "video"
                item_dir = os.path.join(LIBRARY_DIR, f"{stamp}_{name}")
                os.makedirs(item_dir, exist_ok=True)

        manifest = {}
        try:
            manifest_path = os.path.join(item_dir, "manifest.json")
            if os.path.isfile(manifest_path):
                with open(manifest_path, "r", encoding="utf-8") as f:
                    manifest = json.load(f)
        except Exception:
            manifest = {}

        title = title or manifest.get("title") or Path(source_path).stem
        episodes_dir = os.path.join(item_dir, "episodes")
        os.makedirs(episodes_dir, exist_ok=True)

        self._emit_progress(
            stage=1,
            stage_name="Media Ingestion",
            progress=5.0,
            message=f"Splitting into {len(cuts)} episodes...",
            log_level="INFO",
            log_text=f"Splitting '{title}' into {len(cuts)} episodes.",
        )
        episode_paths = self._split_video_into_episodes(source_path, episodes_dir, cuts)

        episodes = []
        for idx, ep_path in enumerate(episode_paths, start=1):
            ep_dur = get_media_duration(ep_path, self._ffmpeg_path) or (cuts[idx - 1][1] - cuts[idx - 1][0])
            size_mb = os.path.getsize(ep_path) / (1024 * 1024)
            mins, secs = divmod(int(ep_dur), 60)
            episodes.append({
                "index": idx,
                "title": f"Episode {idx:02d}",
                "path": os.path.abspath(ep_path),
                "duration": ep_dur,
                "duration_str": f"{mins:02d}:{secs:02d}",
                "size_mb": round(size_mb, 2),
            })

        manifest.update({
            "id": manifest.get("id") or os.path.basename(item_dir),
            "title": title,
            "source_path": os.path.abspath(source_path),
            "duration": duration,
            "episodes": episodes,
            "updated_at": time.strftime("%Y-%m-%d %H:%M"),
        })
        self._write_manifest(item_dir, manifest)

        self._emit_progress(
            stage=1,
            stage_name="Media Ingestion",
            progress=100.0,
            message=f"{len(episodes)} episodes ready.",
            log_level="SUCCESS",
            log_text=f"Split complete: {len(episodes)} episodes in {episodes_dir}",
        )
        return {
            "item_dir": item_dir,
            "id": manifest["id"],
            "title": title,
            "source_path": os.path.abspath(source_path),
            "duration": duration,
            "episodes": episodes,
        }

    def list_episode_library(self) -> dict:
        """Returns all split movies and their episodes."""
        movies = []
        if os.path.isdir(LIBRARY_DIR):
            for entry in sorted(os.listdir(LIBRARY_DIR), reverse=True):
                item_dir = os.path.join(LIBRARY_DIR, entry)
                manifest_path = os.path.join(item_dir, "manifest.json")
                if not os.path.isfile(manifest_path):
                    continue
                try:
                    with open(manifest_path, "r", encoding="utf-8") as f:
                        data = json.load(f)
                except Exception:
                    continue
                if not data.get("episodes"):
                    continue
                data["item_dir"] = item_dir
                movies.append(data)
        return {"movies": movies, "count": len(movies)}

    def close_app(self) -> dict:
        """Force quits the backend process immediately."""
        def _force_exit():
            time.sleep(0.15)
            os._exit(0)
        threading.Thread(target=_force_exit, daemon=True).start()
        return {"status": "quitting"}

    def open_output_folder(self, path: str = None) -> dict:
        """Opens the output folder in Windows Explorer."""
        target_dir = path if (path and os.path.exists(path)) else OUTPUT_DIR
        try:
            if sys.platform == "win32":
                os.startfile(target_dir)
            elif sys.platform == "darwin":
                subprocess.Popen(["open", target_dir])
            else:
                subprocess.Popen(["xdg-open", target_dir])
            return {"success": True}
        except Exception as e:
            return {"error": str(e)}

    def open_video(self, file_path: str) -> dict:
        """Opens the exported video file in the platform default media player."""
        if not file_path or not os.path.isfile(file_path):
            return {"error": "File does not exist"}
        try:
            if sys.platform == "win32":
                os.startfile(file_path)
            elif sys.platform == "darwin":
                subprocess.Popen(["open", file_path])
            else:
                subprocess.Popen(["xdg-open", file_path])
            return {"success": True}
        except Exception as e:
            return {"error": str(e)}

    def reveal_in_folder(self, file_path: str) -> dict:
        """Reveals the exported file in the platform file manager."""
        if not file_path or not os.path.isfile(file_path):
            return self.open_output_folder()
        try:
            if sys.platform == "win32":
                subprocess.Popen(f'explorer /select,"{os.path.abspath(file_path)}"')
            elif sys.platform == "darwin":
                subprocess.Popen(["open", "-R", os.path.abspath(file_path)])
            else:
                self.open_output_folder(os.path.dirname(file_path))
            return {"success": True}
        except Exception as e:
            return {"error": str(e)}

    # -------------------------------------------------------------
    # Background Pipeline Execution Engine
    # -------------------------------------------------------------

    def _run_pipeline_worker(self, options: dict, job_seq: int = 0, cancel_event: threading.Event = None):
        """
        Executes all 6 pipeline stages in sequential non-blocking daemon thread.
        """
        self._tls.job_seq = job_seq
        self._tls.cancel_event = cancel_event
        url = options.get("url", "").strip()
        voice = options.get("voice", "km-KH-PisethNeural")
        whisper_model_name = options.get("whisper_model", "base")
        speech_rate = options.get("speech_rate", "+0%")
        remux_mode = options.get("remux_mode", "replace")
        proxy = options.get("proxy", "").strip()
        cookies_file = (options.get("cookies_file") or "").strip()
        gemini_api_key = options.get("gemini_api_key", "").strip() or os.environ.get("GEMINI_API_KEY", "").strip()
        audio_delay_ms = float(options.get("audio_delay_ms", 250))
        production_mode = options.get("production_mode", "direct")
        vocal_enhancer = options.get("vocal_enhancer", "studio_human")
        natural_voice = options.get("voice_engine") == "gemini"
        title_override = (options.get("title") or "").strip()
        if production_mode == "recap":
            remux_mode = "duck"

        # Unique session stem directory for this job
        job_id = int(time.time())
        job_stem_dir = os.path.join(STEMS_DIR, f"job_{job_id}")
        os.makedirs(job_stem_dir, exist_ok=True)

        try:
            self._emit_progress(
                stage=1,
                stage_name="Media Ingestion",
                progress=2.0,
                message="Starting...",
                log_level="INFO",
                log_text=f"Dubbing job {job_id} started. Target: {url}"
            )

            # =========================================================
            # STAGE 1: Media Ingestion (yt-dlp or local file)
            # =========================================================
            source_video_path, video_title, video_duration = self._stage_1_ingest(url, job_stem_dir, proxy, cookies_file)
            if self._is_aborted:
                return
            if title_override:
                video_title = title_override

            self._job_state["source_path"] = os.path.abspath(source_video_path)
            self._broadcast("onSourceReady", {
                "source_path": os.path.abspath(source_video_path),
                "title": video_title,
                "duration": video_duration,
            })

            # =========================================================
            # OPTIONAL: Split long videos into balanced 5-12 min episodes
            # =========================================================
            split_episodes = bool(options.get("split_episodes"))
            threshold_s = float(options.get("episode_threshold_minutes", 30)) * 60.0
            min_ep_s = float(options.get("episode_min_minutes", 5)) * 60.0
            max_ep_s = float(options.get("episode_max_minutes", 12)) * 60.0

            episode_jobs = []  # list of (video_path, title, duration, stem_dir)
            use_episodes = False
            if split_episodes and video_duration >= threshold_s:
                cuts = self._plan_episode_cuts(video_duration, min_ep_s, max_ep_s)
                if len(cuts) >= 2:
                    self._emit_progress(
                        stage=1,
                        stage_name="Media Ingestion",
                        progress=9.0,
                        message=f"Splitting into {len(cuts)} episodes (~{video_duration / len(cuts) / 60:.1f} min each)...",
                        log_level="INFO",
                        log_text=f"Video is {video_duration / 60:.1f} min; splitting into {len(cuts)} episodes."
                    )
                    episode_paths = self._split_video_into_episodes(source_video_path, job_stem_dir, cuts)
                    for ep_idx, ep_path in enumerate(episode_paths):
                        ep_duration = get_media_duration(ep_path, self._ffmpeg_path) or (
                            cuts[ep_idx][1] - cuts[ep_idx][0]
                        )
                        ep_title = f"Episode {ep_idx + 1:02d} - {video_title}"
                        ep_stem_dir = os.path.join(job_stem_dir, f"ep{ep_idx + 1:02d}")
                        os.makedirs(ep_stem_dir, exist_ok=True)
                        episode_jobs.append((ep_path, ep_title, ep_duration, ep_stem_dir))
                    use_episodes = True
                    self._tls.episode_count = len(episode_jobs)
                else:
                    self._emit_progress(
                        stage=1,
                        stage_name="Media Ingestion",
                        progress=9.0,
                        message="Video is too short to split into episodes; dubbing as one file.",
                        log_level="WARN",
                        log_text="Episode split skipped: not enough length for multiple 5-12 min episodes."
                    )
            if not use_episodes:
                episode_jobs = [(source_video_path, video_title, video_duration, job_stem_dir)]

            outputs = []
            for ep_idx, (ep_path, ep_title, ep_duration, ep_stem_dir) in enumerate(episode_jobs):
                if self._is_aborted:
                    return
                if use_episodes:
                    self._tls.episode_index = ep_idx
                    self._emit_progress(
                        stage=1,
                        stage_name="Media Ingestion",
                        progress=0.0,
                        message=f"Episode {ep_idx + 1}/{len(episode_jobs)}: starting...",
                        log_level="INFO",
                        log_text=(
                            f"--- Episode {ep_idx + 1}/{len(episode_jobs)} "
                            f"({format_timestamp(ep_duration)}) ---"
                        )
                    )

                result = self._process_video_stages(
                    ep_path, ep_title, ep_duration, ep_stem_dir,
                    voice, whisper_model_name, speech_rate, remux_mode, proxy,
                    gemini_api_key, audio_delay_ms, production_mode, vocal_enhancer, natural_voice
                )
                if self._is_aborted or result is None:
                    return

                final_output_path, final_size_mb = result
                mins, secs = divmod(int(ep_duration), 60)
                outputs.append({
                    "output_path": os.path.abspath(final_output_path),
                    "filename": os.path.basename(final_output_path),
                    "file_size": f"{final_size_mb:.2f} MB",
                    "duration": f"{mins:02d}:{secs:02d}",
                    "title": ep_title,
                })

            self._tls.episode_index = None
            self._tls.episode_count = 0

            # Job Finished Successfully!
            if len(outputs) == 1:
                out = outputs[0]
                self._broadcast("onJobComplete", {
                    "success": True,
                    "output_path": out["output_path"],
                    "filename": out["filename"],
                    "file_size": out["file_size"],
                    "duration": out["duration"],
                    "note": self._voice_note
                })
            else:
                self._broadcast("onJobComplete", {
                    "success": True,
                    "output_path": outputs[0]["output_path"],
                    "filename": outputs[0]["filename"],
                    "file_size": outputs[0]["file_size"],
                    "duration": outputs[0]["duration"],
                    "outputs": outputs,
                    "episode_count": len(outputs),
                    "note": self._voice_note
                })

        except InterruptedError as e:
            user_cancelled = bool(cancel_event and cancel_event.is_set()) or self._global_aborted
            if not user_cancelled:
                # A system-level interruption (EINTR), not the Cancel button:
                # report it as an error with the real cause instead of "cancelled".
                traceback.print_exc()
                err_msg = f"Interrupted by the system (not by the Cancel button): {e!r}"
                self._broadcast("onJobError", {"error": err_msg, "stage": 1})
                self._emit_progress(
                    stage=1,
                    stage_name="Error",
                    progress=0,
                    message=f"Pipeline error: {err_msg}",
                    log_level="ERROR",
                    log_text=f"{err_msg}\n{traceback.format_exc()}"
                )
                return
            print("[Cancel] Pipeline stopped because cancel was requested.", file=sys.stderr)
            self._emit_progress(
                stage=1,
                stage_name="Cancelled",
                progress=0,
                message="Operation cancelled by user.",
                log_level="WARN",
                log_text="Pipeline process successfully terminated."
            )
            self._broadcast("onJobCancelled", {"message": "Operation cancelled by user."})
        except Exception as e:
            traceback.print_exc()
            err_msg = str(e)
            self._broadcast("onJobError", {
                "error": err_msg,
                "stage": 1
            })
            self._emit_progress(
                stage=1,
                stage_name="Error",
                progress=0,
                message=f"Pipeline error: {err_msg}",
                log_level="ERROR",
                log_text=f"Fatal Exception: {err_msg}\n{traceback.format_exc()}"
            )
        finally:
            if not job_seq or job_seq == self._active_job_id:
                self._job_state["is_running"] = False

    # -------------------------------------------------------------
    # Episode splitting helpers
    # -------------------------------------------------------------

    def _plan_episode_cuts(self, total_duration: float, min_ep_s: float, max_ep_s: float):
        """Returns balanced (start, end) cuts so each episode is within min/max length."""
        if total_duration < min_ep_s * 2 or max_ep_s <= min_ep_s:
            return []
        n_min = int(math.ceil(total_duration / max_ep_s))
        n_max = int(math.floor(total_duration / min_ep_s))
        if n_max < 2 or n_min > n_max:
            return []
        target = (min_ep_s + max_ep_s) / 2.0
        n = int(round(total_duration / target))
        n = max(n_min, min(n, n_max))
        return [
            (round(i * total_duration / n, 3), round((i + 1) * total_duration / n, 3))
            for i in range(n)
        ]

    def _split_video_into_episodes(self, source_path: str, stem_dir: str, cuts: list) -> list:
        """Splits the source into episode files, fast stream-copy with re-encode fallback."""
        episode_paths = []
        for idx, (start, end) in enumerate(cuts, start=1):
            out_path = os.path.join(stem_dir, f"episode_{idx:02d}.mp4")
            length = max(1.0, end - start)
            base_args = [
                self._ffmpeg_path, "-y",
                "-ss", f"{start:.3f}",
                "-i", source_path,
                "-t", f"{length:.3f}",
                "-map", "0:v:0", "-map", "0:a:0?",
            ]
            copy_cmd = [*base_args, "-c", "copy", "-avoid_negative_ts", "make_zero",
                        "-movflags", "+faststart", out_path]
            rc, _out, stderr = self._run_abortable_subprocess(copy_cmd)
            if rc != 0 or not os.path.isfile(out_path):
                self._emit_progress(
                    stage=1,
                    stage_name="Media Ingestion",
                    progress=10.0,
                    message=f"Preparing episode {idx}...",
                    log_level="INFO",
                    log_text=f"Episode {idx}: stream copy failed, re-encoding for compatibility."
                )
                reencode_cmd = [
                    *base_args,
                    "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p",
                    "-c:a", "aac", "-b:a", "192k",
                    "-movflags", "+faststart", out_path,
                ]
                rc, _out, stderr = self._run_abortable_subprocess(reencode_cmd)
            if rc != 0 or not os.path.isfile(out_path):
                raise RuntimeError(f"Episode split failed for episode {idx}:\n{stderr}")
            episode_paths.append(out_path)
        return episode_paths

    def _process_video_stages(self, source_video_path: str, video_title: str, video_duration: float,
                              stem_dir: str, voice: str, whisper_model_name: str, speech_rate: str,
                              remux_mode: str, proxy: str, gemini_api_key: str, audio_delay_ms: float,
                              production_mode: str, vocal_enhancer: str, natural_voice: bool):
        """Runs Stages 2-6 for one video/episode. Returns (output_path, size_mb) or None."""
        # STAGE 2: Audio Extraction (16kHz Mono PCM WAV)
        extracted_wav_path = self._stage_2_extract_audio(source_video_path, stem_dir)
        if self._is_aborted:
            return None

        # STAGE 3: Speech-to-Text (faster-whisper)
        segments, source_language = self._stage_3_transcribe(extracted_wav_path, whisper_model_name, video_duration)
        if self._is_aborted:
            return None

        # STAGE 4: Script Generation (Drama Recap Storyteller or Direct Dubbing)
        if production_mode == "recap":
            translated_segments = self._stage_4_recap_storyteller(
                segments, source_language, proxy, gemini_api_key, video_duration
            )
        else:
            translated_segments = self._stage_4_translate(
                segments, source_language, proxy, gemini_api_key
            )
        if self._is_aborted:
            return None

        # STAGE 5: Voiceover Synthesis (edge-tts) & Audio Alignment
        aligned_voiceover_wav = self._stage_5_synthesize_voiceover(
            translated_segments, voice, speech_rate, video_duration, stem_dir, proxy,
            audio_delay_ms, vocal_enhancer, gemini_api_key if natural_voice else ""
        )
        if self._is_aborted:
            return None

        # STAGE 6: Audio-Video Remux (ffmpeg)
        return self._stage_6_remux(
            source_video_path, aligned_voiceover_wav, video_title, voice, remux_mode
        )

    # -------------------------------------------------------------
    # Stage Implementation Details
    # -------------------------------------------------------------

    def _stage_1_ingest(self, target_url: str, stem_dir: str, proxy: str = "", cookies_file: str = ""):
        """Downloads video using yt-dlp or copies local video file."""
        self._emit_progress(
            stage=1,
            stage_name="Media Ingestion",
            progress=5.0,
            message="Checking the video...",
            log_level="INFO",
            log_text="Inspecting target video source..."
        )

        # Check if target is a local file
        if os.path.isfile(target_url):
            self._emit_progress(
                stage=1,
                stage_name="Media Ingestion",
                progress=15.0,
                message="Video file is ready.",
                log_level="INFO",
                log_text=f"Using local file directly: {target_url}"
            )
            title = Path(target_url).stem
            duration = get_media_duration(target_url, self._ffmpeg_path)
            return target_url, title, duration

        # Download via yt-dlp
        import yt_dlp

        download_template = os.path.join(stem_dir, "source_media.%(ext)s")
        downloaded_file = None

        def ytdl_progress_hook(d):
            if self._is_aborted:
                raise InterruptedError("Cancelled by user")
            if d.get("status") == "downloading":
                downloaded = d.get("downloaded_bytes", 0)
                total = d.get("total_bytes") or d.get("total_bytes_estimate") or 1
                ratio = downloaded / total
                pct = 5.0 + ratio * 10.0  # Stage 1 spans 5% - 15%
                speed = d.get("speed")
                speed_str = f" @ {speed / (1024 * 1024):.1f} MB/s" if speed else ""
                self._emit_progress(
                    stage=1,
                    stage_name="Media Ingestion",
                    progress=pct,
                    message=f"Downloading: {downloaded / (1024*1024):.1f}/{total / (1024*1024):.1f} MB{speed_str}",
                    log_level="INFO",
                    log_text=f"yt-dlp: {ratio * 100:.1f}% downloaded{speed_str}"
                )

        ydl_opts = {
            # Prefer H.264/AAC (plays everywhere); otherwise take any video+audio
            # pair and merge it into MP4 rather than failing on sites without MP4.
            'format': (
                'bv*[vcodec^=avc1][ext=mp4]+ba[ext=m4a]/b[vcodec^=avc1][ext=mp4]'
                '/bv*[ext=mp4]+ba[ext=m4a]/b[ext=mp4]/bv*+ba/b'
            ),
            'outtmpl': download_template,
            'progress_hooks': [ytdl_progress_hook],
            'ffmpeg_location': self._ffmpeg_path,
            'quiet': True,
            'no_warnings': True,
            'noplaylist': True,
            'merge_output_format': 'mp4',
            'retries': 5,
            'fragment_retries': 10,
            'socket_timeout': 30,
        }
        configured_proxy = get_configured_proxies(proxy).get("https", "")
        if configured_proxy:
            ydl_opts['proxy'] = configured_proxy
        apply_ytdlp_auth(ydl_opts, cookies_file)

        self._emit_progress(
            stage=1,
            stage_name="Media Ingestion",
            progress=7.0,
            message="Connecting to the website...",
            log_level="INFO",
            log_text="Querying media manifest and formats..."
        )

        with yt_dlp.YoutubeDL(ydl_opts) as ydl:
            try:
                cookie_note = attach_browser_cookies(ydl, cookies_file)
                self._emit_progress(
                    stage=1,
                    stage_name="Media Ingestion",
                    progress=8.0,
                    message="Connecting to the website...",
                    log_level="INFO",
                    log_text=cookie_note,
                )
                info = ydl.extract_info(target_url, download=True)
            except yt_dlp.utils.DownloadError as e:
                raise RuntimeError(friendly_download_error(e)) from e
            title = info.get("title", f"Video_{int(time.time())}")
            duration = info.get("duration") or get_media_duration(download_template.replace("%(ext)s", "mp4"), self._ffmpeg_path)
            downloaded_file = ydl.prepare_filename(info)

        # Confirm file exists or locate matching output
        if not os.path.isfile(downloaded_file):
            candidate = os.path.splitext(downloaded_file)[0] + ".mp4"
            if os.path.isfile(candidate):
                downloaded_file = candidate
            else:
                # Find the finished media file, skipping partial/temp downloads
                media_exts = (".mp4", ".mkv", ".webm", ".mov", ".m4v", ".flv", ".ts", ".avi", ".3gp")
                files = sorted(
                    (f for f in os.listdir(stem_dir)
                     if f.startswith("source_media") and f.lower().endswith(media_exts)),
                    key=lambda f: os.path.getsize(os.path.join(stem_dir, f)),
                    reverse=True,
                )
                if files:
                    downloaded_file = os.path.join(stem_dir, files[0])
                else:
                    raise FileNotFoundError("yt-dlp completed but output media file was not found.")

        downloaded_file = self._ensure_playable_mp4(downloaded_file)

        self._emit_progress(
            stage=1,
            stage_name="Media Ingestion",
            progress=16.0,
            message=f"Downloaded '{title[:30]}...' ({duration:.1f}s)",
            log_level="SUCCESS",
            log_text=f"Media ingestion complete: {downloaded_file} (Duration: {duration:.1f}s)"
        )
        return downloaded_file, title, float(duration)

    def _ensure_playable_mp4(self, path: str) -> str:
        """Converts downloads in containers the preview player / library can't open
        (.flv, .ts, .3gp, .avi, ...) into MP4. Tries a fast stream copy first."""
        if path.lower().endswith((".mp4", ".m4v", ".mov", ".webm", ".mkv")):
            return path
        target = os.path.splitext(path)[0] + ".mp4"
        attempts = [
            ["-c", "copy", "-movflags", "+faststart"],
            ["-c:v", "libx264", "-preset", "veryfast", "-crf", "20",
             "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart"],
        ]
        for codec_args in attempts:
            cmd = [self._ffmpeg_path, "-y", "-i", path, *codec_args, target]
            try:
                result = subprocess.run(cmd, capture_output=True, timeout=3600)
            except Exception:
                continue
            if result.returncode == 0 and os.path.isfile(target) and os.path.getsize(target) > 0:
                try:
                    os.remove(path)
                except OSError:
                    pass
                return target
        return path

    def _stage_2_extract_audio(self, video_path: str, stem_dir: str) -> str:
        """Converts video audio to 16kHz mono uncompressed PCM WAV using ffmpeg."""
        self._emit_progress(
            stage=2,
            stage_name="Audio Extraction",
            progress=18.0,
            message="Getting the sound from the video...",
            log_level="INFO",
            log_text=f"Running ffmpeg extraction on: {os.path.basename(video_path)}"
        )

        output_wav = os.path.join(stem_dir, "extracted_16k_mono.wav")
        cmd = [
            self._ffmpeg_path, "-y",
            "-i", video_path,
            "-vn",
            "-acodec", "pcm_s16le",
            "-ar", "16000",
            "-ac", "1",
            output_wav
        ]

        rc, _stdout, stderr = self._run_abortable_subprocess(cmd)
        if rc != 0 or not os.path.isfile(output_wav):
            raise RuntimeError(f"FFmpeg audio extraction failed:\n{stderr}")

        self._emit_progress(
            stage=2,
            stage_name="Audio Extraction",
            progress=22.0,
            message="Sound is ready.",
            log_level="SUCCESS",
            log_text=f"Created speech-ready WAV: {os.path.basename(output_wav)}"
        )
        return output_wav

    def _stage_3_transcribe(self, wav_path: str, model_size: str, total_duration: float = 60.0) -> tuple:
        """Runs faster-whisper speech recognition with int8 quantization."""
        self._emit_progress(
            stage=3,
            stage_name="Speech-to-Text",
            progress=24.0,
            message="Getting ready to listen...",
            log_level="INFO",
            log_text=f"Initializing faster-whisper (model={model_size}, compute_type=int8)..."
        )

        from faster_whisper import WhisperModel

        model = WhisperModel(model_size, device="cpu", compute_type="int8")

        self._emit_progress(
            stage=3,
            stage_name="Speech-to-Text",
            progress=27.0,
            message="Listening to the speech...",
            log_level="INFO",
            log_text="Running transcription inference..."
        )

        try:
            segments_iter, info = model.transcribe(
                wav_path,
                beam_size=5,
                vad_filter=True,
                vad_parameters=dict(min_silence_duration_ms=400)
            )
        except Exception:
            segments_iter, info = model.transcribe(wav_path, beam_size=5)
        detected_language = getattr(info, "language", None) or "auto"
        self._emit_progress(
            stage=3,
            stage_name="Speech-to-Text",
            progress=29.0,
            message=f"Language found: {info.language}",
            log_level="WHISPER",
            log_text=f"Detected language '{info.language}' with {info.language_probability*100:.1f}% confidence."
        )

        segments = []
        for s in segments_iter:
            if self._is_aborted:
                raise InterruptedError("Cancelled by user")
            text = s.text.strip()
            if not text:
                continue
            item = {
                "id": len(segments),
                "start": s.start,
                "end": s.end,
                "text": text
            }
            segments.append(item)
            time_tag = f"[{format_timestamp(s.start)} -> {format_timestamp(s.end)}]"

            # Dynamic progress based on audio timestamp processed
            progress_ratio = min(1.0, s.end / max(1.0, total_duration))
            current_pct = 29.0 + progress_ratio * 11.0  # Spans 29% - 40%

            self._emit_progress(
                stage=3,
                stage_name="Speech-to-Text",
                progress=current_pct,
                message=f"Found {len(segments)} lines ({format_timestamp(s.end)} / {format_timestamp(total_duration)})...",
                log_level="WHISPER",
                log_text=f"{time_tag} {text}",
                segment=item,
                segment_status="transcribed"
            )

        if not segments:
            # Fallback segment if no dialogue was detected
            segments.append({
                "id": 0,
                "start": 0.0,
                "end": 3.0,
                "text": "Hello, welcome to this video."
            })
            self._emit_progress(
                stage=3,
                stage_name="Speech-to-Text",
                progress=40.0,
                message="No speech found in this video.",
                log_level="WARN",
                log_text="Audio stream contained no clear dialogue. Defaulting to intro narration.",
                segment=segments[0],
                segment_status="transcribed"
            )

        self._emit_progress(
            stage=3,
            stage_name="Speech-to-Text",
            progress=40.0,
            message=f"Finished listening. Found {len(segments)} lines.",
            log_level="SUCCESS",
            log_text=f"Successfully extracted {len(segments)} timestamped dialogue segments."
        )
        return segments, detected_language

    def _stage_4_recap_storyteller(self, segments: list, source_language: str = "auto",
                                   proxy_url: str = "", gemini_api_key: str = "",
                                   video_duration: float = 60.0) -> list:
        """
        Analyzes the full drama scene and generates an engaging, thrilling
        movie recap narration script in spoken Khmer (សង្ខេបរឿង).
        Maps narrative chunks across the video timeline.
        """
        self._emit_progress(
            stage=4,
            stage_name="Story Recap Analysis",
            progress=42.0,
            message="Analyzing drama plot & generating story recap...",
            log_level="INFO",
            log_text="AI Storyteller analyzing full scene context, character conflict, and plot..."
        )

        import requests
        import urllib.parse
        proxies = get_configured_proxies(proxy_url)
        req_proxies = proxies if proxies else None

        key = gemini_api_key.strip() or os.environ.get("GEMINI_API_KEY", "").strip()

        # Build complete transcript with timestamps
        dialogue_transcript = "\n".join([
            f"[{format_timestamp(s['start'])} -> {format_timestamp(s['end'])}] {s['text']}"
            for s in segments if s.get("text", "").strip()
        ])

        if not dialogue_transcript:
            dialogue_transcript = "No spoken dialogue. Visual cinematic scene."

        system_prompt = (
            "You are a master Cambodian movie recap narrator and storyteller (អ្នកនិពន្ធរឿងសង្ខេប / និទានរឿងភាពយន្ត).\n\n"
            "Below is the complete transcript of character dialogues and timestamps from a drama clip:\n"
            "--------------------\n"
            f"{dialogue_transcript}\n"
            "--------------------\n"
            f"Total clip duration: {video_duration:.1f} seconds.\n\n"
            "YOUR TASK:\n"
            "1. Read and analyze the entire plot, characters, weapons, conflict, and drama taking place in this clip.\n"
            "2. Write an exciting, thrilling MOVIE RECAP (សង្ខេបរឿង) narration script in natural, spoken Khmer (ភាសាខ្មែរ), "
            "as heard on popular Cambodian movie review and storytelling channels.\n"
            "3. Structure your narration into time-aligned blocks [START_SECONDS - END_SECONDS] that narrate the events "
            f"progressively from 1.0s up to {max(2.0, video_duration - 1.0):.1f}s.\n"
            "4. Each block should be between 6 to 14 seconds long with 1 to 2 seconds of breathing room between blocks.\n"
            "5. Tone: Dramatic, engaging, vivid storytelling (e.g. 'នៅក្នុងឈុតនេះ...', 'ស្រាប់តែ...', 'តួប្រុសបាននិយាយថា...', 'ដោយសារតែ...').\n\n"
            "OUTPUT FORMAT (STRICT):\n"
            "Output ONLY the timecoded narration lines. No introductions, no English, no markdown formatting.\n"
            "Format:\n"
            "[START_SEC - END_SEC] Khmer narration text\n\n"
            "Example:\n"
            "[2.0 - 10.5] នៅក្នុងឈុតឆាកនេះ លោកម្ចាស់បានដកដាវដ៏កម្រមួយដើមចេញមក...\n"
            "[12.0 - 22.0] ខណៈពេលនោះ សត្រូវក៏បាននិយាយឌឺដងថា ដាវនេះគឺជាដាវមួយជំនាន់..."
        )

        recap_text = ""

        # Call AI with priority: OpenRouter / Gemini
        is_openrouter = key.startswith("sk-or-")
        is_groq = key.startswith("gsk_")
        is_openai_style = is_openrouter or is_groq or (key.startswith("sk-") and not is_openrouter)

        if is_openai_style:
            if is_openrouter:
                endpoint = "https://openrouter.ai/api/v1/chat/completions"
                candidate_models = [
                    "deepseek/deepseek-r1:free",
                    "deepseek/deepseek-chat:free",
                    "meta-llama/llama-3.3-70b-instruct:free",
                    "qwen/qwen-2.5-72b-instruct:free",
                    "google/gemini-2.0-flash-thinking-exp:free",
                    "openrouter/free"
                ]
            elif is_groq:
                endpoint = "https://api.groq.com/openai/v1/chat/completions"
                candidate_models = ["llama-3.3-70b-versatile"]
            else:
                endpoint = "https://api.openai.com/v1/chat/completions"
                candidate_models = ["gpt-4o-mini"]

            headers = {
                "Authorization": f"Bearer {key}",
                "Content-Type": "application/json"
            }
            if is_openrouter:
                headers["HTTP-Referer"] = "https://github.com/somraiylg"
                headers["X-Title"] = "SOMRAIY LG"

            for model_name in candidate_models:
                payload = {
                    "model": model_name,
                    "messages": [{"role": "user", "content": system_prompt}],
                    "temperature": 0.4
                }
                try:
                    resp = requests.post(endpoint, headers=headers, json=payload, proxies=req_proxies, timeout=45)
                    if resp.status_code == 200:
                        recap_text = resp.json()["choices"][0]["message"]["content"]
                        if recap_text and contains_khmer(recap_text):
                            break
                    else:
                        print(f"[Recap AI] Model {model_name} error: {resp.status_code}", file=sys.stderr)
                except Exception as ex:
                    print(f"[Recap AI] Model {model_name} error: {ex}", file=sys.stderr)

        elif key.startswith("AIzaSy"):
            payload = {
                "contents": [{"parts": [{"text": system_prompt}]}],
                "generationConfig": {"temperature": 0.35, "maxOutputTokens": 4096}
            }
            for model_id in GEMINI_TEXT_MODELS:
                url = f"https://generativelanguage.googleapis.com/v1beta/models/{model_id}:generateContent?key={key}"
                try:
                    resp = requests.post(url, headers={"Content-Type": "application/json"}, json=payload, proxies=req_proxies, timeout=35)
                    if resp.status_code == 200:
                        recap_text = resp.json()["candidates"][0]["content"]["parts"][0]["text"]
                        if recap_text and contains_khmer(recap_text):
                            break
                except Exception as ex:
                    print(f"[Recap Gemini] Error: {ex}", file=sys.stderr)

        # Parse recap narration blocks
        recap_segments = []
        if recap_text:
            raw_lines = recap_text.split("\n")
            for line in raw_lines:
                line = line.strip()
                # Matches [START - END] Text or START - END: Text
                m = re.match(r"^\[?(\d+(?:\.\d+)?)\s*[-–—]\s*(\d+(?:\.\d+)?)\s*\]?[\s.:\-]+(.+)$", line)
                if m:
                    try:
                        s_start = float(m.group(1))
                        s_end = float(m.group(2))
                        s_text = clean_translated_text(m.group(3).strip())
                        if s_text and contains_khmer(s_text):
                            recap_segments.append({
                                "id": len(recap_segments),
                                "start": max(0.5, s_start),
                                "end": min(video_duration, max(s_start + 1.0, s_end)),
                                "text": s_text,
                                "km_text": s_text
                            })
                    except Exception:
                        continue

        # If recap parsing succeeded with valid blocks, return them!
        if recap_segments:
            self._emit_progress(
                stage=4,
                stage_name="Story Recap Analysis",
                progress=60.0,
                message=f"Drama recap script created ({len(recap_segments)} storytelling scenes).",
                log_level="SUCCESS",
                log_text=f"Successfully generated {len(recap_segments)} movie recap narration scenes."
            )
            # Log the story lines for the user in the execution terminal!
            for s in recap_segments:
                self._emit_progress(
                    stage=4,
                    stage_name="Story Recap Analysis",
                    progress=60.0,
                    message="Recap story narration prepared",
                    log_level="TRANSLATE",
                    log_text=f"[{format_timestamp(s['start'])} -> {format_timestamp(s['end'])}] Scene: {s['km_text']}",
                    khmer_text=s["km_text"]
                )
            return recap_segments

        # Fallback to standard line translation if recap generation did not produce blocks
        self._emit_progress(
            stage=4,
            stage_name="Translation",
            progress=45.0,
            message="Falling back to direct line dubbing...",
            log_level="WARN",
            log_text="Recap format unavailable; falling back to direct dialogue translation."
        )
        return self._stage_4_translate(segments, source_language, proxy_url, gemini_api_key)

    def _stage_4_translate(self, segments: list, source_language: str = "auto", proxy_url: str = "", gemini_api_key: str = "") -> list:
        """
        Translates each dialogue segment to natural spoken Khmer (km).
        Provider chain: Gemini AI (Movie Quality) -> Google -> MyMemory -> direct Google endpoint, with
        per-provider failover so a temporary rate limit cannot silently leave
        segments untranslated.
        """
        self._emit_progress(
            stage=4,
            stage_name="Translation",
            progress=42.0,
            message="Starting Khmer translation...",
            log_level="INFO",
            log_text=f"Connecting to translation engine (source={source_language}, target=Khmer/km)..."
        )

        import urllib.parse
        import requests

        proxies = get_configured_proxies(proxy_url)
        if proxies:
            self._emit_progress(
                stage=4,
                stage_name="Translation",
                progress=43.0,
                message="Connecting to the translator...",
                log_level="INFO",
                log_text=f"Translation routed through proxy: {proxies.get('http') or proxies.get('https')}"
            )

        total = len(segments)

        # Already Khmer: nothing to translate.
        if source_language and source_language.lower() == "km":
            for seg in segments:
                seg["km_text"] = seg["text"]
            self._emit_progress(
                stage=4,
                stage_name="Translation",
                progress=60.0,
                message="The video is already in Khmer.",
                log_level="SUCCESS",
                log_text="Detected Khmer speech. Reusing original dialogue text."
            )
            return segments

        cache = {}
        counts = {"Gemini AI": 0, "Google": 0, "MyMemory": 0, "Google GTX": 0, "Ollama": 0}
        untranslated = 0
        google_disabled = False
        ollama_model = os.environ.get("OLLAMA_MODEL", "qwen2.5:1.5b")

        # -------------------------------------------------------------
        # 1. AI Drama Batch Translation (Gemini / OpenRouter / Groq)
        # -------------------------------------------------------------
        if gemini_api_key and gemini_api_key.strip():
            key = gemini_api_key.strip()
            is_openrouter = key.startswith("sk-or-")
            is_groq = key.startswith("gsk_")
            is_openai_style = is_openrouter or is_groq or (key.startswith("sk-") and not is_openrouter)

            engine_name = "OpenRouter (free models)" if is_openrouter else ("Groq AI" if is_groq else "Gemini AI")
            self._emit_progress(
                stage=4,
                stage_name="Translation",
                progress=44.0,
                message=f"Translating with {engine_name}...",
                log_level="INFO",
                log_text=f"Connecting to {engine_name} with drama translation prompt."
            )

            batch_size = 15
            req_proxies = proxies if proxies else None

            for b_idx in range(0, total, batch_size):
                if self._is_aborted:
                    raise InterruptedError("Cancelled by user")

                batch = segments[b_idx:b_idx + batch_size]
                lines_text = "\n".join([f"[{s['id']}] {s['text']}" for s in batch if s['text'].strip()])
                if not lines_text:
                    continue

                system_prompt = (
                    "You are a master Cambodian TV & Cinema dubbing director and senior translator "
                    "(with 20+ years dubbing Chinese TV dramas, Xianxia, Wuxia martial arts, costume royal court, "
                    "and CEO romance into authentic spoken Khmer ភាសាខ្មែរ).\n\n"
                    "Goal: Translate each dialogue line into authentic, natural, emotional spoken Khmer dubbing dialogue.\n\n"
                    "CRITICAL DUBBING RULES:\n"
                    "1. SPOKEN DRAMA TONE (ភាសានិយាយភាពយន្ត):\n"
                    "   - Use authentic spoken emotion, drama particles, and exclamation (e.g. ណា៎, ទៅ!, មែនទេ?, ចុះ!, ណាស់, ហ្នឹង!).\n"
                    "   - Do NOT produce robotic dictionary or literal word-for-word translations.\n"
                    "2. HISTORICAL & COURT HONORIFICS:\n"
                    "   - 陛下/皇上 -> ព្រះអង្គ / ព្រះករុណា\n"
                    "   - 臣/微臣 -> ទូលបង្គំ / ខ្ញុំម្ចាស់\n"
                    "   - 奴婢/奴才 -> ខ្ញុំម្ចាស់ / ខ្ញុំបាទ\n"
                    "   - 遵命/谨遵圣谕 -> សូមទទួលបញ្ជា! / សូមទទួលព្រះរាជបញ្ជា!\n"
                    "   - 师傅/师父 -> លោកគ្រូ, 师兄/师弟 -> សិស្សច្បង/សិស្សប្អូន\n"
                    "   - 公子/姑娘 -> អ្នកប្រុស/អ្នកនាង\n"
                    "   - 王爷/王妃 -> ព្រះអង្គម្ចាស់/ព្រះជាយា\n"
                    "3. DRAMA ACTION & EMOTION PHRASES:\n"
                    "   - 住手! -> ឈប់ភ្លាម!\n"
                    "   - 放肆!/大胆! -> ហ៊ានណាស់! / ថ្លើមពាសមេឃ!\n"
                    "   - 滚!/给我滚! -> ចេញទៅ! / ចេញពីមុខខ្ញុំភ្លាម!\n"
                    "   - 找死!/你找死! -> ឯងចង់ងាប់មែនទេ!\n"
                    "   - 受死吧! -> ទៅស្លាប់ទៅ!\n"
                    "   - 饶命! -> លើកលែងជីវិតឱ្យខ្ញុំផង!\n"
                    "   - 来人啊! -> ឆ្មាំទាហានមកទីនេះ!\n"
                    "   - 快走!/快逃! -> ឆាប់រត់ទៅ!\n"
                    "   - 斩草除根 -> កម្ចាត់ស្មៅត្រូវរំលើងឫស\n"
                    "   - 血海深仇 -> គំនុំឈាមជ្រៅដូចសមុទ្រ\n"
                    "4. LIP-SYNC CONCISENESS:\n"
                    "   - Keep lines rhythmic and concise so the voiceover finishes cleanly within the spoken timing.\n"
                    "5. OUTPUT FORMAT:\n"
                    "   - Exactly one line per input with matching [ID], containing ONLY the Khmer translation.\n"
                    "Example:\n[0] ឈប់ភ្លាម! ឯងចង់ងាប់មែនទេ?!\n[1] ខ្ញុំម្ចាស់សូមទទួលព្រះរាជបញ្ជា...\n\n"
                    f"Dialogue lines to dub:\n{lines_text}"
                )

                if is_openai_style:
                    # OpenRouter / Groq / OpenAI compatible endpoint
                    if is_openrouter:
                        endpoint = "https://openrouter.ai/api/v1/chat/completions"
                        # Free models only, so an account with credits is never billed.
                        # openrouter/free picks any available free model as a last resort.
                        candidate_models = [
                            "deepseek/deepseek-chat:free",
                            "qwen/qwen-2.5-72b-instruct:free",
                            "meta-llama/llama-3.3-70b-instruct:free",
                            "deepseek/deepseek-r1:free",
                            "openrouter/free"
                        ]
                    elif is_groq:
                        endpoint = "https://api.groq.com/openai/v1/chat/completions"
                        candidate_models = ["llama-3.3-70b-versatile"]
                    else:
                        endpoint = "https://api.openai.com/v1/chat/completions"
                        candidate_models = ["gpt-4o-mini"]

                    headers = {
                        "Authorization": f"Bearer {key}",
                        "Content-Type": "application/json"
                    }
                    if is_openrouter:
                        headers["HTTP-Referer"] = "https://github.com/somraiylg"
                        headers["X-Title"] = "SOMRAIY LG"

                    for model_name in candidate_models:
                        payload = {
                            "model": model_name,
                            "messages": [{"role": "user", "content": system_prompt}],
                            "temperature": 0.25
                        }
                        try:
                            resp = requests.post(endpoint, headers=headers, json=payload, proxies=req_proxies, timeout=30)
                            if resp.status_code == 200:
                                data = resp.json()
                                raw_out = data["choices"][0]["message"]["content"]
                                found_any = False
                                for r_line in raw_out.split("\n"):
                                    r_line = r_line.strip()
                                    m = re.match(r"^\[?(\d+)\]?[\s.:\-]+(.+)$", r_line)
                                    if m:
                                        s_id = int(m.group(1))
                                        km_t = clean_translated_text(m.group(2).strip())
                                        if km_t and contains_khmer(km_t):
                                            matched_seg = next((s for s in batch if s["id"] == s_id), None)
                                            if matched_seg:
                                                km_t = enhance_khmer_drama_translation(matched_seg["text"], km_t)
                                                cache[matched_seg["text"].strip()] = (km_t, "AI Drama")
                                                found_any = True
                                if found_any:
                                    break
                            else:
                                print(f"[{engine_name}] Model {model_name} returned {resp.status_code}, trying next...", file=sys.stderr)
                        except Exception as ai_err:
                            print(f"[{engine_name}] Connection error with {model_name}: {ai_err}", file=sys.stderr)
                else:
                    # Standard Google AI Studio endpoint
                    payload = {
                        "contents": [{"parts": [{"text": system_prompt}]}],
                        "generationConfig": {"temperature": 0.25, "maxOutputTokens": 4096}
                    }

                    for model_id in GEMINI_TEXT_MODELS:
                        url = f"https://generativelanguage.googleapis.com/v1beta/models/{model_id}:generateContent?key={key}"
                        try:
                            resp = requests.post(url, headers={"Content-Type": "application/json"}, json=payload, proxies=req_proxies, timeout=25)
                            if resp.status_code == 200:
                                data = resp.json()
                                raw_out = data["candidates"][0]["content"]["parts"][0]["text"]
                                for r_line in raw_out.split("\n"):
                                    r_line = r_line.strip()
                                    m = re.match(r"^\[?(\d+)\]?[\s.:\-]+(.+)$", r_line)
                                    if m:
                                        s_id = int(m.group(1))
                                        km_t = clean_translated_text(m.group(2).strip())
                                        if km_t and contains_khmer(km_t):
                                            matched_seg = next((s for s in batch if s["id"] == s_id), None)
                                            if matched_seg:
                                                km_t = enhance_khmer_drama_translation(matched_seg["text"], km_t)
                                                cache[matched_seg["text"].strip()] = (km_t, "Gemini AI")
                                break
                            elif resp.status_code == 429:
                                time.sleep(1.0)
                        except Exception as g_err:
                            print(f"[Gemini] {model_id} error: {g_err}", file=sys.stderr)

        google = None
        try:
            from deep_translator import GoogleTranslator
            google = GoogleTranslator(source="auto", target="km", proxies=proxies if proxies else None)
        except Exception as e:
            print(f"[Translation] GoogleTranslator unavailable: {e}", file=sys.stderr)

        mymemory = None
        mymemory_src = mymemory_language_code(source_language)
        try:
            from deep_translator import MyMemoryTranslator
            if mymemory_src:
                mymemory = MyMemoryTranslator(source=mymemory_src, target="km-KH", proxies=proxies if proxies else None)
        except Exception as e:
            print(f"[Translation] MyMemoryTranslator unavailable: {e}", file=sys.stderr)

        def google_direct(text: str) -> str:
            req_proxies = proxies if proxies else None
            for domain in ("translate.googleapis.com", "translate.google.com"):
                try:
                    url = f"https://{domain}/translate_a/single?client=gtx&sl=auto&tl=km&dt=t&q=" + urllib.parse.quote(text)
                    resp = requests.get(url, headers={"User-Agent": "Mozilla/5.0"}, proxies=req_proxies, timeout=12)
                    if resp.status_code == 429:
                        raise RuntimeError("Google rate limit (HTTP 429)")
                    if resp.status_code == 200:
                        payload = resp.json()
                        result = "".join(part[0] for part in payload[0] if part and part[0])
                        if result and result.strip() and contains_khmer(result):
                            return result.strip()
                except RuntimeError:
                    raise
                except Exception:
                    continue
            return ""

        def mymemory_direct(text: str) -> str:
            langpair = urllib.parse.quote(f"{mymemory_src}|km-KH")
            url = (
                "https://api.mymemory.translated.net/get?q="
                + urllib.parse.quote(text)
                + f"&langpair={langpair}"
            )
            req_proxies = proxies if proxies else None
            resp = requests.get(url, headers={"User-Agent": "Mozilla/5.0"}, proxies=req_proxies, timeout=15)
            resp.raise_for_status()
            payload = resp.json()
            status = payload.get("responseStatus")
            if str(status) != "200":
                raise RuntimeError(payload.get("responseDetails") or f"MyMemory error {status}")
            return (payload.get("responseData") or {}).get("translatedText") or ""

        def ollama_direct(text: str) -> str:
            prompt = (
                "Translate this Chinese text into natural, spoken Khmer (Cambodian). "
                "Output ONLY the Khmer translation, with no pinyin, no quotes, no explanations.\n\n"
                f"Chinese: {text}"
            )
            resp = requests.post(
                "http://localhost:11434/api/generate",
                json={"model": ollama_model, "prompt": prompt, "stream": False},
                timeout=30,
            )
            resp.raise_for_status()
            return (resp.json() or {}).get("response") or ""

        def translate_text(text: str):
            """Returns (khmer_text, provider_name_or_None)."""
            nonlocal google_disabled
            clean = text.strip()
            if not clean:
                return "", None
            if clean in cache:
                return cache[clean]

            # Fast match: authentic Chinese drama exact phrases & shouts
            clean_lookup = re.sub(r"[\s!?,.。！？，]+$", "", clean).strip()
            if clean_lookup in DRAMA_EXACT_MAP:
                out = DRAMA_EXACT_MAP[clean_lookup]
                cache[clean] = (out, "Drama Lexicon")
                return cache[clean]

            # 1. Google via deep-translator
            if google and not google_disabled:
                try:
                    out = clean_translated_text(google.translate(clean))
                    if out and contains_khmer(out):
                        out = enhance_khmer_drama_translation(clean, out)
                        cache[clean] = (out, "Google")
                        return cache[clean]
                except Exception as e:
                    if "429" in str(e) or "TooManyRequests" in type(e).__name__:
                        google_disabled = True
                        print("[Translation] Google rate limited; switching to MyMemory.", file=sys.stderr)

            # 2. MyMemory (library, then direct API)
            if mymemory_src:
                for attempt in range(2):
                    try:
                        if mymemory and attempt == 0:
                            out = mymemory.translate(clean)
                        else:
                            out = mymemory_direct(clean)
                        out = clean_translated_text(out)
                        if out and contains_khmer(out):
                            out = enhance_khmer_drama_translation(clean, out)
                            cache[clean] = (out, "MyMemory")
                            return cache[clean]
                    except Exception:
                        time.sleep(0.6)

            # 3. Direct Google endpoint as a last resort
            try:
                out = clean_translated_text(google_direct(clean))
                if out:
                    out = enhance_khmer_drama_translation(clean, out)
                    cache[clean] = (out, "Google GTX")
                    return cache[clean]
            except Exception:
                pass

            # 4. Local Ollama model - final fallback, used only when every network
            # translator above has failed (e.g. fully offline). Quality is not
            # guaranteed for Khmer with small local models.
            try:
                out = clean_translated_text(ollama_direct(clean))
                if out and contains_khmer(out):
                    out = enhance_khmer_drama_translation(clean, out)
                    cache[clean] = (out, "Ollama")
                    return cache[clean]
            except Exception:
                pass

            return clean, None

        for idx, seg in enumerate(segments):
            if self._is_aborted:
                raise InterruptedError("Cancelled by user")

            original_text = seg["text"]
            khmer_text, provider = translate_text(original_text)
            khmer_text = enhance_khmer_drama_translation(original_text, khmer_text)
            seg["km_text"] = khmer_text

            if provider:
                counts[provider] += 1
            else:
                untranslated += 1

            pct = 42.0 + ((idx + 1) / total) * 18.0  # Spans 42% - 60%
            time_tag = f"[{format_timestamp(seg['start'])} -> {format_timestamp(seg['end'])}]"
            self._emit_progress(
                stage=4,
                stage_name="Translation",
                progress=pct,
                message=f"Translated {idx+1} of {total} lines",
                log_level="TRANSLATE" if provider else "WARN",
                log_text=f"{time_tag} [{provider or 'UNTRANSLATED'}] Original: {original_text}",
                khmer_text=khmer_text if provider else None,
                segment=seg,
                segment_status="translated" if provider else "untranslated"
            )
            # Be gentle with public endpoints to avoid rate limiting.
            time.sleep(0.5 if provider == "MyMemory" else 0.7)

        summary = ", ".join(f"{name}: {count}" for name, count in counts.items() if count)
        if untranslated:
            self._emit_progress(
                stage=4,
                stage_name="Translation",
                progress=60.0,
                message=f"Translation finished. {untranslated} of {total} lines could not be translated.",
                log_level="WARN",
                log_text=(
                    f"Could not translate {untranslated}/{total} segments "
                    f"({summary or 'no provider succeeded'}). Those segments will be skipped in the voiceover."
                )
            )
        else:
            self._emit_progress(
                stage=4,
                stage_name="Translation",
                progress=60.0,
                message=f"All {total} lines translated to Khmer.",
                log_level="SUCCESS",
                log_text=f"All {total} dialogue segments translated to Khmer ({summary})."
            )
        return segments

    def _pause(self, seconds: float):
        """Sleeps, but stops right away if the user cancels."""
        end = time.time() + seconds
        while time.time() < end:
            if self._is_aborted:
                raise InterruptedError("Cancelled by user")
            time.sleep(0.2)

    def _synthesize_natural_voice(self, text: str, voice: str, api_key: str, models: list,
                                  proxies: dict, out_path: str):
        """
        Saves one spoken passage as WAV using Gemini TTS. Models that reach their
        daily limit are removed from `models`.
        """
        import base64
        import requests

        body = {
            "contents": [{
                "role": "user",
                "parts": [{
                    "text": text,
                    "speechMetadata": {"style": "natural, emotional movie dialogue"}
                }]
            }],
            "generationConfig": {
                "responseModalities": ["AUDIO"],
                "speechConfig": {"voiceConfig": {"voice": GEMINI_VOICES.get(voice, "Algieba")}}
            }
        }
        last_error = "no audio returned"
        for _ in range(6):
            if not models:
                raise NaturalVoiceUnavailable("daily limit reached")
            try:
                resp = requests.post(
                    f"https://generativelanguage.googleapis.com/v1beta/models/{models[0]}:generateContent",
                    headers={"x-goog-api-key": api_key}, json=body, proxies=proxies or None, timeout=120
                )
            except requests.RequestException as e:
                last_error = type(e).__name__
                self._pause(3)
                continue

            if resp.status_code == 200:
                for candidate in resp.json().get("candidates", []):
                    for part in candidate.get("content", {}).get("parts", []):
                        audio = part.get("inlineData", {}).get("data")
                        if audio:
                            with open(out_path, "wb") as f:
                                f.write(base64.b64decode(audio))
                            return
                self._pause(GEMINI_REQUEST_GAP_SEC)
                continue

            last_error = f"HTTP {resp.status_code}: {resp.text[:200]}"
            if resp.status_code in (401, 403) or "API_KEY_INVALID" in resp.text:
                raise NaturalVoiceUnavailable("Google did not accept the API key")
            if resp.status_code == 404 or (resp.status_code == 429 and "PerDay" in resp.text):
                models.pop(0)
            elif resp.status_code == 400:
                break  # this text was refused; retrying will not help
            else:
                self._pause(20 if resp.status_code == 429 else 3)
        raise RuntimeError(last_error)

    def _stage_5_synthesize_voiceover(self, segments: list, voice: str, rate: str,
                                      total_duration: float, stem_dir: str, proxy_url: str = "",
                                      audio_delay_ms: float = 250.0,
                                      vocal_enhancer: str = "studio_human",
                                      gemini_api_key: str = "") -> str:
        """
        Synthesizes Khmer speech with the Gemini natural voice when `gemini_api_key`
        is given (falling back to edge-tts if it stops working), otherwise edge-tts with
        SSML natural breathing and studio vocal mastering (human chest warmth EQ,
        de-essing, broadcast dynamic compression & acoustic room presence).
        """
        self._emit_progress(
            stage=5,
            stage_name="Voiceover Synthesis",
            progress=62.0,
            message="Making the Khmer voice...",
            log_level="INFO",
            log_text=(
                f"Connecting to {'Gemini natural voice' if gemini_api_key else 'Microsoft Edge TTS'} "
                f"({voice}, rate={rate}, enhancer={vocal_enhancer}, delay=+{audio_delay_ms:.0f}ms)..."
            )
        )

        import edge_tts
        global np
        if np is None:
            import numpy as np

        proxies = get_configured_proxies(proxy_url)
        edge_proxy = (proxies.get("https") or proxies.get("http")) if proxies else None

        tts_dir = os.path.join(stem_dir, "tts_chunks")
        os.makedirs(tts_dir, exist_ok=True)

        sample_rate = 48000
        audio_delay_sec = max(0.0, float(audio_delay_ms) / 1000.0)
        total_samples = max(int((total_duration + audio_delay_sec) * sample_rate) + (sample_rate * 2), sample_rate * 5)
        # Create blank 2-channel 16-bit PCM master track
        master_audio = np.zeros((total_samples, 2), dtype=np.int16)

        total_segs = len(segments)
        self._voice_note = ""
        natural_models = list(GEMINI_TTS_MODELS) if gemini_api_key else []
        groups = group_lines_for_speech(segments) if gemini_api_key else [[s] for s in segments]
        rate_factor = 1.0 + float(rate.strip("%")) / 100.0
        lines_done = 0
        standard_voice_lines = 0
        last_natural_request = 0.0

        # Human Vocal Studio Mastering Chain Configuration
        pitch_val = "+0Hz"
        vocal_filters = []
        if vocal_enhancer == "studio_human":
            pitch_val = "-1Hz"
            vocal_filters = [
                "highpass=f=75",
                "equalizer=f=200:t=q:w=1.2:g=3.5",
                "equalizer=f=3300:t=q:w=1.5:g=2.5",
                "equalizer=f=7200:t=q:w=2.0:g=-2.5",
                "acompressor=threshold=-16dB:ratio=3.0:attack=10:release=60"
            ]
        elif vocal_enhancer == "dramatic_movie":
            pitch_val = "-3Hz"  # Deeper cinematic authority
            vocal_filters = [
                "highpass=f=70",
                "equalizer=f=180:t=q:w=1.2:g=4.5",
                "equalizer=f=3500:t=q:w=1.5:g=3.0",
                "equalizer=f=7500:t=q:w=2.0:g=-2.0",
                "acompressor=threshold=-18dB:ratio=3.5:attack=8:release=50",
                "aecho=0.8:0.88:25:0.12"
            ]
        elif vocal_enhancer == "warm_storyteller":
            pitch_val = "+0Hz"
            vocal_filters = [
                "highpass=f=85",
                "equalizer=f=240:t=q:w=1.4:g=3.0",
                "equalizer=f=3000:t=q:w=1.5:g=2.0",
                "lowpass=f=9500",
                "acompressor=threshold=-20dB:ratio=2.5:attack=15:release=80"
            ]

        def _humanize_khmer_script(text: str) -> str:
            # Gives each sentence its own breath by spacing sentence boundaries.
            # Never add commas: Edge TTS's Khmer voice returns no audio for text
            # like "បងប្រុស! ," (a comma after ! ? ។), so those lines failed.
            t = re.sub(r'([។!?])\s*(?=\S)', r'\1 ', text.strip())
            t = re.sub(r'\s{2,}', ' ', t)
            return t.strip()

        for group in groups:
            if self._is_aborted:
                raise InterruptedError("Cancelled by user")

            seg = group[0]
            lines_done += len(group)
            idx = lines_done - 1
            km_text = " ".join(s.get("km_text", "").strip() for s in group).strip()
            if not km_text:
                continue

            # Never feed non-Khmer text to a Khmer neural voice: edge-tts returns
            # "NoAudioReceived" and the segment would be silently dropped.
            if not contains_khmer(km_text):
                self._emit_progress(
                    stage=5,
                    stage_name="Voiceover Synthesis",
                    progress=62.0 + ((idx + 1) / max(1, total_segs)) * 22.0,
                    message=f"Skipped line {idx+1}: no translation.",
                    log_level="WARN",
                    log_text=f"Segment {idx+1} has no Khmer text; skipping TTS: '{km_text[:30]}...'",
                    segment=seg,
                    segment_status="untranslated"
                )
                continue

            speech_path = os.path.join(tts_dir, f"seg_{idx:04d}.mp3")
            wav_path = os.path.join(tts_dir, f"seg_{idx:04d}.wav")

            speech_input = _humanize_khmer_script(km_text) if vocal_enhancer != "raw" else km_text

            # Asynchronously synthesize mp3 via edge-tts with automatic retry
            async def _synthesize(text: str):
                communicate = edge_tts.Communicate(
                    text, voice=voice, rate=rate, pitch=pitch_val, proxy=edge_proxy
                )
                await communicate.save(speech_path)

            success = False
            last_error = None
            is_natural = False
            if natural_models:
                natural_path = os.path.join(tts_dir, f"seg_{idx:04d}_natural.wav")
                try:
                    self._pause(last_natural_request + GEMINI_REQUEST_GAP_SEC - time.time())
                    last_natural_request = time.time()
                    self._synthesize_natural_voice(
                        km_text, voice, gemini_api_key, natural_models, proxies, natural_path
                    )
                    speech_path = natural_path
                    success = is_natural = True
                except InterruptedError:
                    raise
                except Exception as e:
                    if isinstance(e, NaturalVoiceUnavailable):
                        natural_models = []
                        self._voice_note = str(e)
                    self._emit_progress(
                        stage=5,
                        stage_name="Voiceover Synthesis",
                        progress=62.0 + (lines_done / total_segs) * 22.0,
                        message=f"Using the standard voice for line {idx+1}.",
                        log_level="WARN",
                        log_text=f"Natural voice failed ({e}). Using the standard voice instead."
                    )
            if gemini_api_key and not is_natural:
                standard_voice_lines += len(group)

            # Edge TTS sometimes returns "NoAudioReceived" at random or when it is
            # throttling: retry with growing waits, and from the 3rd try send the
            # plain translated text in case the prepared version was refused.
            for attempt in range(0 if success else 5):
                text_to_speak = speech_input if attempt < 2 else km_text
                try:
                    if os.path.isfile(speech_path):
                        os.remove(speech_path)
                    asyncio.run(_synthesize(text_to_speak))
                    if os.path.isfile(speech_path) and os.path.getsize(speech_path) > 0:
                        success = True
                        break
                except InterruptedError:
                    raise
                except Exception as e:
                    last_error = e
                if attempt < 4:
                    self._pause(1.5 * (attempt + 1))

            pct = 62.0 + ((idx + 1) / total_segs) * 22.0  # Spans 62% - 84%

            if not success:
                error_detail = f" ({type(last_error).__name__}: {last_error})" if last_error else ""
                for line in group:
                    self._emit_progress(
                        stage=5,
                        stage_name="Voiceover Synthesis",
                        progress=pct,
                        message=f"Could not make the voice for line {line['id']+1}.",
                        log_level="WARN",
                        log_text=f"TTS failed for '{line['km_text'][:30]}...'{error_detail}",
                        segment=line,
                        segment_status="voice_failed"
                    )
                continue

            # Calculate duration matching: stretch or compress Khmer TTS audio to match the original actor's speech duration
            target_dur = max(0.5, float(group[-1].get("end", 0.0)) - float(seg.get("start", 0.0)))
            tts_dur = get_media_duration(speech_path, self._ffmpeg_path)

            all_filters = []
            if is_natural and rate_factor != 1.0:
                # edge-tts applies the Dub Speed itself; the natural voice needs it here
                all_filters.append(f"atempo={rate_factor:.3f}")
                tts_dur /= rate_factor
            if tts_dur > 0:
                speed_ratio = tts_dur / target_dur
                # Clamp to natural human speech bounds (0.85x to 1.35x) so audio sounds completely natural
                if speed_ratio > 1.08:
                    atempo = min(1.35, speed_ratio)
                    all_filters.append(f"atempo={atempo:.3f}")
                elif speed_ratio < 0.92:
                    atempo = max(0.88, speed_ratio)
                    all_filters.append(f"atempo={atempo:.3f}")

            # "Studio Human" only warms up the robotic standard voice
            if vocal_filters and not (is_natural and vocal_enhancer == "studio_human"):
                all_filters.extend(vocal_filters)

            filter_args = ["-filter:a", ",".join(all_filters)] if all_filters else []

            # Convert segment mp3 to 48kHz stereo WAV with dynamic duration matching + vocal mastering
            convert_cmd = [
                self._ffmpeg_path, "-y",
                "-i", speech_path,
                *filter_args,
                "-ar", str(sample_rate),
                "-ac", "2",
                "-acodec", "pcm_s16le",
                wav_path
            ]
            subprocess.run(convert_cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=True)

            # Read segment WAV samples
            with wave.open(wav_path, "rb") as wf:
                n_frames = wf.getnframes()
                raw_bytes = wf.readframes(n_frames)
                seg_samples = np.frombuffer(raw_bytes, dtype=np.int16).reshape(-1, 2)

            # Ensure master_audio has enough capacity for this segment
            start_sample = max(0, int((seg["start"] + audio_delay_sec) * sample_rate))
            end_sample = start_sample + len(seg_samples)
            if end_sample > len(master_audio):
                extension = np.zeros((end_sample - len(master_audio) + sample_rate, 2), dtype=np.int16)
                master_audio = np.vstack((master_audio, extension))

            paste_len = len(seg_samples)
            if paste_len > 0:
                # Additive mixing with clipping bounds
                mixed = (master_audio[start_sample:end_sample].astype(np.int32) +
                         seg_samples.astype(np.int32))
                master_audio[start_sample:end_sample] = np.clip(mixed, -32768, 32767).astype(np.int16)

            for line in group:
                self._emit_progress(
                    stage=5,
                    stage_name="Voiceover Synthesis",
                    progress=pct,
                    message=f"Made voice for {lines_done} of {total_segs} lines",
                    log_level="INFO",
                    log_text=f"Rendered voice segment {line['id']+1}: {line['km_text'][:40]}...",
                    segment=line,
                    segment_status="voiced"
                )

        if standard_voice_lines:
            reason = f" ({self._voice_note})" if self._voice_note else ""
            self._voice_note = f"{standard_voice_lines} of {total_segs} lines use the standard voice{reason}."

        # Export aligned master WAV
        master_wav_path = os.path.join(stem_dir, "dubbed_voiceover_aligned.wav")
        with wave.open(master_wav_path, "wb") as wf:
            wf.setnchannels(2)
            wf.setsampwidth(2)
            wf.setframerate(sample_rate)
            wf.writeframes(master_audio.tobytes())

        self._emit_progress(
            stage=5,
            stage_name="Voiceover Synthesis",
            progress=85.0,
            message="Khmer voice is ready.",
            log_level="SUCCESS",
            log_text=f"Master voice track created: {os.path.basename(master_wav_path)}"
        )
        return master_wav_path

    def _stage_6_remux(self, source_video_path: str, voiceover_wav: str,
                       title: str, voice_name: str, remux_mode: str) -> tuple:
        """
        Remuxes Khmer voiceover audio with the original video using ffmpeg.
        Supports both full audio replacement and studio background audio ducking.
        """
        self._emit_progress(
            stage=6,
            stage_name="Audio-Video Remux",
            progress=87.0,
            message="Putting the voice into the video...",
            log_level="INFO",
            log_text="Running ffmpeg remux pipeline..."
        )

        safe_title = sanitize_filename(title)
        voice_short = "Piseth" if "Piseth" in voice_name else "Sreymom"
        output_filename = f"{safe_title}_SomraiyLG_{voice_short}_{int(time.time())}.mp4"
        final_output_path = os.path.join(OUTPUT_DIR, output_filename)

        # Probe the source video codec. Widely-playable codecs (H.264/HEVC) can be
        # stream-copied for speed; anything else (e.g. AV1, which QuickTime and many
        # other players can't decode) must be transcoded to H.264 or the exported
        # file will open with a black/unplayable video track.
        probe = subprocess.run(
            [self._ffmpeg_path, "-i", source_video_path],
            stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True
        )
        codec_match = re.search(r"Video:\s*([a-zA-Z0-9_]+)", probe.stderr or "")
        source_codec = codec_match.group(1).lower() if codec_match else ""

        if source_codec in ("h264", "avc", "avc1"):
            video_codec_args = ["-c:v", "copy"]
        elif source_codec in ("hevc", "h265"):
            video_codec_args = ["-c:v", "copy", "-tag:v", "hvc1"]
        else:
            video_codec_args = ["-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p"]
            self._emit_progress(
                stage=6,
                stage_name="Audio-Video Remux",
                progress=88.0,
                message="Converting the video. This can take a while...",
                log_level="INFO",
                log_text=f"Source video codec '{source_codec or 'unknown'}' is not widely supported on Mac/QuickTime; re-encoding to standard H.264."
            )

        if remux_mode == "duck":
            # Studio ducking: keep 15% original audio under full Khmer voice
            cmd = [
                self._ffmpeg_path, "-y",
                "-i", source_video_path,
                "-i", voiceover_wav,
                "-filter_complex",
                "[0:a]volume=0.15[bg];[1:a]volume=1.0[voice];[bg][voice]amix=inputs=2:duration=first[aout]",
                "-map", "0:v",
                "-map", "[aout]",
                *video_codec_args,
                "-c:a", "aac",
                "-b:a", "192k",
                "-movflags", "+faststart",
                "-shortest",
                final_output_path
            ]
        else:
            # Default per spec: pure replacement (-c:v copy -c:a aac -shortest)
            cmd = [
                self._ffmpeg_path, "-y",
                "-i", source_video_path,
                "-i", voiceover_wav,
                "-map", "0:v:0",
                "-map", "1:a:0",
                *video_codec_args,
                "-c:a", "aac",
                "-b:a", "192k",
                "-movflags", "+faststart",
                "-shortest",
                final_output_path
            ]

        rc, _stdout, stderr = self._run_abortable_subprocess(cmd)
        # If duck mode failed (e.g. source has no audio stream), fallback to direct voice replacement
        if rc != 0 and remux_mode == "duck":
            self._emit_progress(
                stage=6,
                stage_name="Audio-Video Remux",
                progress=92.0,
                message="Could not keep the original sound. Using only the Khmer voice...",
                log_level="WARN",
                log_text="Background mix not applicable to stream; replacing audio directly."
            )
            cmd = [
                self._ffmpeg_path, "-y",
                "-i", source_video_path,
                "-i", voiceover_wav,
                "-map", "0:v:0",
                "-map", "1:a:0",
                *video_codec_args,
                "-c:a", "aac",
                "-b:a", "192k",
                "-shortest",
                final_output_path
            ]
            rc, _stdout, stderr = self._run_abortable_subprocess(cmd)

        if rc != 0 or not os.path.isfile(final_output_path):
            raise RuntimeError(f"FFmpeg remuxing failed:\n{stderr}")

        file_size_mb = os.path.getsize(final_output_path) / (1024 * 1024)

        self._emit_progress(
            stage=6,
            stage_name="Audio-Video Remux",
            progress=100.0,
            message="Video saved!",
            log_level="SUCCESS",
            log_text=f"Exported finished MP4 ({file_size_mb:.2f} MB): {final_output_path}"
        )
        return final_output_path, file_size_mb


def main():
    """Entrypoint: run the HTTP server (UI + API). Same as `python server.py`."""
    from server import run_server
    run_server()


if __name__ == "__main__":
    main()
