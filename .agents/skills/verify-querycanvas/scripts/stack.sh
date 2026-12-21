#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../../../.." && pwd)"

CMD="${1:-}"
shift || true

STATE_DIR="/tmp/verify-querycanvas"
OUT_PATH=""
FOREGROUND=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --state-dir)
      STATE_DIR="${2:?Missing value for --state-dir}"
      shift 2
      ;;
    --out)
      OUT_PATH="${2:?Missing value for --out}"
      shift 2
      ;;
    --foreground)
      FOREGROUND=1
      shift
      ;;
    *)
      echo "Unknown option: $1" >&2
      exit 2
      ;;
  esac
done

API_URL="http://127.0.0.1:4100"
WEB_URL="http://localhost:5180"
SERVER_ENTRY="$REPO_ROOT/apps/server/dist/index.js"
VITE_BIN="$REPO_ROOT/apps/web/node_modules/.bin/vite"
SERVER_PID_FILE="$STATE_DIR/server.pid"
WEB_PID_FILE="$STATE_DIR/web.pid"
SERVER_LOG="$STATE_DIR/server.log"
WEB_LOG="$STATE_DIR/web.log"

pid_alive() {
  local pid_file="$1"
  [[ -f "$pid_file" ]] || return 1
  local pid
  pid="$(cat "$pid_file")"
  [[ "$pid" =~ ^[0-9]+$ ]] || return 1
  kill -0 "$pid" 2>/dev/null
}

port_open() {
  local host="$1"
  local port="$2"
  node -e "
    import('node:net').then(({ createConnection }) => {
      const s = createConnection({ host: '$host', port: $port });
      s.setTimeout(500);
      s.on('connect', () => { s.destroy(); process.exit(0); });
      s.on('timeout', () => { s.destroy(); process.exit(1); });
      s.on('error', () => { process.exit(1); });
    });
  "
}

spawn_detached() {
  local log_file="$1"
  local pid_file="$2"
  shift 2
  node -e "
    import('node:child_process').then(async ({ spawn }) => {
      const fs = await import('node:fs');
      const [cwd, logPath, pidPath, cmd, ...args] = process.argv.slice(1);
      const out = fs.openSync(logPath, 'a');
      const child = spawn(cmd, args, {
        cwd,
        detached: true,
        stdio: ['ignore', out, out],
      });
      fs.writeFileSync(pidPath, String(child.pid) + '\n');
      child.unref();
      fs.closeSync(out);
    });
  " "$REPO_ROOT" "$log_file" "$pid_file" "$@"
}

http_get_json() {
  local url="$1"
  node -e "
    fetch('$url', { signal: AbortSignal.timeout(2000) })
      .then(async (res) => {
        const text = await res.text();
        let json = null;
        try { json = JSON.parse(text); } catch {}
        console.log(JSON.stringify({ ok: res.ok, status: res.status, json }));
      })
      .catch((err) => {
        console.log(JSON.stringify({ ok: false, status: 0, error: String(err?.cause?.code || err?.message || err) }));
      });
  "
}

http_status() {
  local url="$1"
  node -e "
    fetch('$url', { signal: AbortSignal.timeout(2000) })
      .then((res) => console.log(res.status))
      .catch(() => console.log(0));
  "
}

stop_pid_file() {
  local pid_file="$1"
  [[ -f "$pid_file" ]] || return 0
  local pid
  pid="$(cat "$pid_file")"
  if [[ "$pid" =~ ^[0-9]+$ ]] && kill -0 "$pid" 2>/dev/null; then
    kill -TERM "$pid" 2>/dev/null || true
    for _ in $(seq 1 25); do
      if ! kill -0 "$pid" 2>/dev/null; then
        break
      fi
      sleep 0.2
    done
    if kill -0 "$pid" 2>/dev/null; then
      kill -KILL "$pid" 2>/dev/null || true
    fi
  fi
  rm -f "$pid_file"
}

cmd_cleanup() {
  stop_pid_file "$WEB_PID_FILE"
  stop_pid_file "$SERVER_PID_FILE"
  rm -rf "$STATE_DIR"
  echo "Cleaned up verification processes and scratch state at $STATE_DIR"
}

