<?php
header('Content-Type: application/x-ndjson; charset=utf-8');
header('Cache-Control: no-cache, no-store, must-revalidate, max-age=0');
header('Pragma: no-cache');
header('Expires: 0');
header('X-Accel-Buffering: no');
header('Content-Encoding: identity');

@ini_set('output_buffering', '0');
@ini_set('zlib.output_compression', '0');
@ini_set('implicit_flush', '1');

while (ob_get_level() > 0) {
    @ob_end_flush();
}
ob_implicit_flush(true);

require_once("include/database_links.php");
require_once("include/getCrewByTime.php");
require 'DBData.php';
require_once('DataStreamCommon.php');

$BENCH = (isset($_GET['bench']) && $_GET['bench'] === '1');
$LIVE_MODE = ds_is_live_mode();
$DEBUG_MODE = ds_is_debug_mode();

register_shutdown_function(function() {
    $e = error_get_last();
    if ($e && ($e['type'] === E_ERROR || $e['type'] === E_PARSE || $e['type'] === E_CORE_ERROR || $e['type'] === E_COMPILE_ERROR)) {
        // Try to emit a JSON line even on fatal.
        @header('Content-Type: application/x-ndjson; charset=utf-8');
        echo json_encode(array(
            "type" => "error",
            "message" => "Fatal: " . $e['message'],
            "file" => $e['file'],
            "line" => $e['line']
        )) . "\n";
        echo json_encode(array("type"=>"done")) . "\n";
    }
});

function ns_now() {
    return (int)round(microtime(true) * 1000000000);
}

function ns_to_ms($ns) {
    return $ns / 1000000.0;
}

function ndjson_send($arr, $padBytes = 0) {
    if ($padBytes > 0) {
        $arr["_pad"] = str_repeat(" ", (int)$padBytes);
    }

    echo json_encode($arr) . "\n";

    if (ob_get_level() > 0) {
        @ob_flush();
    }
    @flush();
}

function ndjson_send_stream_row($arr, $forcePad) {
    ndjson_send($arr, $forcePad ? 1024 : 0);
}

function escape_with_br($s) {
    // Allow only line breaks; escape everything else.
    $s = preg_replace('/<br\s*\/?>/i', "\n", (string)$s);
    $s = htmlspecialchars($s, ENT_QUOTES);
    return nl2br($s, false);
}

$dateStr  = isset($_GET['date']) ? $_GET['date'] : '';
$shiftKey = isset($_GET['shift']) ? $_GET['shift'] : 'day';
$shiftBegin = null;
$shiftEnd = null;

if ($LIVE_MODE) {
    $date = new DateTime('now');
    $shiftKey = 'live';
    $shiftHuman = 'Live';
    $startDateHuman = $date->format('l m/d/y');
    $startTime = $date->format('Y-m-d H:i:s');
    $crew = getCrewByTime(strtotime($startTime) + 1);
    $stopTime = $startTime;
} else {
    $date = DateTime::createFromFormat('Y-m-d', $dateStr);
    if (!$date) {
        ndjson_send(["type"=>"error","message"=>"Invalid date"]);
        ndjson_send(["type"=>"done"]);
        exit;
    }

    $shiftHuman = "Day Shift";
    if ($shiftKey === "night") {
        $shiftHuman = "Night Shift";
        $date->setTime(19, 0, 0);
    } else {
        $shiftKey = "day";
        $shiftHuman = "Day Shift";
        $date->setTime(7, 0, 0);
    }

    $startDateHuman = $date->format('l m/d/y');
    $startTime = $date->format('Y-m-d H:i:s');
    $crew = getCrewByTime(strtotime($startTime) + 1);

    $shiftBegin = strtotime($startTime);
    $date->modify("+12 hours");
    $stopTime = $date->format('Y-m-d H:i:s');
    $shiftEnd = strtotime($stopTime);
}

// Start "init" timing after params validated and shift computed.
$tInit0 = ns_now();

if ($BENCH) {
    ndjson_send(["type" => "bench", "phase" => "stream-prime"], 8192);
}

$repdb = db_connect_repdb();
$l3link = db_connect_col_l3();
$l2FBLink = db_connect_psc();

$query = ds_build_coil_query($shiftBegin, $shiftEnd, $LIVE_MODE);

// End init / start oracle section (parse+exec+fetch)
$tInit1 = ns_now();
$tOra0  = $tInit1;

