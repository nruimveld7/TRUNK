<?php
require_once('include/database_links.php');
require_once('DBData.php');
require_once('DataStreamState.php');
require_once('DataStreamCommon.php');

ds_json_headers();

register_shutdown_function(function() {
    $e = error_get_last();
    if ($e && ($e['type'] === E_ERROR || $e['type'] === E_PARSE || $e['type'] === E_CORE_ERROR || $e['type'] === E_COMPILE_ERROR)) {
        @header('Content-Type: application/json; charset=utf-8');
        echo json_encode(array(
            'ok' => false,
            'message' => 'Fatal: ' . $e['message'],
            'file' => $e['file'],
            'line' => $e['line']
        ));
    }
});

$token = isset($_GET['token']) ? DataStreamCleanToken($_GET['token']) : '';
$i = isset($_GET['i']) ? intval($_GET['i']) : -1;
$bench = (isset($_GET['bench']) && $_GET['bench'] === '1');

if ($token === '') {
    ds_error('Missing or invalid report token.');
}

$state = DataStreamLoadState($token);
if ($state === false) {
    ds_error('Report state expired or was not found. Reload the report.');
}

// The init request already validated and saved the report date and shift. Use
// that immutable state for every recovery row instead of reading the date-picker
// value again; its display format may differ from the ISO value expected here.
$stateDate = isset($state['date']) ? $state['date'] : '';
$stateShift = isset($state['shift']) ? $state['shift'] : 'day';
$shiftInfo = ds_normalize_shift_date($stateDate, $stateShift);
if ($shiftInfo === false) {
    ds_error('Invalid date in report state. Reload the report.');
}
$date = DateTime::createFromFormat('Y-m-d H:i:s', $shiftInfo['stopTime']);
if ($date === false) {
    ds_error('Invalid date in report state. Reload the report.');
}

$total = isset($state['total']) ? intval($state['total']) : (isset($state['slabOrderNums']) ? count($state['slabOrderNums']) : 0);
if ($i < 0 || $i >= $total) {
    ds_error('Row index out of range.');
}

$key = (string)$i;
if (isset($state['rows']) && is_array($state['rows']) && isset($state['rows'][$key])) {
    ds_json_send(array(
        'ok' => true,
        'cached' => true,
        'done' => (($i + 1) >= $total),
        'row' => $state['rows'][$key]
    ));
    exit;
}

$nextIndex = isset($state['nextIndex']) ? intval($state['nextIndex']) : 0;
if ($i !== $nextIndex) {
    ds_error('Rows must be requested sequentially.', array(
        'expectedIndex' => $nextIndex,
        'requestedIndex' => $i
    ));
}

$t0 = microtime(true);
$repdb = db_connect_repdb();
$l3link = db_connect_col_l3();
$l2FBLink = db_connect_psc();
$tDb = microtime(true);

$result = ds_process_one_coil_row($date, $repdb, $l3link, $l2FBLink, $state, $i);
$tRow = microtime(true);

if (empty($result['ok'])) {
    ds_error(isset($result['message']) ? $result['message'] : 'Failed to process row.');
}

if (!isset($state['rows']) || !is_array($state['rows'])) {
    $state['rows'] = array();
}
$state['rows'][$key] = $result['row'];
$state['nextIndex'] = $i + 1;
$state['updated'] = time();

if (!DataStreamSaveState($token, $state)) {
    ds_error('Failed to save report state after row processing.');
}

$out = array(
    'ok' => true,
    'cached' => false,
    'done' => (($i + 1) >= $total),
    'row' => $result['row']
);

if ($bench) {
    $out['bench'] = array(
        'dbConnectMs' => (int)round(($tDb - $t0) * 1000.0),
        'rowMs' => (int)round(($tRow - $tDb) * 1000.0),
        'totalMs' => (int)round((microtime(true) - $t0) * 1000.0)
    );
}

ds_json_send($out);
