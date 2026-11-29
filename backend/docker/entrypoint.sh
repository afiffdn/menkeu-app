#!/bin/sh
set -e

mkdir -p storage/framework/cache storage/framework/sessions storage/framework/views storage/logs bootstrap/cache
chmod -R 775 storage bootstrap/cache

if [ "${RUN_MIGRATIONS:-true}" = "true" ]; then
  php artisan migrate --force
  php artisan db:seed --class=CategorySeeder --force
fi

php artisan config:cache
php artisan route:cache

PORT_TO_USE="${PORT:-8000}"
exec php artisan serve --host=0.0.0.0 --port="${PORT_TO_USE}"
