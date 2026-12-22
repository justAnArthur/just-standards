#!/bin/sh
# The `just-standards-runner` command. Bun takes code and variables from the folder it starts in and those above it: bunfig.toml, .env,
# tsconfig.json, and what comes next. In a checked repo those are the repo's. So Bun starts in /, where `bun` is looked up too,
# and is told where the command was given.
# the x keeps a line break at the end of the folder's name, which $(…) would drop: another folder may have the rest of it
from=$(pwd -P && echo x) || exit 1
from=${from%??}
self=$0
case $self in /*) ;; *) self=$from/$self ;; esac
cd / || exit 1
while [ -L "$self" ]; do
  to=$(readlink "$self")
  case $to in /*) self=$to ;; *) self=$(dirname "$self")/$to ;; esac
done
exec bun --no-install --config=/dev/null --no-env-file --tsconfig-override=/dev/null "$(dirname "$self")/cli.ts" "--started-in=$from" "$@"
