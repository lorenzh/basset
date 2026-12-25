#!/bin/sh
# From the Basset root after npm run build. Append --client and --trace for evidence.
set -eu
repo=${1:?reference checkout}
skill=${2:?skill name}
installed=${3:?installed skill directory}
shift 3
exec node dist/cli.js installation --repo "$repo" --skill "$skill" --installed "$installed" "$@"
