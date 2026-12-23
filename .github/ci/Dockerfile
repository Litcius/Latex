# What the Linux jobs need, built on the runner and kept in its Docker cache.
# Changing this file, or a new month, builds it again (in-docker.sh).
FROM node:22-bookworm-slim AS node
FROM ubuntu:24.04
RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
      ca-certificates curl git sudo python3-venv file patchelf xdg-utils zstd xz-utils \
      build-essential pkg-config cmake libssl-dev libdbus-1-dev \
      libwebkit2gtk-4.1-dev libgtk-3-dev librsvg2-dev libayatana-appindicator3-dev \
      latexmk biber lmodern texlive-latex-extra texlive-science texlive-pictures \
      texlive-xetex texlive-luatex texlive-fonts-recommended texlive-bibtex-extra \
      texlive-latex-recommended fonts-nanum \
      webkit2gtk-driver xvfb xauth xdotool dbus gnome-keyring libsecret-tools \
      mingw-w64 nsis p7zip-full \
    && rm -rf /var/lib/apt/lists/*
COPY --from=node /usr/local/bin/node /usr/local/bin/
COPY --from=node /usr/local/lib/node_modules /usr/local/lib/node_modules
RUN ln -s ../lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm \
    && ln -s ../lib/node_modules/npm/bin/npx-cli.js /usr/local/bin/npx
RUN python3 -m venv /opt/uv && /opt/uv/bin/pip install --no-cache-dir uv==0.14.0 \
    && ln -s /opt/uv/bin/uv /usr/local/bin/uv
ENV UV_PYTHON_INSTALL_DIR=/opt/python RUSTUP_HOME=/opt/rustup CARGO_HOME=/opt/cargo CARGO_BUILD_JOBS=3
RUN uv venv --seed --python 3.13 /opt/venv
RUN curl --proto '=https' --tlsv1.2 -fsSL https://sh.rustup.rs \
      | sh -s -- -y --no-modify-path --profile minimal --default-toolchain stable -c clippy -c rustfmt -t x86_64-pc-windows-gnu \
    && /opt/cargo/bin/cargo install tauri-driver --version 2.2.0 --locked \
    && rm -rf /opt/cargo/registry
# The browser itself is fetched by the job, to match the lock file.
RUN npx -y playwright@1.66 install-deps chromium && rm -rf /root/.npm /var/lib/apt/lists/*
# Not root: some tests expect file permissions to hold. sudo is for installing
# the package under test, inside this container only.
RUN useradd -m -u 1001 ci && echo 'ci ALL=(ALL) NOPASSWD:ALL' > /etc/sudoers.d/ci \
    && mkdir /cache /out && chown -R ci:ci /cache /out /opt/venv
USER ci
RUN mkdir -p /home/ci/work/src
WORKDIR /home/ci/work/src
ENV PATH=/opt/venv/bin:/opt/cargo/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin \
    CI=true CARGO_HOME=/cache/cargo CARGO_INCREMENTAL=0 CARGO_PROFILE_DEV_DEBUG=0 \
    npm_config_cache=/cache/npm PIP_CACHE_DIR=/cache/pip XDG_CACHE_HOME=/cache/xdg \
    PLAYWRIGHT_BROWSERS_PATH=/cache/ms-playwright APPIMAGE_EXTRACT_AND_RUN=1
