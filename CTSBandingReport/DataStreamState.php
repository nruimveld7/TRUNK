<?php
// DataStreamState.php
// Small file-backed state store for slow/mismatch CTS report loading.
// This avoids relying on long HTTP response streaming through Apache buffering.

function DataStreamStateDir() {
    $dir = sys_get_temp_dir() . DIRECTORY_SEPARATOR . 'cts_report_stream_state';

    if (!is_dir($dir)) {
        @mkdir($dir, 0770, true);
    }

    return $dir;
}

function DataStreamCleanOldStates($ttlSeconds = 3600) {
    $dir = DataStreamStateDir();
    $now = time();

    foreach (glob($dir . DIRECTORY_SEPARATOR . 'cts_*.json') as $file) {
        $mtime = @filemtime($file);
        if ($mtime !== false && $mtime < ($now - $ttlSeconds)) {
            @unlink($file);
        }
    }
}

function DataStreamNewToken() {
    if (function_exists('random_bytes')) {
        return bin2hex(random_bytes(16));
    }

    if (function_exists('openssl_random_pseudo_bytes')) {
        $bytes = openssl_random_pseudo_bytes(16);
        if ($bytes !== false) {
            return bin2hex($bytes);
        }
    }

    return sha1(uniqid('', true) . mt_rand() . microtime(true));
}

function DataStreamCleanToken($token) {
    return preg_replace('/[^a-f0-9]/', '', strtolower((string)$token));
}

function DataStreamStatePath($token) {
    $token = DataStreamCleanToken($token);
    if ($token === '') {
        return false;
    }

    return DataStreamStateDir() . DIRECTORY_SEPARATOR . 'cts_' . $token . '.json';
}

function DataStreamSaveState($token, $state) {
    $path = DataStreamStatePath($token);
    if ($path === false) {
        return false;
    }

    $json = json_encode($state);
    if ($json === false) {
        return false;
    }

    $tmp = $path . '.tmp.' . getmypid() . '.' . mt_rand();
    if (file_put_contents($tmp, $json, LOCK_EX) === false) {
        return false;
    }

    if (!@rename($tmp, $path)) {
        @unlink($tmp);
        return false;
    }

    return true;
}

function DataStreamLoadState($token) {
    $path = DataStreamStatePath($token);
    if ($path === false || !is_file($path)) {
        return false;
    }

    $json = file_get_contents($path);
    if ($json === false) {
        return false;
    }

    $state = json_decode($json, true);
    if (!is_array($state)) {
        return false;
    }

    return $state;
}

function DataStreamDeleteState($token) {
    $path = DataStreamStatePath($token);
    if ($path !== false && is_file($path)) {
        @unlink($path);
    }
}
