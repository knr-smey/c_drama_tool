# SOMRAIY LG - headless web server image (UI + dubbing engine)

# ---- Stage 1: build the Next.js UI into a static site (out/) ----
FROM node:20-slim AS ui
WORKDIR /ui
COPY package.json package-lock.json ./
# Electron is only needed for the desktop app, not the web build
ENV ELECTRON_SKIP_BINARY_DOWNLOAD=1
RUN npm ci
COPY next.config.js postcss.config.js tailwind.config.js jsconfig.json ./
COPY app ./app
COPY components ./components
COPY lib ./lib
RUN npm run build

# ---- Stage 2: Python engine + Flask server ----
FROM python:3.11-slim

ENV PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    HF_HUB_DISABLE_SYMLINKS_WARNING=1 \
    SOMRAIYLG_HOST=0.0.0.0 \
    SOMRAIYLG_PORT=8080

# ffmpeg for media processing, libgomp1 for ctranslate2 (faster-whisper)
RUN apt-get update \
    && apt-get install -y --no-install-recommends ffmpeg libgomp1 \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY requirements.txt ./
RUN python -m pip install --upgrade pip \
    && python -m pip install -r requirements.txt

COPY app.py server.py ./
COPY --from=ui /ui/out ./out

RUN mkdir -p /app/output/stems /app/output/uploads

EXPOSE 8080
VOLUME ["/app/output"]

# ffmpeg is on PATH inside the image; whisper models download to the HF cache
CMD ["python", "server.py"]
