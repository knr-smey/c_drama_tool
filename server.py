#!/usr/bin/env python3
"""
SOMRAIY LG - HTTP server (UI + API).

Serves the built Next.js UI (out/, from `npm run build`) and the /api endpoints
that drive the dubbing pipeline. Used by the Electron desktop app, by Docker and
by any browser. Progress events are streamed with Server-Sent Events (SSE).
During `npm run dev`, Next.js serves the UI on :3000 and proxies /api here.
"""

import json
import mimetypes
import os
import queue
import time
import urllib.parse

from flask import Flask, Response, jsonify, request, send_file, send_from_directory
from werkzeug.utils import secure_filename

from app import OUTPUT_DIR, UI_DIR, DubbingAPI

HOST = os.environ.get("SOMRAIYLG_HOST", "0.0.0.0")
PORT = int(os.environ.get("SOMRAIYLG_PORT", "8080"))

UPLOAD_DIR = os.path.join(OUTPUT_DIR, "uploads")
os.makedirs(UPLOAD_DIR, exist_ok=True)

COOKIES_DIR = os.path.join(OUTPUT_DIR, ".cookies")
os.makedirs(COOKIES_DIR, exist_ok=True)

app = Flask(__name__, static_folder=None)
app.config["MAX_CONTENT_LENGTH"] = 4 * 1024 * 1024 * 1024  # 4 GB uploads

api = DubbingAPI()
_event_queue: "queue.Queue" = queue.Queue()


def _event_sink(event_name: str, data: dict):
    """Forward pipeline events to connected browsers, adding download links."""
    payload = data
    if event_name == "onJobComplete":
        payload = dict(data)

        def _download_url(path: str) -> str:
            if not path or not os.path.isfile(path):
                return ""
            if os.path.dirname(os.path.abspath(path)) != os.path.abspath(OUTPUT_DIR):
                return ""
            return "/api/download/" + urllib.parse.quote(os.path.basename(path))

        outputs = data.get("outputs")
        if isinstance(outputs, list) and outputs:
            enriched = []
            for item in outputs:
                entry = dict(item)
                url = _download_url(entry.get("output_path", ""))
                if url:
                    entry["download_url"] = url
                enriched.append(entry)
            payload["outputs"] = enriched
            payload["download_url"] = enriched[0].get("download_url", "")
        else:
            url = _download_url(data.get("output_path", ""))
            if url:
                payload["download_url"] = url
    _event_queue.put((event_name, payload))


api._set_event_sink(_event_sink)


@app.get("/")
@app.get("/<path:path>")
def ui(path: str = ""):
    """Serve the static Next.js export; /api/* routes are matched first."""
    if not os.path.isfile(os.path.join(UI_DIR, "index.html")):
        return Response(
            "UI build not found. Run `npm run build` to create out/, "
            "or use `npm run dev` and open http://localhost:3000.",
            status=503,
            mimetype="text/plain",
        )
    if path.startswith("api/"):
        return jsonify({"error": "Not found"}), 404
    for candidate in (path, f"{path}.html", os.path.join(path, "index.html")):
        if candidate and os.path.isfile(os.path.join(UI_DIR, candidate)):
            return send_from_directory(UI_DIR, candidate)
    return send_from_directory(UI_DIR, "index.html")


@app.get("/api/health")
def health():
    return jsonify(
        {
            "status": "ok",
            "mode": "web",
            "output_dir": OUTPUT_DIR,
            "ffmpeg": api._ffmpeg_path,
        }
    )


@app.get("/api/status")
def status():
    return jsonify(api.get_status())


@app.post("/api/start_pipeline")
def start_pipeline():
    options = request.get_json(silent=True) or {}
    return jsonify(api.start_pipeline(options))


@app.post("/api/prepare_source")
def prepare_source():
    options = request.get_json(silent=True) or {}
    return jsonify(api.prepare_source(options))


@app.post("/api/split_episodes")
def split_episodes():
    data = request.get_json(silent=True) or {}
    return jsonify(api.split_source_into_episodes(
        data.get("source_path", ""),
        data.get("title", ""),
        data.get("item_dir", ""),
        data.get("min_minutes", 5),
        data.get("max_minutes", 12),
    ))


@app.get("/api/episode_library")
def episode_library():
    return jsonify(api.list_episode_library())


@app.post("/api/cancel_pipeline")
def cancel_pipeline():
    # Log who asked, to tell a real Cancel click from anything unexpected
    print(
        f"[Cancel] /api/cancel_pipeline called from {request.remote_addr} "
        f"referer={request.headers.get('Referer', '-')} "
        f"agent={request.headers.get('User-Agent', '-')[:80]}",
        flush=True,
    )
    return jsonify(api.cancel_pipeline())


