#!/bin/zsh
cd -- "${0:a:h}" || exit 1
url=http://127.0.0.1:5836
if curl -fsS "$url/api/state" >/dev/null 2>&1; then
  open "$url/"
  exit
fi
if ! command -v node >/dev/null; then
  export PATH="/usr/local/bin:/opt/homebrew/bin:$PATH"
fi
node planner-server.cjs &
trip_server_pid=$!
trap 'kill "$trip_server_pid" 2>/dev/null' EXIT
for retry in {1..40}; do
  if curl -fsS "$url/api/state" >/dev/null 2>&1; then
    open "$url/"
    break
  fi
  sleep 0.15
done
wait "$trip_server_pid"
