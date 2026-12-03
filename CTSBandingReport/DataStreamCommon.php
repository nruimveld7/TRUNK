<?php
// DataStreamCommon.php
// Shared report helpers for DataStream.php, DataStreamInit.php, and DataStreamRow.php.

function ds_json_headers() {
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-cache, no-store, must-revalidate, max-age=0');
    header('Pragma: no-cache');
    header('Expires: 0');
}

function ds_json_send($arr) {
    echo json_encode($arr);
}

function ds_error($message, $extra = array()) {
    ds_json_send(array_merge(array(
        'ok' => false,
        'message' => $message
    ), $extra));
    exit;
}

function ds_escape_with_br($s) {
    $s = preg_replace('/<br\s*\/?>/i', "\n", (string)$s);
    $s = htmlspecialchars($s, ENT_QUOTES);
    return nl2br($s, false);
}

function ds_normalize_shift_date($dateStr, $shiftKey) {
    $date = DateTime::createFromFormat('Y-m-d', (string)$dateStr);
    if (!$date) {
        return false;
    }

    $shiftHuman = 'Day Shift';
    if ($shiftKey === 'night') {
        $shiftHuman = 'Night Shift';
        $date->setTime(19, 0, 0);
    } else {
        $shiftKey = 'day';
        $shiftHuman = 'Day Shift';
        $date->setTime(7, 0, 0);
    }

    $startDateHuman = $date->format('l m/d/y');
    $startTime = $date->format('Y-m-d H:i:s');
    $shiftBegin = strtotime($startTime);
    $date->modify('+12 hours');
    $stopTime = $date->format('Y-m-d H:i:s');
    $shiftEnd = strtotime($stopTime);

    return array(
        'dateStr' => $dateStr,
        'shiftKey' => $shiftKey,
        'shiftHuman' => $shiftHuman,
        'startDateHuman' => $startDateHuman,
        'startTime' => $startTime,
        'shiftBegin' => $shiftBegin,
        'stopTime' => $stopTime,
        'shiftEnd' => $shiftEnd
    );
}

function ds_is_live_mode() {
    return isset($_GET['live']);
}

function ds_is_debug_mode() {
    foreach ($_GET as $queryKey => $queryValue) {
        if (strcasecmp($queryKey, 'debug') === 0) {
            return true;
        }
    }
    return false;
}

function ds_build_coil_select_sql($whereClause) {
    $slabMatch = "b.SLAB_ID = RPAD(a.DCM_CTX_POS33_COILIDSTR2, 20)";
    $finishTimeQuery = "SELECT MAX(c.FINISH_TIME) FROM REPDB.SLAB_DATA c WHERE c.SLAB_ID = RPAD(a.DCM_CTX_POS33_COILIDSTR2, 20)";
    $latestSlabMatch = $slabMatch . " AND b.FINISH_TIME = (" . $finishTimeQuery . ")";
    $coilIDQuery = "SELECT MAX(b.SDI_COIL_ID) FROM REPDB.SLAB_DATA b WHERE " . $latestSlabMatch;
    $slabOrderQuery = "SELECT MAX(b.ID_LABEL) FROM REPDB.SLAB_DATA b WHERE " . $latestSlabMatch;
    $slabDataCountQuery = "SELECT COUNT(*) FROM REPDB.SLAB_DATA b WHERE " . $latestSlabMatch;
    $L2ODQuery = "SELECT MAX(p.STRAPCIRCHSM) FROM REPDB.PDI_DATA p WHERE p.SLABORDERNO = (" . $slabOrderQuery . ")";
    $L2IDQuery = "SELECT MAX(p.STRAPEYEHSM) FROM REPDB.PDI_DATA p WHERE p.SLABORDERNO = (" . $slabOrderQuery . ")";
    $pdiCountQuery = "SELECT COUNT(*) FROM REPDB.PDI_DATA p WHERE p.SLABORDERNO = (" . $slabOrderQuery . ")";

    $baseQuery  = "SELECT DISTINCT MAX(a.DAANTI) AS EPOCH, a.DCM_CTX_POS33_COILIDSTR2 AS SLABID, ";
    $baseQuery .= "(" . $coilIDQuery . ") AS COILID, (" . $slabOrderQuery . ") AS SLABORDERNUM, ";
    $baseQuery .= "(" . $L2ODQuery . ") AS L2OD, (" . $L2IDQuery . ") AS L2ID, ";
    $baseQuery .= "(" . $slabDataCountQuery . ") AS SLAB_DATA_COUNT, (" . $pdiCountQuery . ") AS PDI_DATA_COUNT ";
    $baseQuery .= "FROM REPDB.CTS_HISTORY a WHERE " . $whereClause . " ";
    $baseQuery .= "GROUP BY a.DCM_CTX_POS33_COILIDSTR2";
    return $baseQuery;
}

