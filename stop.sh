#!/bin/sh
# Stops Loom Scribe, and whatever start had to bring up for it.
exec bun "$(cd "$(dirname "$0")" && pwd)/src/cli.ts" stop "$@"
