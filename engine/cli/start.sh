#!/bin/sh
# start.sh <bun> <script> [arguments]: one of our own scripts, for a process that already knows its Bun.
# Bun takes code and variables from the folder it starts in and those above it: bunfig.toml, .env, tsconfig.json, and what comes
# next. In a checked repo those are the repo's. So it starts in / and is told where it was asked for (core/env/started-in.ts).
# the x keeps a line break at the end of the folder's name, which $(…) would drop: another folder may have the rest of it
from=$(pwd -P && echo x) || exit 1
from=${from%??}
cd / || exit 1
bun=$1
script=$2
shift 2
exec "$bun" --no-install --config=/dev/null --no-env-file --tsconfig-override=/dev/null "$script" "--started-in=$from" "$@"
