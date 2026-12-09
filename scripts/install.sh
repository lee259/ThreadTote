#!/usr/bin/env sh
set -eu

REPO="lee259/ThreadTote"
INSTALL_DIR="${THREADTOTE_INSTALL_DIR:-$HOME/.local/bin}"

say() {
  printf '%s\n' "$*"
}

err() {
  printf 'error: %s\n' "$*" >&2
  exit 1
}

need_cmd() {
  command -v "$1" >/dev/null 2>&1 || err "Required command not found: $1"
}

detect_target() {
  os="$(uname -s)"
  arch="$(uname -m)"
  case "$os" in
    Darwin)
      case "$arch" in
        arm64|aarch64) printf 'macos-arm64' ;;
        *) err "Unsupported macOS architecture: $arch (prebuilt macOS CLI currently supports Apple Silicon arm64; build from source on Intel)." ;;
      esac
      ;;
    Linux)
      case "$arch" in
        x86_64|amd64) printf 'linux-x64' ;;
        *) err "Unsupported Linux architecture: $arch (prebuilt Linux CLI currently supports x86_64; build from source on $arch)." ;;
      esac
      ;;
    *)
      err "Unsupported OS: $os. On Windows, run install.ps1 in PowerShell."
      ;;
  esac
}

resolve_version() {
  if [ -n "${THREADTOTE_VERSION:-}" ]; then
    printf '%s' "${THREADTOTE_VERSION#v}"
    return
  fi

  # Read version from releases/latest/download/latest.json (avoids GitHub API rate limits).
  latest_json="$(curl -fsSL "https://github.com/${REPO}/releases/latest/download/latest.json" 2>/dev/null || true)"
  version="$(printf '%s' "$latest_json" | sed -n 's/.*"version"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -n 1)"
  if [ -n "$version" ]; then
    printf '%s' "${version#v}"
    return
  fi

  # Fallback: follow /releases/latest redirect.
  tag_url="$(curl -fsSLI -o /dev/null -w '%{url_effective}' "https://github.com/${REPO}/releases/latest")"
  tag="${tag_url##*/}"
  [ -n "$tag" ] && [ "$tag" != "latest" ] || err "Could not determine the latest ThreadTote release version."
  printf '%s' "${tag#v}"
}

verify_sha256() {
  file_path="$1"
  expected="$2"
  if command -v sha256sum >/dev/null 2>&1; then
    actual="$(sha256sum "$file_path" | awk '{print $1}')"
  elif command -v shasum >/dev/null 2>&1; then
    actual="$(shasum -a 256 "$file_path" | awk '{print $1}')"
  else
    say "Warning: neither sha256sum nor shasum found; skipping checksum verification."
    return 0
  fi
  [ "$actual" = "$expected" ] || err "SHA-256 mismatch for $(basename "$file_path") (expected $expected, got $actual)."
}

main() {
  need_cmd curl
  need_cmd tar

  target="$(detect_target)"
  version="$(resolve_version)"
  asset="threadtote-${version}-${target}.tar.gz"
  base_url="https://github.com/${REPO}/releases/download/v${version}"

  tmp_dir="$(mktemp -d)"
  trap 'rm -rf "$tmp_dir"' EXIT INT TERM

  say "Installing ThreadTote CLI v${version} (${target})..."
  curl -fsSL "${base_url}/${asset}" -o "${tmp_dir}/${asset}"

  if curl -fsSL "${base_url}/SHA256SUMS" -o "${tmp_dir}/SHA256SUMS" 2>/dev/null; then
    expected="$(awk -v name="$asset" '$2 == name { print $1; exit }' "${tmp_dir}/SHA256SUMS")"
    if [ -n "$expected" ]; then
      verify_sha256 "${tmp_dir}/${asset}" "$expected"
    fi
  fi

  tar -xzf "${tmp_dir}/${asset}" -C "$tmp_dir"
  [ -f "${tmp_dir}/threadtote" ] || err "Archive did not contain the threadtote binary."

  mkdir -p "$INSTALL_DIR"
  cp "${tmp_dir}/threadtote" "${INSTALL_DIR}/threadtote.tmp"
  chmod +x "${tmp_dir}/threadtote" "${INSTALL_DIR}/threadtote.tmp"
  mv -f "${INSTALL_DIR}/threadtote.tmp" "${INSTALL_DIR}/threadtote"

  say "Installed to ${INSTALL_DIR}/threadtote"
  "${INSTALL_DIR}/threadtote" --version || true

  case ":${PATH}:" in
    *":${INSTALL_DIR}:"*) ;;
    *)
      say ""
      say "Add ${INSTALL_DIR} to your PATH to run 'threadtote' from anywhere:"
      say "  export PATH=\"${INSTALL_DIR}:\$PATH\""
      ;;
  esac
}

main "$@"