function ds_build_coil_query($shiftBegin, $shiftEnd, $liveMode = false) {
    if ($liveMode) {
        // Live mode is a rolling feed, not a shift report. Keep it bounded to a
        // recent server-time window so the query can find the latest 20 coils
        // without scanning the full CTS history table.
        $recentBegin = time() - (72 * 60 * 60);
        $baseQuery = ds_build_coil_select_sql(
            "a.DAANTI >= {$recentBegin} " .
            "AND (a.DCM_CTX_POS33_COILIDSTR2 LIKE 'A%' OR a.DCM_CTX_POS33_COILIDSTR2 LIKE 'B%')"
        );
        return "SELECT * FROM (" . $baseQuery . " ORDER BY MAX(a.DAANTI) DESC) WHERE ROWNUM <= 20 ORDER BY EPOCH DESC";
    }

    $baseQuery = ds_build_coil_select_sql(
        "a.DAANTI BETWEEN {$shiftBegin} AND {$shiftEnd} " .
        "AND (a.DCM_CTX_POS33_COILIDSTR2 LIKE 'A%' OR a.DCM_CTX_POS33_COILIDSTR2 LIKE 'B%')"
    );

    return $baseQuery . " ORDER BY MAX(a.DAANTI) ASC";
}

function ds_fetch_coil_list($repdb, $shiftBegin, $shiftEnd, $liveMode = false) {
    $query = ds_build_coil_query($shiftBegin, $shiftEnd, $liveMode);
    $statement = OCI_Parse($repdb, $query);
    if (!$statement) {
        $error = OCI_Error($repdb);
        return array('ok' => false, 'message' => 'Parse Error: ' . $error['message']);
    }

    $result = OCI_Execute($statement, OCI_DEFAULT);
    if (!$result) {
        $error = OCI_Error($statement);
        return array('ok' => false, 'message' => 'Execution Error: ' . $error['message']);
    }

    $markerTimes = array();
    $slabIDs = array();
    $coilIDs = array();
    $slabOrderNums = array();
    $L2ODs = array();
    $L2IDs = array();
    $duplicateSourceFlags = array();

    while ($row = OCI_Fetch_Array($statement, OCI_BOTH)) {
        $markerTimes[] = strftime('%H:%M:%S', $row['EPOCH']);
        $slabIDs[] = $row['SLABID'];
        $coilIDs[] = $row['COILID'];
        $slabOrderNums[] = trim($row['SLABORDERNUM']);
        $L2ODs[] = $row['L2OD'];
        $L2IDs[] = $row['L2ID'];
        $slabDataCount = isset($row['SLAB_DATA_COUNT']) ? intval($row['SLAB_DATA_COUNT']) : 0;
        $pdiDataCount = isset($row['PDI_DATA_COUNT']) ? intval($row['PDI_DATA_COUNT']) : 0;
        $duplicateSourceFlags[] = ($slabDataCount > 1 || $pdiDataCount > 1);
    }

    return array(
        'ok' => true,
        'markerTimes' => $markerTimes,
        'slabIDs' => $slabIDs,
        'coilIDs' => $coilIDs,
        'slabOrderNums' => $slabOrderNums,
        'L2ODs' => $L2ODs,
        'L2IDs' => $L2IDs,
        'duplicateSourceFlags' => $duplicateSourceFlags,
        'numCoils' => count($slabOrderNums)
    );
}

