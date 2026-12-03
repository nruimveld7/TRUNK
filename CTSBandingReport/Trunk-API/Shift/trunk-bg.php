<?php
header('Content-Type: text/html; charset=utf-8');
header('Cache-Control: no-store');
http_response_code(503);

// The report uses 07:00 and 19:00 local shift boundaries.
$shiftDate = new DateTime('now', new DateTimeZone('America/Chicago'));
$hour = (int)$shiftDate->format('G');
$isDayShift = $hour >= 7 && $hour < 19;
if ($hour < 7) {
    $shiftDate->modify('-1 day');
}
$shift = $isDayShift ? 'day' : 'night';
$shiftLabel = $isDayShift ? 'Day shift' : 'Night shift';
$reportRoot = 'http://172.28.69.33/hotmill/CTSBandingReport/';
$shiftQuery = http_build_query(array(
    'date' => $shiftDate->format('Y-m-d'),
    'shift' => $shift
), '', '&');

function ctsShiftRequestContext($accept, $timeout) {
    return stream_context_create(array('http' => array(
        'timeout' => $timeout,
        'follow_location' => 0,
        'max_redirects' => 0,
        'protocol_version' => 1.0,
        'header' => "Accept: " . $accept . "\r\nConnection: close\r\n"
    )));
}

function ctsShiftReadTotals($stream, $deadline) {
    $remainingBytes = 2 * 1024 * 1024;
    $expected = null;
    $count = 0;
    $errors = 0;
    while ($remainingBytes > 0 && ($remainingTime = $deadline - microtime(true)) > 0) {
        $seconds = (int)$remainingTime;
        stream_set_timeout($stream, $seconds, (int)(($remainingTime - $seconds) * 1000000));
        $line = fgets($stream, $remainingBytes + 1);
        if ($line === false) {
            return null;
        }
        $remainingBytes -= strlen($line);
        if (trim($line) === '') {
            continue;
        }
        $record = json_decode($line, true);
        if (!isset($record['type']) || $record['type'] === 'error') {
            return null;
        }
        if ($record['type'] === 'meta' && isset($record['total']) && is_int($record['total'])) {
            $expected = $record['total'];
        } elseif ($record['type'] === 'row') {
            // New coil data can introduce a mismatch after the initial count check.
            if (!empty($record['isWarning'])) {
                return array('mismatch' => true);
            }
            if (!isset($record['numCoils'], $record['numBadCoils'])
                || !is_int($record['numCoils']) || !is_int($record['numBadCoils'])) {
                return null;
            }
            $count = $record['numCoils'];
            $errors = $record['numBadCoils'];
        } elseif ($record['type'] === 'done') {
            if ($count !== $expected || $count < 0 || $errors < 0 || $errors > $count) {
                return null;
            }
            return array('count' => $count, 'errors' => $errors);
        }
    }
    return null;
}

function ctsShiftSummary($root, $query) {
    $deadline = microtime(true) + 4;
    $init = @file_get_contents($root . 'DataStreamInit.php?' . $query, false,
        ctsShiftRequestContext('application/json', 1.5), 0, 32769);
    if ($init === false || strlen($init) > 32768 || empty($http_response_header[0])
        || !preg_match('~^HTTP/\S+ 200(?: |$)~', $http_response_header[0])) {
        return null;
    }
    $check = json_decode($init, true);
    if (empty($check['ok']) || !isset($check['mode'])) {
        return null;
    }
    if ($check['mode'] === 'slow') {
        // The card does not recover individual rows, so release the report's temporary token.
        if (isset($check['token']) && is_string($check['token'])
            && preg_match('/^[a-f0-9]{32,40}$/D', $check['token'])) {
            $cleanup = @fopen($root . 'DataStreamCancel.php?token=' . $check['token'], 'r', false,
                ctsShiftRequestContext('application/json', 0.3));
            if ($cleanup !== false) {
                fclose($cleanup);
            }
        }
        return array('mismatch' => true);
    }
    if ($check['mode'] === 'empty' && isset($check['total']) && $check['total'] === 0) {
        return array('count' => 0, 'errors' => 0);
    }
    $remainingTime = $deadline - microtime(true);
    if ($check['mode'] !== 'fast' || $remainingTime <= 0) {
        return null;
    }
    $stream = @fopen($root . 'DataStream.php?' . $query, 'r', false,
        ctsShiftRequestContext('application/x-ndjson', min(2.5, $remainingTime)));
    if ($stream === false) {
        return null;
    }
    $summary = null;
    if (isset($http_response_header[0]) && preg_match('~^HTTP/\S+ 200(?: |$)~', $http_response_header[0])) {
        $summary = ctsShiftReadTotals($stream, $deadline);
    }
    fclose($stream);
    return $summary;
}

