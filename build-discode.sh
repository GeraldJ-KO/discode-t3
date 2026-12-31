#!/bin/sh
set -eu

cd "$(dirname "$0")"
if ! command -v vp >/dev/null 2>&1; then
  echo "Install Vite+ from https://viteplus.dev/guide/ and reopen Terminal." >&2
  exit 1
fi

export T3CODE_WEB_SOURCEMAP=0 MIMALLOC_ALLOW_THP=0 DISCODE_WEB=0
vp i
cd apps/web
vp build --config vite.discode.config.ts

if ! test -s dist/index.html || ! test -s dist/discode.svg || ! grep -q '<title>Discode</title>' dist/index.html; then
  echo "The build did not produce the expected Discode frontend." >&2
  exit 1
fi

printf '\nIn T3 Code, choose View → Use Custom Frontend… and select this folder\n%s/dist\n' "$(pwd -P)"