cmd_launch() {
  if [[ ! -f "$SERVER_ENTRY" ]]; then
    echo "Missing built server entry: $SERVER_ENTRY" >&2
    echo "Run: pnpm build (or ./node_modules/.bin/tsc -p apps/server/tsconfig.build.json)" >&2
    exit 1
  fi
  if [[ ! -x "$VITE_BIN" ]]; then
    echo "Missing Vite binary: $VITE_BIN" >&2
    echo "Run: pnpm install" >&2
    exit 1
  fi

  if port_open "127.0.0.1" 4100; then
    echo "Port 4100 is already in use. Refusing to double-drive an existing API server." >&2
    echo "Run '$0 doctor --state-dir $STATE_DIR' to inspect, or stop the other server first." >&2
    exit 1
  fi
  if port_open "127.0.0.1" 5180; then
    echo "Port 5180 is already in use. Refusing to double-drive an existing web server." >&2
    echo "Run '$0 doctor --state-dir $STATE_DIR' to inspect, or stop the other server first." >&2
    exit 1
  fi

  mkdir -p "$STATE_DIR"
  : >"$SERVER_LOG"
  : >"$WEB_LOG"

  cleanup_on_fail() {
    echo "Launch failed. Tearing down processes started by this run..." >&2
    echo "--- server.log (tail) ---" >&2
    tail -n 30 "$SERVER_LOG" >&2 || true
    echo "--- web.log (tail) ---" >&2
    tail -n 30 "$WEB_LOG" >&2 || true
    cmd_cleanup >&2
  }
  trap cleanup_on_fail ERR

  spawn_detached "$SERVER_LOG" "$SERVER_PID_FILE" node "$SERVER_ENTRY"
  spawn_detached "$WEB_LOG" "$WEB_PID_FILE" "$VITE_BIN" --port 5180 apps/web

  local ready=0
  for _ in $(seq 1 60); do
    if ! pid_alive "$SERVER_PID_FILE" || ! pid_alive "$WEB_PID_FILE"; then
      echo "A verification process exited early during startup." >&2
      false
    fi

    local api_health web_status proxy_health
    api_health="$(http_get_json "$API_URL/api/health")"
    web_status="$(http_status "$WEB_URL/")"
    proxy_health="$(http_get_json "$WEB_URL/api/health")"

    if node -e "
      const a = JSON.parse(process.argv[1]);
      const w = Number(process.argv[2]);
      const p = JSON.parse(process.argv[3]);
      process.exit(a.ok && a.json?.status === 'ok' && w === 200 && p.ok && p.json?.status === 'ok' ? 0 : 1);
    " "$api_health" "$web_status" "$proxy_health"; then
      ready=1
      break
    fi
    sleep 0.5
  done

  if [[ "$ready" -ne 1 ]]; then
    echo "Timed out waiting for QueryCanvas API (:4100), Web (:5180), and /api proxy to become ready." >&2
    false
  fi

  # Verify database usability (including sample seed readiness beyond pg_isready)
  node -e "
    (async () => {
      const listRes = await fetch('$API_URL/api/connections', { signal: AbortSignal.timeout(5000) });
      if (!listRes.ok) throw new Error('GET /api/connections failed: ' + listRes.status);
      const list = await listRes.json();
      if (!Array.isArray(list.connections)) throw new Error('Invalid connections payload');
      if (list.connections.length === 0) {
        const sampleRes = await fetch('$API_URL/api/connections/sample', {
          method: 'POST',
          signal: AbortSignal.timeout(15000),
        });
        if (!sampleRes.ok) {
          throw new Error('Sample DB bootstrap failed (' + sampleRes.status + '): ' + await sampleRes.text());
        }
      }
    })().catch((err) => { console.error(err.message); process.exit(1); });
  "

  trap - ERR
  echo "QueryCanvas ready: web=$WEB_URL api=$API_URL state_dir=$STATE_DIR server_pid=$(cat "$SERVER_PID_FILE") web_pid=$(cat "$WEB_PID_FILE")"

  if [[ "$FOREGROUND" -eq 1 ]]; then
    trap 'cmd_cleanup; exit 0' INT TERM
    while pid_alive "$SERVER_PID_FILE" && pid_alive "$WEB_PID_FILE"; do
      sleep 1
    done
    cmd_cleanup
  fi
}