$statement = OCI_Parse($repdb, $query);
if(!$statement) {
    $error = OCI_Error($repdb);
    ndjson_send(["type"=>"error","message"=>"Parse Error: " . $error['message']]);
    ndjson_send(["type"=>"done"]);
    exit;
}

$result = OCI_Execute($statement, OCI_DEFAULT);
if(!$result) {
    $error = OCI_Error($statement);
    ndjson_send(["type"=>"error","message"=>"Execution Error: " . $error['message']]);
    ndjson_send(["type"=>"done"]);
    exit;
}

// Collect coil list
$markerTimes = array();
$slabIDs = array();
$coilIDs = array();
$slabOrderNums = array();
$L2ODs = array();
$L2IDs = array();
$duplicateSourceFlags = array();

while ($row = OCI_Fetch_Array($statement, OCI_BOTH)) {
    $markerTimes[] = strftime("%H:%M:%S", $row['EPOCH']);
    $slabIDs[] = $row['SLABID'];
    $coilIDs[] = $row['COILID'];
    $slabOrderNums[] = $row['SLABORDERNUM'];
    $L2ODs[] = $row['L2OD'];
    $L2IDs[] = $row['L2ID'];
    $slabDataCount = isset($row['SLAB_DATA_COUNT']) ? intval($row['SLAB_DATA_COUNT']) : 0;
    $pdiDataCount = isset($row['PDI_DATA_COUNT']) ? intval($row['PDI_DATA_COUNT']) : 0;
    $duplicateSourceFlags[] = ($slabDataCount > 1 || $pdiDataCount > 1);
}

$tOra1 = ns_now();

$numCoils = count($slabOrderNums);

ndjson_send([
    "type" => "meta",
    "crew" => $crew,
    "shift" => $shiftHuman,
    "startDateHuman" => $startDateHuman,
    "total" => $numCoils,
    "tServerStart" => microtime(true) // preserved for existing frontend consumers
]);

ndjson_send([
    "type"=>"summary",
    "numCoils"=>0,
    "numBadCoils"=>0,
    "numBadOD1"=>0,
    "numOD1Den"=>0,
    "numBadOD2"=>0,
    "numOD2Den"=>0,
    "numBadID"=>0,
    "numIDDen"=>0
]);

if($numCoils === 0) {
    if ($BENCH) {
        ndjson_send([
            "type" => "bench",
            "initMs"      => (int)round(ns_to_ms($tInit1 - $tInit0)),
            "oracleMs"    => (int)round(ns_to_ms($tOra1  - $tOra0)),
            "fullCtsMs"   => 0,
            "ctsToLoopMs" => 0,
            "avgCoilMs"   => 0.0,
            "avgSendMs"   => 0.0,
            "coils"       => 0
        ]);
    }
    ndjson_send(["type"=>"done"]);
    exit;
}

// FullCTSReport timing
$tCts0 = ns_now();
$ctsState = FullCTSReport($repdb, $l3link, $slabIDs, $slabOrderNums, $coilIDs);
$tCts1 = ns_now();

if ($ctsState === false || !is_array($ctsState) || empty($ctsState["ok"])) {
    ndjson_send(["type"=>"error","message"=>"Error Getting Reports"]);
    if ($BENCH) {
        ndjson_send([
            "type" => "bench",
            "initMs"      => (int)round(ns_to_ms($tInit1 - $tInit0)),
            "oracleMs"    => (int)round(ns_to_ms($tOra1  - $tOra0)),
            "fullCtsMs"   => (int)round(ns_to_ms($tCts1  - $tCts0)),
            "ctsToLoopMs" => 0,
            "avgCoilMs"   => 0.0,
            "avgSendMs"   => 0.0,
            "coils"       => 0
        ]);
    }
    ndjson_send(["type"=>"done"]);
    exit;
}

$ctsSlowPath = !empty($ctsState["slowPath"]);

if ($ctsSlowPath) {
    $warningMessage = isset($ctsState["warningMessage"]) ? $ctsState["warningMessage"] : "CTS report count mismatch detected.";
    ndjson_send_stream_row([
        "type" => "row",
        "i" => -1,
        "isWarning" => 1,
        "tProcMs" => 0,

        "time" => "",
        "coil" => "Tracking / report alignment warning",

        "od1StatusHtml" => escape_with_br(
            "A CTS report count mismatch was detected.\n" .
            "There may have been a coil tracking issue during this shift.\n" .
            "Some results may be incomplete or inaccurate.\n\n" .
            $warningMessage
        ),
        "od2StatusHtml" => "",
        "idStatusHtml"  => "",

        "od1Good" => 0,
        "od2Good" => 0,
        "idGood"  => 0,

        "numCoils" => 0,
        "numBadCoils" => 0,
        "numBadOD1" => 0,
        "numOD1Den" => 0,
        "numBadOD2" => 0,
        "numOD2Den" => 0,
        "numBadID" => 0,
        "numIDDen" => 0
    ], true);
}

