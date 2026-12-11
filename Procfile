# Railway / Nixpacks process definition.
#
# Railway auto-detects this Node service and runs the `web` process, assigning it
# a public URL. The app reads $PORT (Railway injects it) and defaults to 3000.
#
# The web process runs through entrypoint.sh, which seeds a first-boot Railway
# Volume mounted at /app/data from the baked seed at /app/data-seed (see
# nixpacks.toml), then execs the server. A populated volume is left untouched, so
# uploaded data files survive a redeploy.
web: sh ./entrypoint.sh node src/server.js