function ds_pick_ordered_value($preferredRaw, $fallbackRaw, $incidentCode) {
    $raw = $preferredRaw;
    if ($raw === null || $raw === '') {
        $raw = $fallbackRaw;
    }
    if ($raw === null || $raw === '') {
        return '';
    }
    return (string)ConvertStrapCode($raw, $incidentCode);
}

function ds_evaluate_band($date, $repdb, $l2FBLink, $report, $l3Raw, $l2Raw, $duplicateState, $band) {
    $bands = array(
        'od1' => array(3, '1.25-inch OD'),
        'od2' => array(5, '2-inch OD'),
        'id' => array(6, 'ID')
    );
    list($incidentCode, $name) = $bands[$band];

    $noBandsOrdered = $duplicateState['ordered' . strtoupper($band)] === '0';
    $override = '';
    if ($noBandsOrdered) {
        // The OD machine command is already a count, while the ID command is encoded.
        $setup = ConvertStrapCode(CTSReportRequestedRawValue($report, $incidentCode), $incidentCode);
        $commandKey = $incidentCode === 6 ? 'IDStrapCodeNew' : 'ODStrapCodeNew';
        $commandRaw = isset($report[$commandKey]) ? $report[$commandKey] : 0;
        $command = $incidentCode === 6 ? ConvertStrapCode($commandRaw, $incidentCode) : (int)$commandRaw;
        $started = isset($report['Flags1']) && ((int)$report['Flags1'] & 1) !== 0;
        if (ConvertStrapCode($l2Raw, $incidentCode) !== 0 || $setup !== 0 || $command !== 0) {
            $override = 'Band request changed after the order.';
        } elseif ($started) {
            $override = 'An unexpected banding cycle started.';
        }
    }

    $hasDuplicateReports = CTSReportHasDuplicates($report);
    $uncertain = !$hasDuplicateReports && $duplicateState[$band . 'Uncertain'];
    if ($hasDuplicateReports) {
        $status = CTSReportDuplicateStatus($report, $name);
    } else {
        $status = $noBandsOrdered ? null : $duplicateState[$band . 'Status'];
        if ($status === null) {
            $status = CTSProcessBandWithValues($date, $repdb, $l2FBLink, $report, $incidentCode, $l3Raw, $l2Raw);
        }
    }

    $good = $status === 'No Error' || $status === 'No Bands';
    $simpleStatus = CTSFormatStatus($status, $incidentCode);
    if ($noBandsOrdered) {
        $uncertain = !$good || $override !== '';
        $simpleStatus = $uncertain ? 'No Bands<br>Machine Settings Conflict' : 'No Bands';
        if ($override !== '') {
            $status = 'No Bands Ordered<br>' . $override . ($good ? '' : '<br>' . $status);
        } elseif ($good) {
            $status = 'No Bands';
        }
    }

    return array(
        'simpleStatus' => $simpleStatus,
        'status' => $status,
        'good' => $good || $noBandsOrdered,
        'uncertain' => $uncertain,
        'countsTowardSummary' => !$noBandsOrdered && $status !== 'No Bands'
    );
}

function ds_empty_summary() {
    return array(
        'type' => 'summary',
        'numCoils' => 0,
        'numBadCoils' => 0,
        'numBadOD1' => 0,
        'numOD1Den' => 0,
        'numBadOD2' => 0,
        'numOD2Den' => 0,
        'numBadID' => 0,
        'numIDDen' => 0,
        'rowsProcessed' => 0
    );
}

