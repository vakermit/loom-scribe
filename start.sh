#!/bin/sh
# Starts Loom Scribe in the background (and LM Studio with your model, if they are not up) and opens it in your browser.
exec bun "$(cd "$(dirname "$0")" && pwd)/src/cli.ts" open "$@"