if (!$ctsSlowPath) {
    if (
        !isset($ctsState["reports"]) ||
        !is_array($ctsState["reports"]) ||
        !isset($ctsState["reports"][0]) ||
        !isset($ctsState["reports"][1]) ||
        !isset($ctsState["reports"][2]) ||
        !is_array($ctsState["reports"][0]) ||
        !is_array($ctsState["reports"][1]) ||
        !is_array($ctsState["reports"][2])
    ) {
        ndjson_send(["type"=>"error","message"=>"Error Getting Reports"]);
        ndjson_send(["type"=>"done"]);
        exit;
    }

    $OD1InchStatusReports = $ctsState["reports"][0];
    $OD2InchStatusReports = $ctsState["reports"][1];
    $IDStatusReports = $ctsState["reports"][2];
}

$slabOrderNums = array_map('trim', $slabOrderNums);

// Summary counters (bad counts keep same semantics as your original)
$numBad1InchOD = 0;
$numBad2InchOD = 0;
$numBadID      = 0;
$numBadCoils   = 0;

// Denominators should increment as we process rows (exclude "No Bands")
$numOD1Den = 0;
$numOD2Den = 0;
$numIDDen  = 0;

// Pre-loop overhead timing (between FullCTSReport and loop start)
$tPreLoop0 = $tCts1;
$tPreLoop1 = ns_now();

// Per-loop bench accumulators
$loopCount    = 0;
$sumComputeNs = 0;
$sumSendNs    = 0;