cmd_doctor() {
  local server_alive=false
  local web_alive=false
  local server_pid=""
  local web_pid=""
  if pid_alive "$SERVER_PID_FILE"; then
    server_alive=true
    server_pid="$(cat "$SERVER_PID_FILE")"
  fi
  if pid_alive "$WEB_PID_FILE"; then
    web_alive=true
    web_pid="$(cat "$WEB_PID_FILE")"
  fi

  local rc=0
  local report=""
  report="$(node -e "
    import('node:fs').then(async (fs) => {
      const path = await import('node:path');
      const repoRoot = process.argv[1];
      const serverEntry = path.join(repoRoot, 'apps/server/dist/index.js');
      const srcDir = path.join(repoRoot, 'apps/server/src');
      const distExists = fs.existsSync(serverEntry);
      let distStale = false;
      let newestSrc = null;
      if (distExists) {
        const distMtime = fs.statSync(serverEntry).mtimeMs;
        const walk = (dir) => {
          for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) walk(full);
            else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts')) {
              const m = fs.statSync(full).mtimeMs;
              if (m > distMtime) {
                distStale = true;
                if (!newestSrc || m > newestSrc.mtimeMs) newestSrc = { file: path.relative(repoRoot, full), mtimeMs: m };
              }
            }
          }
        };
        walk(srcDir);
      }

      const fetchJson = async (url) => {
        try {
          const res = await fetch(url, { signal: AbortSignal.timeout(2500) });
          let json = null;
          try { json = await res.json(); } catch {}
          return { ok: res.ok, status: res.status, json };
        } catch (err) {
          return { ok: false, status: 0, error: String(err?.cause?.code || err?.message || err) };
        }
      };

      const [apiHealth, webHealth, connections, settings] = await Promise.all([
        fetchJson('$API_URL/api/health'),
        fetchJson('$WEB_URL/api/health'),
        fetchJson('$API_URL/api/connections'),
        fetchJson('$API_URL/api/settings'),
      ]);

      const connList = Array.isArray(connections.json?.connections) ? connections.json.connections : [];
      const hasSample = connList.some((c) => c.id === 'conn_sample_northstar' || c.isSample);
      const s = settings.json || {};
      const out = {
        checkedAt: new Date().toISOString(),
        stateDir: process.argv[2],
        ownedByVerification: {
          server: { alive: process.argv[3] === 'true', pid: process.argv[4] || null },
          web: { alive: process.argv[5] === 'true', pid: process.argv[6] || null },
        },
        build: {
          serverEntryExists: distExists,
          serverBuildStale: distStale,
          newestNewerSource: newestSrc ? newestSrc.file : null,
        },
        endpoints: {
          apiHealth: { ok: apiHealth.ok, status: apiHealth.status, error: apiHealth.error ?? null },
          webProxyHealth: { ok: webHealth.ok, status: webHealth.status, error: webHealth.error ?? null },
          connections: { ok: connections.ok, status: connections.status, count: connList.length, hasSample },
          settings: {
            ok: settings.ok,
            status: settings.status,
            defaultProvider: s.defaultProvider ?? null,
            providersConfigured: {
              openrouter: Boolean(s.hasOpenRouterKey),
              gemini: Boolean(s.hasGeminiKey),
              openai: Boolean(s.hasOpenaiKey),
              anthropic: Boolean(s.hasAnthropicKey),
            },
          },
        },
      };
      out.healthy = Boolean(
        distExists &&
        apiHealth.ok &&
        apiHealth.json?.status === 'ok' &&
        webHealth.ok &&
        webHealth.json?.status === 'ok' &&
        connections.ok &&
        settings.ok
      );
      console.log(JSON.stringify(out, null, 2));
      if (!out.healthy) process.exit(1);
    });
  " "$REPO_ROOT" "$STATE_DIR" "$server_alive" "$server_pid" "$web_alive" "$web_pid")" || rc=$?

  if [[ -n "$OUT_PATH" ]]; then
    mkdir -p "$(dirname "$OUT_PATH")"
    printf '%s\n' "$report" >"$OUT_PATH"
  fi
  printf '%s\n' "$report"
  return "$rc"
}

case "$CMD" in
  launch) cmd_launch ;;
  doctor) cmd_doctor ;;
  cleanup) cmd_cleanup ;;
  *)
    echo "Usage: $0 <launch|doctor|cleanup> [--foreground] [--state-dir /tmp/verify-querycanvas] [--out path]" >&2
    exit 2
    ;;
esac