$summary = ctsShiftSummary($reportRoot, $shiftQuery);
if ($summary === null) {
    return;
}

$reportError = !empty($summary['mismatch']);
if (!$reportError) {
    $count = $summary['count'];
    $errors = $summary['errors'];
    $packaged = $count - $errors;
    $errorShare = $count > 0 ? round(100 * $errors / $count, 1) : 0;
    $packagedShare = $count > 0 ? 100 - $errorShare : 0;
}
http_response_code(200);
?>
<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <style>
    body {
      margin: 0;
      min-height: 100vh;
      background: radial-gradient(ellipse at 50% 0%, #285264 0%, #132d3a 48%, #0b1924 100%);
      color: #f0f7fa;
      font: 11px system-ui, sans-serif;
    }

    .packaging {
      margin: 13px auto 0;
      width: min(224px, calc(100% - 44px));
      text-align: center;
    }

    .window {
      margin: 0;
      color: #c5dbe4;
      font-size: 9px;
      font-weight: 750;
      letter-spacing: .08em;
      line-height: 1.2;
      text-transform: uppercase;
    }

    .report-error {
      margin: 16px 0 4px;
      color: #ffcbc4;
      font-size: clamp(17px, 7vw, 22px);
      line-height: 1.15;
    }

    .report-error-detail {
      margin: 0;
      color: #f0f7fa;
      line-height: 1.25;
    }

    .metrics {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      width: min(184px, 100%);
      gap: 12px;
      margin: 19px auto 0;
    }

    .count {
      display: block;
      font-size: clamp(27px, 12vw, 40px);
      font-weight: 750;
      font-variant-numeric: tabular-nums;
      letter-spacing: -.035em;
      line-height: .94;
      transform-origin: center bottom;
      animation: count-in 480ms cubic-bezier(.2, .75, .25, 1) both;
    }

    .packaged { color: #b6ffe2; }
    .errors { color: #ffcbc4; animation-delay: 75ms; }

    .metric-label {
      display: block;
      margin-top: 1px;
      font-size: 11px;
      line-height: 1.1;
      white-space: nowrap;
    }

    .outcomes {
      position: absolute;
      top: 25px;
      left: 50%;
      width: clamp(42px, calc(100vw - 190px), 148px);
      height: 4px;
      transform: translateX(-50%);
      border-radius: 99px;
      overflow: hidden;
      background: #b4d5df38;
    }

    .segments {
      display: flex;
      height: 100%;
      transform-origin: left center;
      animation: bar-in 720ms cubic-bezier(.2, .75, .25, 1) both;
    }

    .packaged-segment { width: var(--packaged-share); background: #80e8bf; }
    .error-segment { width: var(--error-share); background: #ffa99e; }

    @media (max-width: 260px) {
      .packaging { margin-top: 0; }
      .window { font-size: 8px; }
      .metrics, .report-error { margin-top: 34px; }
    }

    @keyframes count-in {
      from { opacity: .3; transform: translateY(3px) scale(.9); }
      to { opacity: 1; transform: translateY(0) scale(1); }
    }

    @keyframes bar-in {
      from { transform: scaleX(0); }
      to { transform: scaleX(1); }
    }
  </style>
</head>
<body>
  <section class="packaging" aria-label="<?php echo $shiftLabel; ?> packaging results">
    <p class="window"><?php echo $shiftLabel; ?></p>
    <?php if ($reportError) { ?>
      <h2 class="report-error">Report error</h2>
      <p class="report-error-detail">CTS count mismatch</p>
    <?php } else { ?>
    <div class="metrics">
      <div>
        <strong class="count packaged"><?php echo $packaged; ?></strong>
        <span class="metric-label">Packaged</span>
      </div>
      <div>
        <strong class="count errors"><?php echo $errors; ?></strong>
        <span class="metric-label">With errors</span>
      </div>
    </div>
    <div class="outcomes" aria-hidden="true" style="--packaged-share: <?php echo number_format($packagedShare, 1, '.', ''); ?>%; --error-share: <?php echo number_format($errorShare, 1, '.', ''); ?>%">
      <div class="segments">
        <span class="packaged-segment"></span>
        <span class="error-segment"></span>
      </div>
    </div>
    <?php } ?>
  </section>
</body>
</html>