function ds_empty_counters() {
    return array(
        'numBad1InchOD' => 0,
        'numBad2InchOD' => 0,
        'numBadID' => 0,
        'numBadCoils' => 0,
        'numOD1Den' => 0,
        'numOD2Den' => 0,
        'numIDDen' => 0
    );
}

function ds_build_warning_row($warningMessage) {
    return array(
        'type' => 'row',
        'i' => -1,
        'isWarning' => 1,
        'tProcMs' => 0,
        'time' => '',
        'coil' => 'Tracking / report alignment warning',
        'od1StatusHtml' => ds_escape_with_br(
            "A CTS report count mismatch was detected.\n" .
            "There may have been a coil tracking issue during this shift.\n" .
            "Some results may be incomplete or inaccurate.\n\n" .
            $warningMessage
        ),
        'od2StatusHtml' => '',
        'idStatusHtml' => '',
        'od1Good' => 0,
        'od2Good' => 0,
        'idGood' => 0,
        'numCoils' => 0,
        'numBadCoils' => 0,
        'numBadOD1' => 0,
        'numOD1Den' => 0,
        'numBadOD2' => 0,
        'numOD2Den' => 0,
        'numBadID' => 0,
        'numIDDen' => 0,
        'rowsProcessed' => 0
    );
}

