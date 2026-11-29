<?php

return [
    'midtrans' => [
        'server_key' => env('MIDTRANS_SERVER_KEY'),
    ],
    'xendit' => [
        'callback_token' => env('XENDIT_CALLBACK_TOKEN'),
    ],
    'qris' => [
        'webhook_secret' => env('QRIS_WEBHOOK_SECRET'),
    ],
];
