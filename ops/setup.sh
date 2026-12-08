#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
umask 077

if [ ! -f .env ]; then
  {
    printf 'ADMIN_USERNAME=admin\nADMIN_NAME="Inventory Administrator"\n'
    printf 'ADMIN_PASSWORD=%s\n' "$(openssl rand -hex 20)"
    printf 'INVENTORY_PASSWORD=%s\n' "$(openssl rand -hex 24)"
    printf 'AUDIT_PASSWORD=%s\n' "$(openssl rand -hex 24)"
  } > .env
fi

mkdir -p ops/tls
if [ ! -s ops/tls/ca.crt ]; then
  openssl req -x509 -newkey rsa:3072 -nodes -sha256 -days 3650 -subj '/CN=Sprint Local CA' \
    -addext 'basicConstraints=critical,CA:TRUE' -addext 'keyUsage=critical,keyCertSign,cRLSign' \
    -keyout ops/tls/ca.key -out ops/tls/ca.crt 2>/dev/null
fi

if [ ! -s ops/tls/server.crt ] || ! openssl x509 -checkend 604800 -noout -in ops/tls/server.crt >/dev/null; then
  openssl req -new -newkey rsa:3072 -nodes -subj '/CN=localhost' \
    -keyout ops/tls/server.key -out ops/tls/server.csr 2>/dev/null
  printf '%s\n' 'subjectAltName=DNS:localhost,IP:127.0.0.1' 'extendedKeyUsage=serverAuth' > ops/tls/server.ext
  openssl x509 -req -sha256 -days 180 -in ops/tls/server.csr \
    -CA ops/tls/ca.crt -CAkey ops/tls/ca.key -CAcreateserial \
    -extfile ops/tls/server.ext -out ops/tls/server.crt
fi

printf '%s\n' 'Local certificate ready. Initial administrator credentials are in .env.'