@app.post("/api/search_movies")
def search_movies():
    data = request.get_json(silent=True) or {}
    query = data.get("query", "")
    limit = data.get("limit", 12)
    proxy = data.get("proxy", "")
    offset = data.get("offset", 0)
    continuation = data.get("continuation", "")
    cookies_file = data.get("cookies_file", "")
    return jsonify(api.search_movies(
        query, limit, proxy, offset, continuation=continuation, cookies_file=cookies_file
    ))


@app.get("/api/list_library")
def list_library():
    res = api.list_library()
    for item in res.get("items", []):
        item["download_url"] = "/api/download/" + urllib.parse.quote(item["filename"])
    return jsonify(res)


@app.post("/api/open_output_folder")
def open_output_folder():
    return jsonify(
        {
            "success": True,
            "web": True,
            "path": OUTPUT_DIR,
            "message": "Output is stored in the container at /app/output "
            "(mounted to ./output on your host).",
        }
    )


@app.post("/api/open_video")
def open_video():
    data = request.get_json(silent=True) or {}
    path = data.get("file_path") or data.get("path") or ""
    if path and os.path.isfile(path):
        return jsonify(
            {
                "success": True,
                "web": True,
                "download_url": "/api/download/"
                + urllib.parse.quote(os.path.basename(path)),
            }
        )
    return jsonify({"error": "File does not exist"}), 404


@app.post("/api/reveal_in_folder")
def reveal_in_folder():
    return open_output_folder()


@app.post("/api/upload")
def upload():
    if "file" not in request.files:
        return jsonify({"error": "No file part in request"}), 400
    upload_file = request.files["file"]
    if not upload_file.filename:
        return jsonify({"error": "Empty filename"}), 400

    safe_name = secure_filename(upload_file.filename) or "upload.mp4"
    dest = os.path.join(UPLOAD_DIR, f"{int(time.time())}_{safe_name}")
    upload_file.save(dest)
    return jsonify({"path": os.path.abspath(dest), "filename": safe_name})


@app.post("/api/upload_cookies")
def upload_cookies():
    """Saves a Netscape cookies.txt uploaded from the browser UI."""
    if "file" not in request.files:
        return jsonify({"error": "No file part in request"}), 400
    upload_file = request.files["file"]
    if not upload_file.filename:
        return jsonify({"error": "Empty filename"}), 400
    if not upload_file.filename.lower().endswith(".txt"):
        return jsonify({"error": "Please choose a Netscape cookies.txt file"}), 400

    dest = os.path.join(COOKIES_DIR, "youtube_cookies.txt")
    upload_file.save(dest)
    return jsonify({"path": os.path.abspath(dest), "filename": upload_file.filename})


@app.post("/api/resolve_preview")
def resolve_preview():
    data = request.get_json(silent=True) or {}
    url = data.get("url", "")
    proxy = data.get("proxy", "")
    cookies_file = data.get("cookies_file", "")
    return jsonify(api.resolve_preview(url, proxy, cookies_file))


@app.get("/api/preview_video")
def preview_video():
    raw_path = (request.args.get("path") or "").strip()
    if not raw_path:
        return jsonify({"error": "Missing path parameter"}), 400
    abs_path = os.path.abspath(raw_path)
    allowed_exts = (".mp4", ".mkv", ".mov", ".webm", ".avi", ".m4v")
    if not os.path.isfile(abs_path) or not abs_path.lower().endswith(allowed_exts):
        return jsonify({"error": "Video file not found"}), 404
    mime_type, _ = mimetypes.guess_type(abs_path)
    if abs_path.lower().endswith(".mkv") and not mime_type:
        mime_type = "video/x-matroska"
    return send_file(abs_path, mimetype=mime_type or "video/mp4", conditional=True)


@app.get("/api/download/<path:filename>")
def download(filename):
    inline = request.args.get("inline") in ("1", "true", "yes")
    return send_from_directory(OUTPUT_DIR, filename, as_attachment=not inline)


@app.get("/api/events")
def events():
    def stream():
        # Flush headers immediately so the browser opens the EventSource stream.
        yield ": connected\n\n"
        while True:
            try:
                event_name, data = _event_queue.get(timeout=20)
            except queue.Empty:
                yield ": keep-alive\n\n"
                continue
            yield f"event: {event_name}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"

    return Response(
        stream(),
        mimetype="text/event-stream",
        headers={
            # no-transform stops the Next.js proxy from gzip-buffering live events
            "Cache-Control": "no-cache, no-transform",
            "X-Accel-Buffering": "no",
            "Connection": "keep-alive",
        },
    )


def run_server():
    print(f"SOMRAIY LG web mode running at http://{HOST}:{PORT}")
    print(f"Output directory: {OUTPUT_DIR}")
    app.run(host=HOST, port=PORT, threaded=True, debug=False)


if __name__ == "__main__":
    run_server()
