#!/bin/sh
# Thin wrapper: the implementation is validate_pdf.mjs (Node).
# Usage: validate_pdf.sh <pdf> [<html-source> [<out-dir>]] [--dpi N]
# POSIX sh only; Windows is supported through Git Bash (or call the .mjs directly).
here=$0
# Resolve symlinks (runtime/bin links, etc.) so the .mjs is found next to the real script.
while [ -h "$here" ]; do
	dir=$(cd "$(dirname "$here")" && pwd)
	link=$(readlink "$here")
	case $link in
	/*) here=$link ;;
	*) here=$dir/$link ;;
	esac
done
dir=$(cd "$(dirname "$here")" && pwd)
node_bin=${YONDER_NODE:-node}
if ! command -v "$node_bin" >/dev/null 2>&1; then
	echo "validate_pdf.sh: node not found (set YONDER_NODE or add node to PATH)" >&2
	exit 127
fi
exec "$node_bin" "$dir/validate_pdf.mjs" "$@"
