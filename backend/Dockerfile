FROM php:8.3-cli-alpine

RUN apk add --no-cache \
    libpq-dev \
    oniguruma-dev \
    zip \
    unzip \
    git \
    curl \
    && docker-php-ext-install \
    pdo \
    pdo_pgsql \
    pdo_mysql \
    bcmath \
    mbstring

COPY --from=composer:2 /usr/bin/composer /usr/bin/composer

WORKDIR /var/www/html

ENV COMPOSER_ALLOW_SUPERUSER=1

COPY composer.json composer.lock* ./
RUN composer install --no-dev --no-interaction --prefer-dist --no-scripts --no-autoloader

COPY . .

RUN mkdir -p storage/framework/cache storage/framework/sessions storage/framework/views storage/logs bootstrap/cache \
    && chmod +x /var/www/html/docker/entrypoint.sh \
    && composer dump-autoload --no-dev --optimize --no-interaction

EXPOSE 8000

ENTRYPOINT ["/var/www/html/docker/entrypoint.sh"]