for($i = 0; $i < $numCoils; $i++) {
    $tLoop0 = ns_now();

    $L3Data = GetL3Data($l3link, $slabOrderNums[$i]);
    $L3OD = ($L3Data !== false && isset($L3Data[0])) ? $L3Data[0] : null;
    $L3ID = ($L3Data !== false && isset($L3Data[1])) ? $L3Data[1] : null;

    if ($ctsSlowPath) {
        $coilReports = ResolveCTSReportsForCoil($repdb, $slabIDs[$i], $coilIDs[$i], $ctsState);

        if ($coilReports === false || !is_array($coilReports)) {
            $coilReports = array(
                MakeMissingCTSReport($slabIDs[$i], $coilIDs[$i], 3),
                MakeMissingCTSReport($slabIDs[$i], $coilIDs[$i], 5),
                MakeMissingCTSReport($slabIDs[$i], $coilIDs[$i], 6)
            );
        }

        $OD1InchReport = $coilReports[0];
        $OD2InchReport = $coilReports[1];
        $IDReport      = $coilReports[2];
    } else {
        $OD1InchReport = $OD1InchStatusReports[$i];
        $OD2InchReport = $OD2InchStatusReports[$i];
        $IDReport      = $IDStatusReports[$i];
    }

    $orderedOD1 = ds_pick_ordered_value($L3OD, $L2ODs[$i], 3);
    $orderedOD2 = ds_pick_ordered_value($L3OD, $L2ODs[$i], 5);
    $orderedID = ds_pick_ordered_value($L3ID, $L2IDs[$i], 6);
    $duplicateState = CTSProcessCoilWithDuplicateOrders(
        $date,
        $repdb,
        $l3link,
        $l2FBLink,
        $slabIDs[$i],
        array('od1' => $OD1InchReport, 'od2' => $OD2InchReport, 'id' => $IDReport),
        array('orderedOD1' => $orderedOD1, 'orderedOD2' => $orderedOD2, 'orderedID' => $orderedID),
        isset($duplicateSourceFlags[$i]) && $duplicateSourceFlags[$i]
    );
    $orderedOD1 = $duplicateState['orderedOD1'];
    $orderedOD2 = $duplicateState['orderedOD2'];
    $orderedID = $duplicateState['orderedID'];

    $od1 = ds_evaluate_band($date, $repdb, $l2FBLink, $OD1InchReport, $L3OD, $L2ODs[$i], $duplicateState, 'od1');
    $od2 = ds_evaluate_band($date, $repdb, $l2FBLink, $OD2InchReport, $L3OD, $L2ODs[$i], $duplicateState, 'od2');
    $id = ds_evaluate_band($date, $repdb, $l2FBLink, $IDReport, $L3ID, $L2IDs[$i], $duplicateState, 'id');

    // Summary counts
    $foundBad = false;
    $sourceWarning = $duplicateState['sourceWarning'];

    if($od1['countsTowardSummary']) {
        $numOD1Den++;
        if(!$od1['good']) {
            $numBad1InchOD++;
            if(!$foundBad){
                $numBadCoils++;
                $foundBad=true;
            }
        }
    }

    // OD2
    if($od2['countsTowardSummary']) {
        $numOD2Den++;
        if(!$od2['good']) {
            $numBad2InchOD++;
            if(!$foundBad){
                $numBadCoils++;
                $foundBad=true;
            }
        }
    }

    // ID
    if($id['countsTowardSummary']) {
        $numIDDen++;
        if(!$id['good']) {
            $numBadID++;
            if(!$foundBad){
                $numBadCoils++;
                $foundBad=true;
            }
        }
    }

    // Split compute vs send timing
    $tBeforeSend = ns_now();

    $rowPayload = [
        "type" => "row",
        "i" => (int)$i,
        "rowKey" => (string)($slabIDs[$i] . "|" . $coilIDs[$i]),

        // server compute time for this coil excluding send
        "tProcMs" => (int)round(ns_to_ms($tBeforeSend - $tLoop0)),

        "time" => $markerTimes[$i],
        "coil" => trim($slabIDs[$i] . " " . $coilIDs[$i]),
        "sourceWarning" => $sourceWarning,
        "orderedOD1" => $orderedOD1,
        "orderedOD2" => $orderedOD2,
        "orderedID" => $orderedID,
        "od1StatusHtml" => escape_with_br($od1['simpleStatus']),
        "od1VerboseStatusHtml" => escape_with_br($od1['status']),
        "od2StatusHtml" => escape_with_br($od2['simpleStatus']),
        "od2VerboseStatusHtml" => escape_with_br($od2['status']),
        "idStatusHtml"  => escape_with_br($id['simpleStatus']),
        "idVerboseStatusHtml" => escape_with_br($id['status']),
        "od1Uncertain" => $od1['uncertain'] ? 1 : 0,
        "od2Uncertain" => $od2['uncertain'] ? 1 : 0,
        "idUncertain" => $id['uncertain'] ? 1 : 0,
        "od1Good" => $od1['good'] ? 1 : 0,
        "od2Good" => $od2['good'] ? 1 : 0,
        "idGood"  => $id['good'] ? 1 : 0,

        "numCoils"    => (int)($i + 1),
        "numBadCoils" => (int)$numBadCoils,

        "numBadOD1" => (int)$numBad1InchOD,
        "numOD1Den" => (int)$numOD1Den,

        "numBadOD2" => (int)$numBad2InchOD,
        "numOD2Den" => (int)$numOD2Den,

        "numBadID"  => (int)$numBadID,
        "numIDDen"  => (int)$numIDDen
    ];

    if ($DEBUG_MODE) {
        $rowPayload["debugReports"] = array(
            "od1" => MakeCTSDebugReport($OD1InchReport),
            "od2" => MakeCTSDebugReport($OD2InchReport),
            "id" => MakeCTSDebugReport($IDReport)
        );
    }

    ndjson_send_stream_row($rowPayload, $ctsSlowPath);

    $tAfterSend = ns_now();

    $sumComputeNs += ($tBeforeSend - $tLoop0);
    $sumSendNs    += ($tAfterSend - $tBeforeSend);
    $loopCount++;
}

// Emit a single bench summary message (optional, gated by ?bench=1)
if ($BENCH) {
    $avgComputeMs = ($loopCount > 0) ? ns_to_ms($sumComputeNs / $loopCount) : 0.0;
    $avgSendMs    = ($loopCount > 0) ? ns_to_ms($sumSendNs    / $loopCount) : 0.0;

    ndjson_send([
        "type" => "bench",
        "initMs"      => (int)round(ns_to_ms($tInit1 - $tInit0)),
        "oracleMs"    => (int)round(ns_to_ms($tOra1  - $tOra0)),
        "fullCtsMs"   => (int)round(ns_to_ms($tCts1  - $tCts0)),
        "ctsToLoopMs" => (int)round(ns_to_ms($tPreLoop1 - $tPreLoop0)),
        "avgCoilMs"   => (float)round($avgComputeMs, 3),
        "avgSendMs"   => (float)round($avgSendMs, 3),
        "coils"       => (int)$loopCount
    ]);
}

ndjson_send(["type"=>"done"]);
