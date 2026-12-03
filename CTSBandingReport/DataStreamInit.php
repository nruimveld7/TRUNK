<?php
require_once('include/database_links.php');
require_once('include/getCrewByTime.php');
require_once('DBData.php');
require_once('DataStreamState.php');
require_once('DataStreamCommon.php');

ds_json_headers();
DataStreamCleanOldStates(3600);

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

$dateStr = isset($_GET['date']) ? $_GET['date'] : '';
$shiftKey = isset($_GET['shift']) ? $_GET['shift'] : 'day';
$bench = (isset($_GET['bench']) && $_GET['bench'] === '1');
$liveMode = ds_is_live_mode();
$debugMode = ds_is_debug_mode();

$timing = array();
$t0 = microtime(true);

$shiftInfo = ds_normalize_shift_date($dateStr, $shiftKey);
if (!$shiftInfo) {
    ds_error('Invalid date');
}

$crew = getCrewByTime(strtotime($shiftInfo['startTime']) + 1);

$repdb = db_connect_repdb();
$tDb = microtime(true);

$coilList = ds_fetch_coil_list($repdb, $shiftInfo['shiftBegin'], $shiftInfo['shiftEnd'], $liveMode);
if (empty($coilList['ok'])) {
    ds_error(isset($coilList['message']) ? $coilList['message'] : 'Failed to load coil list.');
}
$tCoils = microtime(true);

$numCoils = (int)$coilList['numCoils'];
$meta = array(
    'type' => 'meta',
    'crew' => $crew,
    'shift' => $shiftInfo['shiftHuman'],
    'startDateHuman' => $shiftInfo['startDateHuman'],
    'total' => $numCoils
);
$summary = ds_empty_summary();

if ($numCoils === 0) {
    $out = array(
        'ok' => true,
        'mode' => 'empty',
        'total' => 0,
        'meta' => $meta,
        'summary' => $summary
    );
    if ($bench) {
        $out['bench'] = array(
            'initMs' => (int)round(($tDb - $t0) * 1000.0),
            'coilListMs' => (int)round(($tCoils - $tDb) * 1000.0),
            'countCheckMs' => 0
        );
    }
    ds_json_send($out);
    exit;
}

$tCount0 = microtime(true);
$countCheck = CheckCTSReportCounts($repdb, $coilList['slabIDs']);
$tCount1 = microtime(true);

if ($countCheck === false || !is_array($countCheck) || empty($countCheck['ok'])) {
    ds_error('Failed to check CTS report counts.');
}

if (empty($countCheck['slowPath'])) {
    $out = array(
        'ok' => true,
        'mode' => 'fast',
        'total' => $numCoils,
        'meta' => $meta,
        'summary' => $summary
    );
    if ($bench) {
        $out['bench'] = array(
            'initMs' => (int)round(($tDb - $t0) * 1000.0),
            'coilListMs' => (int)round(($tCoils - $tDb) * 1000.0),
            'countCheckMs' => (int)round(($tCount1 - $tCount0) * 1000.0)
        );
    }
    ds_json_send($out);
    exit;
}

$token = DataStreamNewToken();
$warningMessage = isset($countCheck['warningMessage']) ? $countCheck['warningMessage'] : 'CTS report count mismatch detected.';

$state = array(
    'created' => time(),
    'date' => $dateStr,
    'shift' => $shiftInfo['shiftKey'],
    'crew' => $crew,
    'shiftHuman' => $shiftInfo['shiftHuman'],
    'startDateHuman' => $shiftInfo['startDateHuman'],
    'markerTimes' => $coilList['markerTimes'],
    'slabIDs' => $coilList['slabIDs'],
    'coilIDs' => $coilList['coilIDs'],
    'slabOrderNums' => $coilList['slabOrderNums'],
    'L2ODs' => $coilList['L2ODs'],
    'L2IDs' => $coilList['L2IDs'],
    'duplicateSourceFlags' => $coilList['duplicateSourceFlags'],
    'ctsState' => $countCheck,
    'counters' => ds_empty_counters(),
    'rows' => array(),
    'nextIndex' => 0,
    'total' => $numCoils,
    'debugMode' => $debugMode
);

if (!DataStreamSaveState($token, $state)) {
    ds_error('Failed to create slow report state.');
}

$out = array(
    'ok' => true,
    'mode' => 'slow',
    'token' => $token,
    'total' => $numCoils,
    'meta' => $meta,
    'summary' => $summary,
    'warningRow' => ds_build_warning_row($warningMessage)
);

if ($bench) {
    $out['bench'] = array(
        'initMs' => (int)round(($tDb - $t0) * 1000.0),
        'coilListMs' => (int)round(($tCoils - $tDb) * 1000.0),
        'countCheckMs' => (int)round(($tCount1 - $tCount0) * 1000.0)
    );
}

ds_json_send($out);
