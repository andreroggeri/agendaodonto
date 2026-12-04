#!/bin/bash
set -e

if [ $# -eq 0 ]; then
    echo "Applying database migrations"
    npx prisma migrate deploy
    echo "Starting messaging"
    exec node dist/index.js
else
    exec "$@"
fi
