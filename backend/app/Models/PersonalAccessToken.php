<?php

namespace App\Models;

use Laravel\Sanctum\PersonalAccessToken as SanctumPersonalAccessToken;

class PersonalAccessToken extends SanctumPersonalAccessToken
{
    protected $fillable = [
        'name',
        'device_type',
        'token',
        'abilities',
        'expires_at',
    ];

    protected $attributes = [
        'device_type' => 'web',
    ];
}
