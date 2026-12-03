<?php

function ctsStatusContext($timeout) {
    return stream_context_create(array('http' => array(
        'timeout' => $timeout,
        'follow_location' => 0,
        'max_redirects' => 0,
        'protocol_version' => 1.0,
        'header' => "Accept: application/json\r\nConnection: close\r\n"
    )));
}

function ctsSendStatus($status, $message) {
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    echo json_encode(array(
        'status' => $status,
        'message' => $message,
        'updatedAt' => gmdate('Y-m-d\TH:i:s\Z')
    ));
}

function ctsPublishStatus($folder, $live) {
    $label = $live ? 'Live' : 'Shift';
    if (is_file($folder . '/maintenance.flag')) {
        ctsSendStatus('maintenance', $label . ' report is in planned maintenance.');
        return;
    }

    $date = new DateTime('now', new DateTimeZone('America/Chicago'));
    if ($live) {
        $params = array('date' => $date->format('Y-m-d'), 'live' => 1);
    } else {
        $hour = (int)$date->format('G');
        $dayShift = $hour >= 7 && $hour < 19;
        if ($hour < 7) {
            $date->modify('-1 day');
        }
        $params = array('date' => $date->format('Y-m-d'), 'shift' => $dayShift ? 'day' : 'night');
    }

    $root = 'http://172.28.69.33/hotmill/CTSBandingReport/';
    $query = http_build_query($params, '', '&');
    $body = @file_get_contents($root . 'DataStreamInit.php?' . $query, false,
        ctsStatusContext(2), 0, 32769);
    $check = null;
    if ($body !== false && strlen($body) <= 32768 && isset($http_response_header[0])
        && preg_match('~^HTTP/\S+ 200(?: |$)~', $http_response_header[0])) {
        $check = json_decode($body, true);
    }

    if (empty($check['ok']) || !isset($check['mode'])) {
        ctsSendStatus('offline', $label . ' report count check unavailable.');
        return;
    }
    if ($check['mode'] === 'slow') {
        // A status check uses the count result only. Release the unused recovery state.
        if (isset($check['token']) && is_string($check['token'])
            && preg_match('/^[a-f0-9]{32,40}$/D', $check['token'])) {
            $cleanup = @fopen($root . 'DataStreamCancel.php?token=' . $check['token'], 'r', false,
                ctsStatusContext(0.3));
            if ($cleanup !== false) {
                fclose($cleanup);
            }
        }
        ctsSendStatus('degraded', $label . ' report has a CTS count mismatch.');
    } elseif ($check['mode'] === 'fast') {
        ctsSendStatus('operational', $label . ' report counts match.');
    } elseif ($check['mode'] === 'empty' && isset($check['total']) && $check['total'] === 0) {
        ctsSendStatus('operational', $label . ' report has no coils yet.');
    } else {
        ctsSendStatus('offline', $label . ' report count check unavailable.');
    }
}
