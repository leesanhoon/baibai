#!/bin/sh
# Stamp cache-busting versions before each push.
set -e
cd "$(dirname "$0")/../site"
v=$(date +%y%m%d%H%M)
sed -i -E "s/\?v=[0-9]+/?v=$v/g" index.html
sed -i -E "s/const V = 'thanbai-[^']*'/const V = 'thanbai-$v'/" sw.js
echo "version $v"
