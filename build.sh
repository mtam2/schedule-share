#!/bin/sh
set -eu

cd "$(dirname "$0")"
mkdir -p dist
output=$(mktemp dist/.schedule-share.XXXXXX)
trap 'rm -f "$output"' EXIT

awk '
  function inline(path, open, closeTag,    line, result) {
    print open
    while ((result = (getline line < path)) > 0) print line
    if (result < 0) exit 1
    close(path)
    print closeTag
  }
  $0 == "  <link rel=\"stylesheet\" href=\"style.css\">" {
    styles++
    inline("style.css", "  <style>", "  </style>")
    next
  }
  $0 == "  <script src=\"app.js\"></script>" {
    scripts++
    inline("app.js", "  <script>", "  </script>")
    next
  }
  { print }
  END { if (styles != 1 || scripts != 1) exit 1 }
' index.html > "$output"

chmod 644 "$output"
mv "$output" dist/schedule-share.html
printf '%s\n' 'Built dist/schedule-share.html'