function ds_process_one_coil_row($date, $repdb, $l3link, $l2FBLink, &$state, $i) {
    $numCoils = count($state['slabOrderNums']);
    if ($i < 0 || $i >= $numCoils) {
        return array('ok' => false, 'message' => 'Row index out of range.');
    }

    $t0 = microtime(true);

    $slabID = $state['slabIDs'][$i];
    $coilID = $state['coilIDs'][$i];
    $slabOrderNum = $state['slabOrderNums'][$i];

    $L3Data = GetL3Data($l3link, $slabOrderNum);
    $L3OD = ($L3Data !== false && isset($L3Data[0])) ? $L3Data[0] : null;
    $L3ID = ($L3Data !== false && isset($L3Data[1])) ? $L3Data[1] : null;

    $ctsState = isset($state['ctsState']) && is_array($state['ctsState']) ? $state['ctsState'] : array();
    $coilReports = ResolveCTSReportsForCoil($repdb, $slabID, $coilID, $ctsState);
    $state['ctsState'] = $ctsState;

    if ($coilReports === false || !is_array($coilReports)) {
        $coilReports = array(
            MakeMissingCTSReport($slabID, $coilID, 3),
            MakeMissingCTSReport($slabID, $coilID, 5),
            MakeMissingCTSReport($slabID, $coilID, 6)
        );
    }

    $OD1InchReport = $coilReports[0];
    $OD2InchReport = $coilReports[1];
    $IDReport = $coilReports[2];

    $orderedOD1 = ds_pick_ordered_value($L3OD, $state['L2ODs'][$i], 3);
    $orderedOD2 = ds_pick_ordered_value($L3OD, $state['L2ODs'][$i], 5);
    $orderedID = ds_pick_ordered_value($L3ID, $state['L2IDs'][$i], 6);
    $duplicateState = CTSProcessCoilWithDuplicateOrders(
        $date,
        $repdb,
        $l3link,
        $l2FBLink,
        $slabID,
        array('od1' => $OD1InchReport, 'od2' => $OD2InchReport, 'id' => $IDReport),
        array('orderedOD1' => $orderedOD1, 'orderedOD2' => $orderedOD2, 'orderedID' => $orderedID),
        isset($state['duplicateSourceFlags'][$i]) && $state['duplicateSourceFlags'][$i]
    );
    $orderedOD1 = $duplicateState['orderedOD1'];
    $orderedOD2 = $duplicateState['orderedOD2'];
    $orderedID = $duplicateState['orderedID'];

    $od1 = ds_evaluate_band($date, $repdb, $l2FBLink, $OD1InchReport, $L3OD, $state['L2ODs'][$i], $duplicateState, 'od1');
    $od2 = ds_evaluate_band($date, $repdb, $l2FBLink, $OD2InchReport, $L3OD, $state['L2ODs'][$i], $duplicateState, 'od2');
    $id = ds_evaluate_band($date, $repdb, $l2FBLink, $IDReport, $L3ID, $state['L2IDs'][$i], $duplicateState, 'id');

    if (!isset($state['counters']) || !is_array($state['counters'])) {
        $state['counters'] = ds_empty_counters();
    }

    $foundBad = false;
    $sourceWarning = $duplicateState['sourceWarning'];

    if ($od1['countsTowardSummary']) {
        $state['counters']['numOD1Den']++;
        if (!$od1['good']) {
            $state['counters']['numBad1InchOD']++;
            if (!$foundBad) {
                $state['counters']['numBadCoils']++;
                $foundBad = true;
            }
        }
    }

    if ($od2['countsTowardSummary']) {
        $state['counters']['numOD2Den']++;
        if (!$od2['good']) {
            $state['counters']['numBad2InchOD']++;
            if (!$foundBad) {
                $state['counters']['numBadCoils']++;
                $foundBad = true;
            }
        }
    }

    if ($id['countsTowardSummary']) {
        $state['counters']['numIDDen']++;
        if (!$id['good']) {
            $state['counters']['numBadID']++;
            if (!$foundBad) {
                $state['counters']['numBadCoils']++;
                $foundBad = true;
            }
        }
    }

    $t1 = microtime(true);

    $row = array(
        'type' => 'row',
        'i' => (int)$i,
        'rowKey' => (string)($slabID . '|' . $coilID),
        'tProcMs' => (int)round(($t1 - $t0) * 1000.0),
        'time' => $state['markerTimes'][$i],
        'coil' => trim($slabID . ' ' . $coilID),
        'sourceWarning' => $sourceWarning,
        'orderedOD1' => $orderedOD1,
        'orderedOD2' => $orderedOD2,
        'orderedID' => $orderedID,
        'od1StatusHtml' => ds_escape_with_br($od1['simpleStatus']),
        'od1VerboseStatusHtml' => ds_escape_with_br($od1['status']),
        'od2StatusHtml' => ds_escape_with_br($od2['simpleStatus']),
        'od2VerboseStatusHtml' => ds_escape_with_br($od2['status']),
        'idStatusHtml' => ds_escape_with_br($id['simpleStatus']),
        'idVerboseStatusHtml' => ds_escape_with_br($id['status']),
        'od1Uncertain' => $od1['uncertain'] ? 1 : 0,
        'od2Uncertain' => $od2['uncertain'] ? 1 : 0,
        'idUncertain' => $id['uncertain'] ? 1 : 0,
        'od1Good' => $od1['good'] ? 1 : 0,
        'od2Good' => $od2['good'] ? 1 : 0,
        'idGood' => $id['good'] ? 1 : 0,
        'numCoils' => (int)($i + 1),
        'numBadCoils' => (int)$state['counters']['numBadCoils'],
        'numBadOD1' => (int)$state['counters']['numBad1InchOD'],
        'numOD1Den' => (int)$state['counters']['numOD1Den'],
        'numBadOD2' => (int)$state['counters']['numBad2InchOD'],
        'numOD2Den' => (int)$state['counters']['numOD2Den'],
        'numBadID' => (int)$state['counters']['numBadID'],
        'numIDDen' => (int)$state['counters']['numIDDen'],
        'rowsProcessed' => (int)($i + 1)
    );

    if (!empty($state['debugMode'])) {
        $row['debugReports'] = array(
            'od1' => MakeCTSDebugReport($OD1InchReport),
            'od2' => MakeCTSDebugReport($OD2InchReport),
            'id' => MakeCTSDebugReport($IDReport)
        );
    }

    return array('ok' => true, 'row' => $row);
}
