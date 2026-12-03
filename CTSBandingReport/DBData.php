<?php
require_once __DIR__ . '/CTSFeatureGates.php';

function CTSAddSimpleStatusLine(&$lines, $line) {
	if($line !== '' && !in_array($line, $lines, true)) {
		$lines[] = $line;
	}
}

function CTSFormatStatus($status, $incidentCode, $isVerbose = false) {
	if($isVerbose || $status === 'No Error' || $status === 'No Bands') {
		return $status;
	}

	$incidentCode = intval($incidentCode);
	$banderName = ($incidentCode === 3) ? '1.25" OD' : (($incidentCode === 5) ? '2" OD' : 'ID');
	$rawLines = preg_split('/<br\s*\/?>/i', (string)$status);
	$simpleLines = array();

	foreach($rawLines as $rawLine) {
		$line = trim($rawLine);
		if($line === '') {
			continue;
		}

		if(strpos($line, 'Missing ') === 0 && strpos($line, ' CTS report.') !== false) {
			CTSAddSimpleStatusLine($simpleLines, $banderName . ' report data missing');
			continue;
		}
		if($line === 'Possible coil tracking/report alignment issue.') {
			continue;
		}
		if(preg_match('/^Pulpit HMI Edit From (.+) To (.+) Band\(s\)\.$/', $line, $matches)) {
			CTSAddSimpleStatusLine($simpleLines, 'Pulpit HMI changed band count: ' . $matches[1] . ' to ' . $matches[2]);
			continue;
		}
		if(strpos($line, 'L3/L2 Comm Error:') === 0 || strpos($line, 'L2/L1 Comm Error:') === 0 || strpos($line, 'L1 Override:') === 0 || strpos($line, 'Manual Override:') === 0) {
			CTSAddSimpleStatusLine($simpleLines, 'Requested bands did not match order');
			continue;
		}
		if($line === 'Selected Manual From Pulpit HMI.') {
			CTSAddSimpleStatusLine($simpleLines, 'Pulpit manual selection differed from setup');
			continue;
		}
		if(preg_match('/Unable To Apply ([^ ]+) Bands/i', $line, $matches)) {
			CTSAddSimpleStatusLine($simpleLines, 'Selected heads/positions cannot apply ' . $matches[1] . ' bands');
			continue;
		}
		if(preg_match('/^L1 Asked For Impossible Amount Of Bands: (.+)$/', $line, $matches)) {
			CTSAddSimpleStatusLine($simpleLines, 'Invalid band request: ' . $matches[1]);
			continue;
		}

		$simpleMap = array(
			'Not Selected From Pulpit' => 'Bander deselected at pulpit',
			'Gate Opened' => 'Safety gate open',
			'Lost Communications' => 'Bander communication lost',
			'Never Released By Walking Beam' => 'Walking beam did not release bander',
			'Head 1 Out Of Bands' => 'Head 1 out of bands',
			'Head 1 Out Of Clips' => 'Head 1 out of clips',
			'Head 2 Out Of Bands' => 'Head 2 out of bands',
			'Head 2 Out Of Clips' => 'Head 2 out of clips',
			'Not In Automatic From Local HMI' => 'Local HMI not in Auto',
			'Not In Remote From Local HMI' => 'Local HMI not in Remote',
			'E-Stop Occurred In Cycle' => 'Bander E-stop during cycle',
			'Walking Beam E-Stop Occurred In Cycle' => 'Walking beam E-stop during cycle',
			'Safe Stop/Fault Occurred In Cycle' => 'Bander fault or safe stop',
			'Fault Occurred In Cycle' => 'Bander fault during cycle',
			'In Service Mode' => 'Local HMI in Service mode',
			'Not Ready At Start Of Cycle' => 'Bander not ready',
			'A-Line Not Selected From Pulpit' => 'A-line deselected at pulpit',
			'B-Line Not Selected From Pulpit' => 'B-line deselected at pulpit',
			'Invalid Slab ID - Unable To Determine If Selected From Pulpit' => 'Coil line could not be identified',
			'Potentially No Machines Available.' => 'No ID bander may have been available',
			'Spinner Rolls May Be Interlocked / Safety Gate May Be Unlocked At Either Bander.' => 'Possible ID bander safety gate issue',
			'West Bander Could Not Run Because Its Lasers Were Blocked.' => 'West ID bander path blocked',
			'East Bander Could Not Run Because Its Lasers Were Blocked.' => 'East ID bander path blocked',
			'Neither Bander Was Available.' => 'No ID bander available',
			'The Requested Number Of Bands May Not Have Been Applied.' => 'Requested bands may not have been applied',
			'The West Bander was not in automatic mode.' => 'West local HMI not in Auto',
			'The West Bander was not in remote mode.' => 'West local HMI not in Remote',
			'Communication with the West Bander was lost.' => 'West bander communication lost',
			'The West Bander had an emergency stop active.' => 'West bander E-stop active',
			'The West Bander had an active fault.' => 'West bander fault active',
			'The West Bander safety gate was open.' => 'West bander safety gate open',
			'The East Bander was not in automatic mode.' => 'East local HMI not in Auto',
			'The East Bander was not in remote mode.' => 'East local HMI not in Remote',
			'Communication with the East Bander was lost.' => 'East bander communication lost',
			'The East Bander had an emergency stop active.' => 'East bander E-stop active',
			'The East Bander had an active fault.' => 'East bander fault active',
			'The East Bander safety gate was open.' => 'East bander safety gate open',
			'Incorrect Number Of Cycles Detected' => 'Banding cycle count did not match request',
			'Before bugfix affecting cycle count, verify with cameras if needed' => 'Verify band count with cameras',
			'Lasers may be misaligned' => 'Check ID bander lasers',
			'Possibly Due To Narrow Coil.' => ''
		);

		if(array_key_exists($line, $simpleMap)) {
			CTSAddSimpleStatusLine($simpleLines, $simpleMap[$line]);
		}else {
			CTSAddSimpleStatusLine($simpleLines, $line);
		}
	}

	return implode('<br>', $simpleLines) . (count($simpleLines) > 0 ? '<br>' : '');
}

function GetL3Data($l3link, $slabOrderNum) {
	$slabOrderNum = str_replace("'", "''", $slabOrderNum);
	$query = "SELECT STRAPCIRCHSM, STRAPEYEHSM FROM PDI.DBO.HRM_COIL_PRIMARY_DATA (NOLOCK) WHERE PK = ";
	$query = $query . "(SELECT MAX(PK) FROM PDI.DBO.HRM_COIL_PRIMARY_DATA (NOLOCK) WHERE L3SlabOrderNo='{$slabOrderNum}')";
	$result = mssql_query($query, $l3link);
	if (!$result) {
		$errorMessage = mssql_get_last_message();
		echo "Error executing query: $errorMessage";
	}
	if ($row = mssql_fetch_row($result)) {
		$L3Data = array();
		$L3Data[] = $row[0];
		$L3Data[] = $row[1];
		return $L3Data;
	}
	return false;
}

function CTSHasSourceValue($value) {
    return $value !== null && trim((string)$value) !== '';
}

function CTSFetchCoilOrderCandidates($repdb, $l3link, $slabID) {
    $slabKey = trim((string)$slabID);
    if($slabKey === '') {
        return array();
    }

    $escapedSlab = EscapeOracleLiteral($slabKey);
    $query = "
        SELECT b.SDI_COIL_ID, b.ID_LABEL, b.FINISH_TIME,
               p.STRAPCIRCHSM, p.STRAPEYEHSM
        FROM REPDB.SLAB_DATA b
        LEFT JOIN REPDB.PDI_DATA p ON p.SLABORDERNO = b.ID_LABEL
        WHERE b.SLAB_ID = RPAD('" . $escapedSlab . "', 20)
          AND b.FINISH_TIME = (
              SELECT MAX(c.FINISH_TIME)
              FROM REPDB.SLAB_DATA c
              WHERE c.SLAB_ID = RPAD('" . $escapedSlab . "', 20)
          )
        ORDER BY b.SDI_COIL_ID, b.ID_LABEL
    ";

    $statement = OCI_Parse($repdb, $query);
    if(!$statement || !OCI_Execute($statement, OCI_DEFAULT)) {
        return false;
    }

    $rows = array();
    $orders = array();
    while($row = OCI_Fetch_Array($statement, OCI_BOTH)) {
        $coilID = isset($row['SDI_COIL_ID']) ? trim((string)$row['SDI_COIL_ID']) : '';
        $orderID = isset($row['ID_LABEL']) ? trim((string)$row['ID_LABEL']) : '';
        $l2OD = isset($row['STRAPCIRCHSM']) ? $row['STRAPCIRCHSM'] : null;
        $l2ID = isset($row['STRAPEYEHSM']) ? $row['STRAPEYEHSM'] : null;
        $rowKey = $coilID . "\x1f" . $orderID . "\x1f" . (string)$l2OD . "\x1f" . (string)$l2ID;
        if(isset($rows[$rowKey])) {
            continue;
        }
        $rows[$rowKey] = array(
            'coilID' => $coilID,
            'orderID' => $orderID,
            'l2OD' => $l2OD,
            'l2ID' => $l2ID
        );
        if($orderID !== '') {
            $orders[$orderID] = true;
        }
    }

    $l3ByOrder = array();
    foreach($orders as $orderID => $unused) {
        $l3ByOrder[$orderID] = GetL3Data($l3link, $orderID);
    }

    $candidates = array();
    foreach($rows as $row) {
        $l3Data = isset($l3ByOrder[$row['orderID']]) ? $l3ByOrder[$row['orderID']] : false;
        $l3OD = ($l3Data !== false && isset($l3Data[0])) ? $l3Data[0] : null;
        $l3ID = ($l3Data !== false && isset($l3Data[1])) ? $l3Data[1] : null;
        $effectiveOD = CTSHasSourceValue($l3OD) ? $l3OD : $row['l2OD'];
        $effectiveID = CTSHasSourceValue($l3ID) ? $l3ID : $row['l2ID'];
        $odUsesL2 = !CTSHasSourceValue($l3OD) && CTSHasSourceValue($row['l2OD']);
        $idUsesL2 = !CTSHasSourceValue($l3ID) && CTSHasSourceValue($row['l2ID']);
        $candidateKey = $row['coilID'] . "\x1f" . $row['orderID'] . "\x1f" . (string)$effectiveOD . "\x1f" . (string)$effectiveID . "\x1f" . ($odUsesL2 ? '1' : '0') . ($idUsesL2 ? '1' : '0');
        $candidates[$candidateKey] = array(
            'coilID' => $row['coilID'],
            'orderID' => $row['orderID'],
            'effectiveOD' => $effectiveOD,
            'effectiveID' => $effectiveID,
            'odUsesL2' => $odUsesL2,
            'idUsesL2' => $idUsesL2
        );
    }

    return array_values($candidates);
}

function CTSSortOrderedValues($values) {
    $unique = array();
    foreach($values as $value) {
        $unique[(string)$value] = $value;
    }
    $values = array_values($unique);
    usort($values, function($left, $right) {
        if($left === 'Unknown') { return 1; }
        if($right === 'Unknown') { return -1; }
        if(is_numeric($left) && is_numeric($right)) {
            $leftNumber = (float)$left;
            $rightNumber = (float)$right;
            if($leftNumber == $rightNumber) { return 0; }
            return ($leftNumber < $rightNumber) ? -1 : 1;
        }
        return strcmp((string)$left, (string)$right);
    });
    return $values;
}

function CTSProcessBandWithValues($date, $repdb, $l2FBLink, $report, $incidentCode, $l3Raw, $l2Raw) {
    if($incidentCode == 3) {
        return ProcessOD1Inch($date, $repdb, $l2FBLink, $report, $l3Raw, $l2Raw);
    }
    if($incidentCode == 5) {
        return ProcessOD2Inch($date, $repdb, $l2FBLink, $report, $l3Raw, $l2Raw);
    }
    return ProcessID($date, $repdb, $l2FBLink, $report, $l3Raw, $l2Raw);
}

function CTSReportRequestedRawValue($report, $incidentCode) {
    if(!is_array($report)) {
        return 0;
    }
    if($incidentCode == 3 || $incidentCode == 5) {
        return isset($report['ODStrapCode']) ? $report['ODStrapCode'] : 0;
    }
    return isset($report['IDStrapCode']) ? $report['IDStrapCode'] : 0;
}

function CTSEvaluateDuplicateOrderBand($date, $repdb, $l2FBLink, $report, $incidentCode, $candidates) {
    $rawValues = array();
    $displayValues = array();
    $hasUnknown = false;
    $usesL2Fallback = false;

    foreach($candidates as $candidate) {
        $raw = ($incidentCode == 6) ? $candidate['effectiveID'] : $candidate['effectiveOD'];
        if(($incidentCode == 6 && !empty($candidate['idUsesL2'])) || ($incidentCode != 6 && !empty($candidate['odUsesL2']))) {
            $usesL2Fallback = true;
        }
        if(!CTSHasSourceValue($raw)) {
            $hasUnknown = true;
            $displayValues[] = 'Unknown';
            continue;
        }
        $display = ConvertStrapCode($raw, $incidentCode);
        $displayValues[] = $display;
        $rawValues[(string)$display] = $raw;
    }

    $displayValues = CTSSortOrderedValues($displayValues);
    $isAmbiguous = $hasUnknown || $usesL2Fallback || count($rawValues) > 1;

    if(!$isAmbiguous && count($rawValues) === 1) {
        $raw = reset($rawValues);
        return array(
            'status' => CTSProcessBandWithValues($date, $repdb, $l2FBLink, $report, $incidentCode, $raw, $raw),
            'uncertain' => false,
            'orderedValues' => $displayValues
        );
    }

    $statuses = array();
    foreach($rawValues as $raw) {
        $statuses[] = CTSProcessBandWithValues($date, $repdb, $l2FBLink, $report, $incidentCode, $raw, $raw);
    }
    if($hasUnknown) {
        $requestedRaw = CTSReportRequestedRawValue($report, $incidentCode);
        $statuses[] = CTSProcessBandWithValues(
            $date,
            $repdb,
            $l2FBLink,
            $report,
            $incidentCode,
            $requestedRaw,
            $requestedRaw
        );
    }

    $hasPossiblePass = false;
    foreach($statuses as $status) {
        if($status === 'No Error' || $status === 'No Bands') {
            $hasPossiblePass = true;
            break;
        }
    }

    $valueText = implode(', ', $displayValues);
    if($hasPossiblePass) {
        if($usesL2Fallback && count($rawValues) === 1 && !$hasUnknown) {
            $uncertainStatus = 'L3 ordered value unavailable for at least one duplicate order.<br>L2 requested ' . $valueText . ' band(s), and the cycle adhered to that request.<br>';
        }else if($hasUnknown && count($rawValues) <= 1) {
            $uncertainStatus = 'A duplicate order has no available ordered band value.<br>The cycle is valid for the available candidate value: ' . $valueText . '.<br>';
        }else {
            $uncertainStatus = 'Duplicate coil orders request ' . $valueText . ' band(s).<br>The cycle matches at least one possible order, but the correct order cannot be determined.<br>';
        }
        return array(
            'status' => $uncertainStatus,
            'uncertain' => true,
            'orderedValues' => $displayValues
        );
    }

    $status = count($statuses) > 0 ? $statuses[0] : 'Ordered band count unavailable.<br>';
    $status .= 'Duplicate coil order candidates: ' . $valueText . ' band(s).<br>';
    return array(
        'status' => $status,
        'uncertain' => false,
        'orderedValues' => $displayValues
    );
}

function CTSProcessCoilWithDuplicateOrders($date, $repdb, $l3link, $l2FBLink, $slabID, $reports, $defaults, $checkDuplicates) {
    $result = array(
        'sourceWarning' => '',
        'orderedOD1' => $defaults['orderedOD1'],
        'orderedOD2' => $defaults['orderedOD2'],
        'orderedID' => $defaults['orderedID'],
        'od1Status' => null,
        'od2Status' => null,
        'idStatus' => null,
        'od1Uncertain' => false,
        'od2Uncertain' => false,
        'idUncertain' => false
    );

    if(!$checkDuplicates) {
        return $result;
    }

    $candidates = CTSFetchCoilOrderCandidates($repdb, $l3link, $slabID);
    if($candidates === false || count($candidates) <= 1) {
        return $result;
    }

    $result['sourceWarning'] = 'Duplicate Coil Orders';
    $incidentMap = array(
        'od1' => array(3, $reports['od1']),
        'od2' => array(5, $reports['od2']),
        'id' => array(6, $reports['id'])
    );

    foreach($incidentMap as $key => $incidentData) {
        $evaluation = CTSEvaluateDuplicateOrderBand(
            $date, $repdb, $l2FBLink, $incidentData[1], $incidentData[0], $candidates
        );
        $values = $evaluation['orderedValues'];
        $result['ordered' . strtoupper($key)] = implode(',', $values);
        $result[$key . 'Status'] = $evaluation['status'];
        $result[$key . 'Uncertain'] = $evaluation['uncertain'];
    }

    return $result;
}

function VerifyL2($l3FBLink, $coilID, $incidentCode) {	
	$coilID = trim($coilID);
	$reqColumn = "";
	$actColumn = "";
	if($incidentCode == 3 || $incidentCode == 5) {
		$reqColumn = "reqnumofstrapscsm";
		$actColumn = "actnumofstrapsdonecsm";
	}else if($incidentCode == 6) {
		$reqColumn = "reqnumofstrapsesm";
		$actColumn = "actnumofstrapsdoneesm";
	}
	if($reqColumn == "" || $actColumn == "") {
		return false;
	}
	
	$reqStraps = -1;
	$query = "SELECT $reqColumn FROM RTDB.dbo.khefab_cocose WHERE coilid = '$coilID'";
	$result = mssql_query($query, $l3FBLink);
	if (!$result) {
		$errorMessage = mssql_get_last_message();
		echo "Error executing query: $errorMessage";
	}else {
		if ($row = mssql_fetch_row($result)) {
			$reqStraps = $row[0];
		}
	}
	if($reqStraps == -1) {
		return false;
	}
	
	$actStraps = -1;
	$query = "SELECT $actColumn FROM RTDB.dbo.khefab_cocore WHERE coilid = '$coilID'";
	$result = mssql_query($query, $l3FBLink);
	if (!$result) {
		$errorMessage = mssql_get_last_message();
		echo "Error executing query: $errorMessage";
	}else {
		if ($row = mssql_fetch_row($result)) {
			$actStraps = $row[0];
		}
	}
	if($actStraps == -1) {
		return false;
	}
	
	if($actStraps === $reqStraps) {
		return true;
	}
	return false;
}

function GetHMIEdits($repdb, $coilID, $banderPosition, $incidentCode) {
	/*
	//Table Columns
	//NOT LEVEL 1
	DAANTI
	SLAB_ID
	SDI_COIL_ID
	TSTAMP
	
	//LEVEL 1
	INCIDENT_CODE
	COIL_ID
	WB_POSITION
	OD_STRAP_CODE
	OD_STRAP_CODE_NEW
	ID_STRAP_CODE
	ID_STRAP_CODE_NEW
	FLAGS1
	FLAGS2
	ERR1
	ERR2
	SCRAP_LEN
	SMPL_LEN1
	SMPL_LEN2
	*/
	if($incidentCode == 3 || $incidentCode == 5) {
		$query = "SELECT OD_STRAP_CODE, OD_STRAP_CODE_NEW, WB_POSITION FROM REPDB.CTS_REPORT ";
		$query .= "WHERE INCIDENT_CODE = 1 AND COIL_ID = '$coilID' AND WB_POSITION <= $banderPosition ";
		$query .= "AND OD_STRAP_CODE != OD_STRAP_CODE_NEW ORDER BY WB_POSITION ASC, DAANTI ASC";
		//$coilID2 = trim($coilID);
		//$query = "SELECT * FROM REPDB.CTS_REPORT WHERE INCIDENT_CODE = 1 AND COIL_ID = '$coilID2'";
		//echo "<br>" . $coilID;
		$statement = OCI_Parse($repdb, $query);
		if(!$statement) {
			$error = OCI_Error($repdb);
			echo "Parse Error: " . $error['message'];
		}
		$result = OCI_Execute($statement, OCI_DEFAULT);
		if (!$result) {
			$error = OCI_Error($statement);
			echo "Execution error: " . $error['message'];
			exit;
		}
		if($result) {
			$oldODs = array();
			$newODs = array();
			$wbPos = array();
			while ($row = OCI_Fetch_Array($statement, OCI_BOTH)) {
				$oldODs[] = $row['OD_STRAP_CODE'];
				$newODs[] = $row['OD_STRAP_CODE_NEW'];
				$wbPos[] = $row['WB_POSITION'];
			}
			$ODs = array();
			$ODs[] = $oldODs;
			$ODs[] = $newODs;
			$ODs[] = $wbPos;
			return $ODs;
		}
	}else if($incidentCode == 6) {
		$query = "SELECT ID_STRAP_CODE, ID_STRAP_CODE_NEW, WB_POSITION FROM REPDB.CTS_REPORT ";
		$query .= "WHERE INCIDENT_CODE = 1 AND COIL_ID = '$coilID' AND WB_POSITION < $banderPosition ";
		$query .= "AND ID_STRAP_CODE != ID_STRAP_CODE_NEW ORDER BY WB_POSITION ASC, DAANTI ASC";
		$statement = OCI_Parse($repdb, $query);
		$result = OCI_Execute($statement, OCI_DEFAULT);
		if($result) {
			$oldIDs = array();
			$newIDs = array();
			$wbPos = array();
			while ($row = OCI_Fetch_Array($statement, OCI_BOTH)) {
				$oldIDs[] = $row['ID_STRAP_CODE'];
				$newIDs[] = $row['ID_STRAP_CODE_NEW'];
				$wbPos[] = $row['WB_POSITION'];
			}
			$IDs = array();
			$IDs[] = $oldIDs;
			$IDs[] = $newIDs;
			$IDs[] = $wbPos;
			return $IDs;
		}
	}
	return false;
	$query = "SELECT OD_STRAP_CODE, OD_STRAP_CODE_NEW, ID_STRAP_CODE, ID_STRAP_CODE_NEW FROM REPDB.CTS_REPORT ";
	$query .= "WHERE INCIDENT_CODE = 1 AND COIL_ID = '$coilID' AND WB_POSITION < $banderPosition ";
	$query .= "AND (OD_STRAP_CODE != OD_STRAP_CODE_NEW OR ID_STRAP_CODE != ID_STRAP_CODE_NEW)";
	$statement = OCI_Parse($repdb, $query);
	$result = OCI_Execute($statement, OCI_DEFAULT);
	if($result) {
		$oldODs = array();
		$newODs = array();
		$oldIDs = array();
		$newIDs = array();
		while ($row = OCI_Fetch_Array($statement, OCI_BOTH)) {
			$oldODs[] = $row['OD_STRAP_CODE'];
			$newODs[] = $row['OD_STRAP_CODE_NEW'];
			$oldIDs[] = $row['ID_STRAP_CODE'];
			$newIDs[] = $row['ID_STRAP_CODE_NEW'];
		}
	}else {
		return false;
	}
}

function PrintOracleTableColumns($oracleDB, $tableName) {
	$query = "SELECT COLUMN_NAME, DATA_TYPE, DATA_LENGTH FROM ALL_TAB_COLUMNS WHERE TABLE_NAME = '{$tableName}'";
	$statement = OCI_Parse($oracleDB, $query);
	OCI_Execute($statement, OCI_DEFAULT);
	while($row = OCI_Fetch_Array($statement, OCI_BOTH)) {
		echo $row[0] . ": " . $row[1] . "(" . $row[2] . ")";
		echo "<br>";
	}
}

function PrintSqlSrvTableColumns($sqlsrvDB, $tableName) {
	$query = "select Column_name from Information_schema.columns where Table_name like 'khefab_cocose'";
	$query = "SELECT COLUMN_NAME, DATA_TYPE FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_NAME = '{$tableName}'";
	$result = mssql_query($query, $sqlsrvDB);
	if (!$result) {
		$errorMessage = mssql_get_last_message();
		echo "Error executing query: $errorMessage";
	}else {
		while($row = mssql_fetch_row($result)) {
			echo $row[0] . ": " . $row[1];
			echo "<br>";
		}
	}
}

function PrintCTSReport($report) {
	echo "Incident Code: ";
	echo $report['IncidentCode'];
	echo "<br>";
	
	echo "Coil ID: ";
	echo $report['CoilID'];
	echo "<br>";
	
	echo "WB Position: ";
	echo $report['WBPosition'];
	echo "<br>";
	
	echo "OD Strap Code: ";
	echo $report['ODStrapCode'];
	echo "<br>";
	
	echo "OD Strap Code New: ";
	echo $report['ODStrapCodeNew'];
	echo "<br>";
	
	echo "ID Strap Code: ";
	echo $report['IDStrapCode'];
	echo "<br>";
	
	echo "ID Strap Code New: ";
	echo $report['IDStrapCodeNew'];
	echo "<br>";
	
	echo "Flags1: ";
	echo $report['Flags1'];
	echo "<br>";
	
	echo "Flags2: ";
	echo $report['Flags2'];
	echo "<br>";
	
	echo "Error1: ";
	echo $report['Error1'];
	echo "<br>";
	
	echo "Error2: ";
	echo $report['Error2'];
	echo "<br>";
	
	echo "Scrap Length: ";
	echo $report['ScrapLength'];
	echo "<br>";
	
	echo "Sample Length1: ";
	echo $report['SampleLength1'];
	echo "<br>";
	
	echo "Sample Length2: ";
	echo $report['SampleLength2'];
	echo "<br>";
}

function EscapeOracleLiteral($value) {
	return str_replace("'", "''", (string)$value);
}

function MakeCTSReportFromRow($row) {
	return array(
        'DuplicateCount' => isset($row['DUPLICATE_COUNT']) ? intval($row['DUPLICATE_COUNT']) : 1,
		'DAANTI' => isset($row['DAANTI']) ? $row['DAANTI'] : null,
		'SlabID' => $row['SLAB_ID'],
		'SDICoilID' => isset($row['SDI_COIL_ID']) ? $row['SDI_COIL_ID'] : null,
		'Timestamp' => isset($row['TSTAMP']) ? $row['TSTAMP'] : null,
		'IncidentCode' => $row['INCIDENT_CODE'],
		'CoilID' => $row['COIL_ID'],
		'WBPosition' => $row['WB_POSITION'],
		'ODStrapCode' => $row['OD_STRAP_CODE'],
		'ODStrapCodeNew' => $row['OD_STRAP_CODE_NEW'],
		'IDStrapCode' => $row['ID_STRAP_CODE'],
		'IDStrapCodeNew' => $row['ID_STRAP_CODE_NEW'],
		'Flags1' => $row['FLAGS1'],
		'Flags2' => $row['FLAGS2'],
		'Error1' => $row['ERR1'],
		'Error2' => $row['ERR2'],
		'ScrapLength' => $row['SCRAP_LEN'],
		'SampleLength1' => $row['SMPL_LEN1'],
		'SampleLength2' => $row['SMPL_LEN2']
	);
}

function MakeMissingCTSReport($slabID, $coilID, $incidentCode) {
	return array(
		'MissingReport' => true,
        'DuplicateCount' => 0,
		'DAANTI' => null,
		'SlabID' => $slabID,
		'SDICoilID' => null,
		'Timestamp' => null,
		'IncidentCode' => $incidentCode,
		'CoilID' => $coilID,
		'WBPosition' => null,
		'ODStrapCode' => null,
		'ODStrapCodeNew' => null,
		'IDStrapCode' => null,
		'IDStrapCodeNew' => null,
		'Flags1' => null,
		'Flags2' => null,
		'Error1' => null,
		'Error2' => null,
		'ScrapLength' => null,
		'SampleLength1' => null,
		'SampleLength2' => null
	);
}

function CTSReportHasDuplicates($report) {
    return is_array($report) && isset($report['DuplicateCount']) && intval($report['DuplicateCount']) > 1;
}

function CTSReportDuplicateStatus($report, $reportName) {
    $count = isset($report['DuplicateCount']) ? intval($report['DuplicateCount']) : 0;
    $timestamp = isset($report['DAANTI']) ? trim((string)$report['DAANTI']) : '';
    $status = 'Duplicate CTS reports detected: ' . $count . ' latest ' . $reportName . ' reports';
    if ($timestamp !== '') {
        $status .= ' share DAANTI ' . $timestamp;
    }
    return $status . '. This result was not evaluated.';
}

function AddCTSReportToMap(&$map, $report, $keyField) {
	if(!is_array($report) || !isset($report[$keyField]) || !isset($report['IncidentCode'])) {
		return;
	}

	$key = trim((string)$report[$keyField]);
	$incidentCode = intval($report['IncidentCode']);

	if($key == '') {
		return;
	}

	if(!isset($map[$key])) {
		$map[$key] = array();
	}

	$map[$key][$incidentCode] = $report;
}

function PickCTSReport($reportsBySlab, $reportsByCoil, $slabID, $coilID, $incidentCode) {
	$slabKey = trim((string)$slabID);
	$coilKey = trim((string)$coilID);
	$incidentCode = intval($incidentCode);

	if($slabKey != '' && isset($reportsBySlab[$slabKey]) && isset($reportsBySlab[$slabKey][$incidentCode])) {
		return $reportsBySlab[$slabKey][$incidentCode];
	}

	if($coilKey != '' && isset($reportsByCoil[$coilKey]) && isset($reportsByCoil[$coilKey][$incidentCode])) {
		return $reportsByCoil[$coilKey][$incidentCode];
	}

	return MakeMissingCTSReport($slabKey, $coilKey, $incidentCode);
}

function CheckCTSReportCounts($repdb, $slabIDs) {
	$incidentCodes = array(3, 5, 6);
	$counts = array(3 => 0, 5 => 0, 6 => 0);
	$numSlabIDs = count($slabIDs);

	if($numSlabIDs == 0) {
		return array(
			'ok' => true,
			'slowPath' => false,
			'warningMessage' => ''
		);
	}

	/*
	Count-only preflight. This is intentionally done before the full CTS report
	preload so a mismatch can be reported to the browser before any slow recovery
	or full corrected row construction begins.
	*/
	$query = "SELECT INCIDENT_CODE, COUNT(*) AS REPORT_COUNT FROM (";
	$query .= "SELECT INCIDENT_CODE, SLAB_ID, MAX(DAANTI) AS MAX_DAANTI ";
	$query .= "FROM REPDB.CTS_REPORT WHERE INCIDENT_CODE IN (";
	for($i = 0; $i < count($incidentCodes); $i++) {
		$query .= $incidentCodes[$i] . ", ";
	}
	$query = substr($query, 0, -2);
	$query .= ") AND SLAB_ID IN (";
	for($i = 0; $i < count($slabIDs); $i++) {
		$query .= "'" . EscapeOracleLiteral($slabIDs[$i]) . "', ";
	}
	$query = substr($query, 0, -2);
	$query .= ") GROUP BY INCIDENT_CODE, SLAB_ID) GROUP BY INCIDENT_CODE";

	$statement = OCI_Parse($repdb, $query);
	if(!$statement) {
		return false;
	}

	$result = OCI_Execute($statement, OCI_DEFAULT);
	if(!$result) {
		return false;
	}

	while($row = OCI_Fetch_Array($statement, OCI_BOTH)) {
		$incidentCode = intval($row['INCIDENT_CODE']);
		if(isset($counts[$incidentCode])) {
			$counts[$incidentCode] = intval($row['REPORT_COUNT']);
		}
	}

	if($counts[3] == $numSlabIDs && $counts[5] == $numSlabIDs && $counts[6] == $numSlabIDs) {
		return array(
			'ok' => true,
			'slowPath' => false,
			'warningMessage' => ''
		);
	}

	$message =
		"Slab IDs: " . $numSlabIDs .
		"\nOD 1 Inch Reports: " . $counts[3] .
		"\nOD 2 Inch Reports: " . $counts[5] .
		"\nID Reports: " . $counts[6];

	return array(
		'ok' => true,
		'slowPath' => true,
		'warningMessage' => $message
	);
}

function FullCTSReport($repdb, $l3link, $slabIDs, $slabOrders, $coilIDs = array()) {
	$reports = array();
	$OD1InchReports = array();
	$OD2InchReports = array();
	$IDReports = array();
	$incidentCodes = array(3, 5, 6);
	$error = false;
	$reportsBySlab = array();
	$reportsByCoil = array();

	if(count($slabIDs) == 0) {
		return array(
			'ok' => true,
			'slowPath' => false,
			'reports' => array(array(), array(), array())
		);
	}

	/*
	Fast path is intentionally the original bulk CTS lookup. It does not render rows;
	it only fetches the report set needed before the existing per-coil streaming loop.
	No slow COIL_ID recovery is performed here.
	*/
    $query = "SELECT r.*, (SELECT COUNT(*) FROM REPDB.CTS_REPORT duplicate_report WHERE duplicate_report.INCIDENT_CODE = r.INCIDENT_CODE AND duplicate_report.SLAB_ID = r.SLAB_ID AND duplicate_report.DAANTI = r.DAANTI) AS DUPLICATE_COUNT FROM REPDB.CTS_REPORT r INNER JOIN (SELECT INCIDENT_CODE, SLAB_ID, MAX(DAANTI) AS MAX_DAANTI FROM REPDB.CTS_REPORT WHERE INCIDENT_CODE IN (";
	for($i = 0; $i < count($incidentCodes); $i++) {
		$query .= $incidentCodes[$i] . ", ";
	}
	$query = substr($query, 0, -2);
	$query.= ") AND SLAB_ID IN (";
	for($i = 0; $i < count($slabIDs); $i++) {
		$query .= "'" . EscapeOracleLiteral($slabIDs[$i]) . "', ";
	}
	$query = substr($query, 0, -2);
	$query.= ") GROUP BY INCIDENT_CODE, SLAB_ID) max_reports ON r.INCIDENT_CODE = max_reports.INCIDENT_CODE AND r.SLAB_ID = max_reports.SLAB_ID AND r.DAANTI = max_reports.MAX_DAANTI";

	$statement = OCI_Parse($repdb, $query);
	if(!$statement) {
		return false;
	}

	$result = OCI_Execute($statement, OCI_DEFAULT);
	if(!$result) {
		return false;
	}

    $seenLatestReports = array();
    while($row = OCI_Fetch_Array($statement, OCI_BOTH)) {
		$report = MakeCTSReportFromRow($row);

		AddCTSReportToMap($reportsBySlab, $report, 'SlabID');
		AddCTSReportToMap($reportsByCoil, $report, 'CoilID');

        $reportKey = trim((string)$report['SlabID']) . '|' . intval($report['IncidentCode']);
        if(isset($seenLatestReports[$reportKey])) {
            continue;
        }
        $seenLatestReports[$reportKey] = true;

		if($report['IncidentCode'] == 3) {
			$OD1InchReports[] = $report;
		}else if($report['IncidentCode'] == 5) {
			$OD2InchReports[] = $report;
		}else if($report['IncidentCode'] == 6) {
			$IDReports[] = $report;
		}else {
			$error = true;
		}
	}

	$numOD1InchReports = count($OD1InchReports);
	$numOD2InchReports = count($OD2InchReports);
	$numIDReports = count($IDReports);
	$numSlabIDs = count($slabIDs);

	if(!$error && $numSlabIDs == $numOD1InchReports && $numSlabIDs == $numOD2InchReports && $numSlabIDs == $numIDReports) {
		$OD1InchReportsSorted = array();
		$OD2InchReportsSorted = array();
		$IDReportsSorted = array();

		for($i = 0; $i < $numSlabIDs; $i++) {
			for($j = 0; $j < count($OD1InchReports); $j++) {
				if(trim($OD1InchReports[$j]['SlabID']) == trim($slabIDs[$i])) {
					$OD1InchReportsSorted[] = $OD1InchReports[$j];
					unset($OD1InchReports[$j]);
					$OD1InchReports = array_values($OD1InchReports);
					break;
				}
			}

			for($j = 0; $j < count($OD2InchReports); $j++) {
				if(trim($OD2InchReports[$j]['SlabID']) == trim($slabIDs[$i])) {
					$OD2InchReportsSorted[] = $OD2InchReports[$j];
					unset($OD2InchReports[$j]);
					$OD2InchReports = array_values($OD2InchReports);
					break;
				}
			}

			for($j = 0; $j < count($IDReports); $j++) {
				if(trim($IDReports[$j]['SlabID']) == trim($slabIDs[$i])) {
					$IDReportsSorted[] = $IDReports[$j];
					unset($IDReports[$j]);
					$IDReports = array_values($IDReports);
					break;
				}
			}
		}

		if($numSlabIDs == count($OD1InchReportsSorted) && $numSlabIDs == count($OD2InchReportsSorted) && $numSlabIDs == count($IDReportsSorted)) {
			$reports[] = $OD1InchReportsSorted;
			$reports[] = $OD2InchReportsSorted;
			$reports[] = $IDReportsSorted;

			return array(
				'ok' => true,
				'slowPath' => false,
				'reports' => $reports
			);
		}
	}

	/*
	Mismatch path: return immediately with the already-loaded fast reports.
	DataStream.php emits the warning row immediately and then resolves/report-processes
	one coil per loop iteration so output continues streaming.
	*/
	$message =
		"Slab IDs: " . $numSlabIDs .
		" - OD 1 Inch Reports: " . $numOD1InchReports .
		" - OD 2 Inch Reports: " . $numOD2InchReports .
		" - ID Reports: " . $numIDReports;

	if($error) {
		$message .= " - Unexpected incident code found in CTS report query.";
	}

	return array(
		'ok' => true,
		'slowPath' => true,
		'warningMessage' => $message,
		'reportsBySlab' => $reportsBySlab,
		'reportsByCoil' => $reportsByCoil,
		'coilRecoveryQueried' => array()
	);
}

function ResolveCTSReportsForCoil($repdb, $slabID, $coilID, &$ctsState) {
	/*
	Mismatch/recovery path:
	Resolve exactly one coil inside the DataStream.php row loop.  Prefer SLAB_ID
	because the report-count mismatch is specifically about missing slab reports
	and SLAB_ID lookups are the natural/indexed access pattern for this table.
	Only fall back to COIL_ID for incident codes still missing after the SLAB_ID
	query, because COIL_ID is known to be slow on this legacy table.
	*/
	$slabKey = trim((string)$slabID);
	$coilKey = trim((string)$coilID);

	$reportsBySlab = array();
	$reportsByCoil = array();

	if($slabKey != '') {
		$query = "
            SELECT r.*,
                (SELECT COUNT(*) FROM REPDB.CTS_REPORT duplicate_report
                 WHERE duplicate_report.INCIDENT_CODE = r.INCIDENT_CODE
                 AND duplicate_report.SLAB_ID = r.SLAB_ID
                 AND duplicate_report.DAANTI = r.DAANTI) AS DUPLICATE_COUNT
			FROM REPDB.CTS_REPORT r
			INNER JOIN (
				SELECT INCIDENT_CODE, SLAB_ID, MAX(DAANTI) AS MAX_DAANTI
				FROM REPDB.CTS_REPORT
				WHERE INCIDENT_CODE IN (3, 5, 6)
				AND SLAB_ID = '" . EscapeOracleLiteral($slabKey) . "'
				GROUP BY INCIDENT_CODE, SLAB_ID
			) max_reports
				ON r.INCIDENT_CODE = max_reports.INCIDENT_CODE
				AND r.SLAB_ID = max_reports.SLAB_ID
				AND r.DAANTI = max_reports.MAX_DAANTI
		";

		$statement = OCI_Parse($repdb, $query);
		if($statement) {
			$result = OCI_Execute($statement, OCI_DEFAULT);
			if($result) {
				while($row = OCI_Fetch_Array($statement, OCI_BOTH)) {
					$report = MakeCTSReportFromRow($row);
					AddCTSReportToMap($reportsBySlab, $report, 'SlabID');
				}
			}
		}
	}

	$od1 = PickCTSReport($reportsBySlab, array(), $slabKey, $coilKey, 3);
	$od2 = PickCTSReport($reportsBySlab, array(), $slabKey, $coilKey, 5);
	$id  = PickCTSReport($reportsBySlab, array(), $slabKey, $coilKey, 6);

	$needCoilFallback = false;
	if(!is_array($od1) || !empty($od1['MissingReport'])) { $needCoilFallback = true; }
	if(!is_array($od2) || !empty($od2['MissingReport'])) { $needCoilFallback = true; }
	if(!is_array($id)  || !empty($id['MissingReport']))  { $needCoilFallback = true; }

	if($needCoilFallback && $coilKey != '') {
		$query = "
            SELECT r.*,
                (SELECT COUNT(*) FROM REPDB.CTS_REPORT duplicate_report
                 WHERE duplicate_report.INCIDENT_CODE = r.INCIDENT_CODE
                 AND TRIM(duplicate_report.COIL_ID) = TRIM(r.COIL_ID)
                 AND duplicate_report.DAANTI = r.DAANTI) AS DUPLICATE_COUNT
			FROM REPDB.CTS_REPORT r
			INNER JOIN (
				SELECT INCIDENT_CODE, TRIM(COIL_ID) AS COIL_ID, MAX(DAANTI) AS MAX_DAANTI
				FROM REPDB.CTS_REPORT
				WHERE INCIDENT_CODE IN (3, 5, 6)
				AND TRIM(COIL_ID) = '" . EscapeOracleLiteral($coilKey) . "'
				GROUP BY INCIDENT_CODE, TRIM(COIL_ID)
			) max_reports
				ON r.INCIDENT_CODE = max_reports.INCIDENT_CODE
				AND TRIM(r.COIL_ID) = max_reports.COIL_ID
				AND r.DAANTI = max_reports.MAX_DAANTI
		";

		$statement = OCI_Parse($repdb, $query);
		if($statement) {
			$result = OCI_Execute($statement, OCI_DEFAULT);
			if($result) {
				while($row = OCI_Fetch_Array($statement, OCI_BOTH)) {
					$report = MakeCTSReportFromRow($row);
					AddCTSReportToMap($reportsByCoil, $report, 'CoilID');
				}
			}
		}

		if(!is_array($od1) || !empty($od1['MissingReport'])) {
			$od1 = PickCTSReport(array(), $reportsByCoil, $slabKey, $coilKey, 3);
		}
		if(!is_array($od2) || !empty($od2['MissingReport'])) {
			$od2 = PickCTSReport(array(), $reportsByCoil, $slabKey, $coilKey, 5);
		}
		if(!is_array($id) || !empty($id['MissingReport'])) {
			$id = PickCTSReport(array(), $reportsByCoil, $slabKey, $coilKey, 6);
		}
	}

	return array($od1, $od2, $id);
}

function ProcessOD1Inch($date, $repdb, $l2FBLink, $OD1InchReport, $L3OD, $L2OD) {
	if(!is_array($OD1InchReport) || !empty($OD1InchReport['MissingReport'])) {
		return CTSFormatStatus("Missing 1.25 inch OD CTS report.<br>Possible coil tracking/report alignment issue.<br>", 3, true);
	}

	//PrintCTSReport($report);
	/*
	//Report Structure
	'IncidentCode' - 3: Identifier For 1.25" OD Bander Reports
	'CoilID' - L1 ID Of Requested Coil
	'WBPosition' - Position Of 1.25" OD Bander On The WB
	'ODStrapCode' - The Number Of Straps Requested By L2 (Sent To L1) 
	'ODStrapCodeNew' - The Number Of Straps Requested By L1 (Sent To Machine)
	'IDStrapCode' - Unused: Projected Number Of ID Bands
	'IDStrapCodeNew' - Unused: Copied IDStrapCode
	'Flags1' - First DWORD Of Bit Encoded Information
		(Descriptions If Bit = 1
		0: Strapping Started - Start Command Was Sent
		1: Strapping Stopped - Strapping Was Detected As Having Stopped (Normally Or By Error)
		2: Narrow Coil - Coil Was Below Narrow Threshold (May Result In Less Requested Bands)
		3: Strapping 1 Empty - Head 1 Was Out Of Strapping Before Cycle Started
		4: Strapping 2 Empty - Head 2 Was Out Of Strapping Before Cycle Started
		5: Clips 1 Empty - Head 1 Was Out Of Clips Before Cycle Started
		6: Clips 2 Empty - Head 2 Was Out Of Clips Before Cycle Started
		7: Both Heads - Both Heads Were Selected Before Cycle Started
		8: Auto - Machine Was In Automatic Mode Before Cycle Started
		9: Remote - Machine Was In Remote Mode Before Cycle Started
		10: Beam Released - The Walking Beam Released The Banding Machine Before Cycle Started
		11: No Beam E-Stop - The Walking Beam Did Not Have An E-Stop At Any Point During The Cycle
		12: Ready - The Banding Machine Was Ready Before Cycle Started
		13: No Fault - The Banding Machine Did Not Have A Fault At Any Point During The Cycle
		14: E-Stop - The Banding Machine Did Have An E-Stop At Some Point During The Cycle
		15: Safe Stop - The Banding Machine Did Have A Safe Stop At Some Point During The Cycle
		16: Alive - At No Point During The Cycle Did The Banding Machine Stop Communicating
		17: Gate - The Gate Was Open Before the Cycle Started
		18: Selected - The Banding Machine Was Selected Before The Cycle Started
		19: Service - The Banding Machine Was In Service Position Before The Cycle Started
		20: Only Head 1 Selected - Head 1 Was Selected And Head 2 Was Deselected Before Cycle Started
		21: Only Head 2 Selected - Head 2 Was Selected And Head 1 Was Deselected Before Cycle Started
		22: Position 1 Selected - Position 1 Was Enabled Before Cycle Started
		23: Position 2 Selected - Position 2 Was Enabled Before Cycle Started
		24: Position 3 Selected - Position 3 Was Enabled Before Cycle Started
		25: Position 4 Selected - Position 4 Was Enabled Before Cycle Started
		26: Position 5 Selected - Position 5 Was Enabled Before Cycle Started
		27: Cycle Complete - The Banding Cycle Completed
		28: Pulpit Auto - The Bander Is In Automatic Mode From The Pulpit HMI
		29: 
		30: 
		31: 
	'Flags2' - Unused: Second DWORD Of Bit Encoded Information
	'Error1' - Unused: First DWORD Of Bit Encoded Error Information
	'Error2' - Unused: Second DWORD Of Bit Encoded Error Information
	'ScrapLength' - Unused: Projected Scrap Length
	'SampleLength1' - Unused: Projected Sample Length 1
	'SampleLength2' - Unused: Projected Sample Length 2
	*/
	$status = "";
	$incidentCode = 3;
	$coilID = $OD1InchReport['CoilID'];
	$banderPosition = $OD1InchReport['WBPosition'];
	$strapCodeL3 = ConvertStrapCode($L3OD, $incidentCode);
	$strapCodeL2In = ConvertStrapCode($L2OD, $incidentCode);
	$strapCodeL1In = ConvertStrapCode($OD1InchReport['ODStrapCode'], $incidentCode);
	$strapCodeL1Out = $OD1InchReport['ODStrapCodeNew'];
	$cycleFlags = $OD1InchReport['Flags1'];
	$flags = Extract32Bits($cycleFlags);
	
	$strappingStarted = $flags[0];
	$strappingStopped = $flags[1];
	$narrowCoil = $flags[2];
	$strapping1Empty = $flags[3];
	$strapping2Empty = $flags[4];
	$clips1Empty = $flags[5];
	$clips2Empty = $flags[6];
	$bothHeads = $flags[7];
	$auto = $flags[8];
	$remote = $flags[9];
	$beamReleased = $flags[10];
	$noBeamEStop = $flags[11];
	$ready = $flags[12];
	$noFault = $flags[13];
	$eStop = $flags[14];
	$safeStop = $flags[15];
	$alive = $flags[16];
	$gate = $flags[17];
	$selected = $flags[18];
	$service = $flags[19];
	$onlyHead1Selected = $flags[20];
	$onlyHead2Selected = $flags[21];
	$position1Selected = $flags[22];
	$position2Selected = $flags[23];
	$position3Selected = $flags[24];
	$position4Selected = $flags[25];
	$position5Selected = $flags[26];
	$cycleComplete = $flags[27];
	$autoPulpit = $flags[28];
	
	$error = false;
	if(!$selected) {
		$error = true;
		$status .= "Not Selected From Pulpit<br>";
	}
	if($gate) {
		$error = true;
		$status .= "Gate Opened<br>";
	}
	if(!$alive) {
		$error = true;
		$status .= "Lost Communications<br>";
	}
	if(!$beamReleased) {
		$error = true;
		$status .= "Never Released By Walking Beam<br>";
	}
	if($strapping1Empty) {
		$error = true;
		$status .= "Head 1 Out Of Bands<br>";
	}
	if($clips1Empty) {
		$error = true;
		$status .= "Head 1 Out Of Clips<br>";
	}
	if($strapping2Empty) {
		$error = true;
		$status .= "Head 2 Out Of Bands<br>";
	}
	if($clips2Empty) {
		$error = true;
		$status .= "Head 2 Out Of Clips<br>";
	}
	if(!$auto) {
		$error = true;
		$status .= "Not In Automatic From Local HMI<br>";
	}
	if(!$remote) {
		$error = true;
		$status .= "Not In Remote From Local HMI<br>";
	}
	if($eStop) {
		$error = true;
		$status .= "E-Stop Occurred In Cycle<br>";
	}
	if(!$noBeamEStop) {
		$error = true;
		$status .= "Walking Beam E-Stop Occurred In Cycle<br>";
	}
	if($safeStop) {
		$error = true;
		$status .= "Safe Stop/Fault Occurred In Cycle<br>";
	}
	if($service) {
		$error = true;
		$status .= "In Service Mode<br>";
	}
	if(!$ready) {
		$error = true;
		$status .= "Not Ready At Start Of Cycle<br>";
	}
	$bandRequestError = false;
	if($strapCodeL3 != $strapCodeL2In) {
		$bandRequestError = true;
		$status .=  "L3/L2 Comm Error: L3 Requested " . $strapCodeL3 . " Band(s), L2 Received " . $strapCodeL2In . " Band(s).<br>";
	}
	if($strapCodeL2In != $strapCodeL1In || $strapCodeL1In != $strapCodeL1Out) {
		$bandRequestError = true;
		//Check for an HMI edit
		$hmiEdits = GetHMIEdits($repdb, $coilID, $banderPosition, $incidentCode);
		$initialOD = -1;
		$finalOD = -1;
		if($hmiEdits !== false) {
			$oldODs = $hmiEdits[0];
			$newODs = $hmiEdits[1];
			$wbPos = @$hmiEdits[2];//emiller 20250124
			$changeAtBander = false;
			//Iterate through edit history
			for($i = 0; $i < count($oldODs); $i++) {
				//Check if change happened prior to banding
				if($wbPos[$i] < $banderPosition) {
					if($initialOD == -1) {
						$initialOD = $oldODs[$i];
					}
					$finalOD = $newODs[$i];
				}else {
					$changeAtBander = true;
				}
			}
			//If strap count was not changed before banding
			if($initialOD == -1 && $finalOD == -1 && $changeAtBander) {
				if($strapCodeL2In == $strapCodeL1Out) {
					$bandRequestError = false;
				}
			}
		}
		if($bandRequestError) {
			$hmiEditCausedIssue = false;
			$initialODDisplay = null;
			$finalODDisplay = null;
			if($initialOD != -1 && $finalOD != -1) {
				$initialODDisplay = ConvertStrapCode($initialOD, $incidentCode);
				$finalODDisplay = ConvertStrapCode($finalOD, $incidentCode);
				$hmiEditCausedIssue = ($initialODDisplay == $strapCodeL3 && $finalODDisplay != $strapCodeL3);
			}
			if($hmiEditCausedIssue) {
				$status .= "Pulpit HMI Edit From " . $initialODDisplay . " To " . $finalODDisplay . " Band(s).<br>";
			}else {
				$L2Feedback = VerifyL2($l2FBLink, $coilID, $incidentCode);
				if($L2Feedback !== false) {
					if($strapCodeL2In != $strapCodeL1In) {
						if($L2Feedback === true) {
							$status .= "L1 Override: ";
						}else {
							$status .= "L2/L1 Comm Error: ";
						}
						$status .= "L2 Requested " . $strapCodeL2In . " Band(s), L1 Set Up To Use " . $strapCodeL1In . " Band(s).<br>";
					}
					if($strapCodeL1In != $strapCodeL1Out) {
						if($autoPulpit) {
							if($L2Feedback === true) {
								$status .= "L1 Override: ";
							}else {
								$status .= "L2/L1 Comm Error: ";
							}
						}else {
							$status .= "Manual Override: ";
						}
						$status .= "L1 Set Up To Use " . $strapCodeL1In . " Band(s), L1 Requested " . $strapCodeL1Out . " Band(s) From Bander.<br>";
						if($strapCodeL1In > 3 && $narrowCoil) {
							$status .= "Possibly Due To Narrow Coil.<br>";
						}
					}
				}else {
					$status .= "L2/L1 Comm Error: ";
					$status .= "L2 Requested " . $strapCodeL2In . " Band(s), L1 Set Up To Use " . $strapCodeL1In . " Band(s).<br>";
				}
			}
		}
	}
	if($strapCodeL1Out < 0) {
		$error = true;
		$status .= "L1 Asked For Impossible Amount Of Bands: $strapCodeL1Out<br>";
	}else if($strapCodeL1Out < 5) {
		if(!$bothHeads) {
			if($onlyHead1Selected) {
				$numPositions = 0;
				if($position1Selected) {
					$numPositions++;
				}
				if($position2Selected) {
					$numPositions++;
				}
				if($position3Selected) {
					$numPositions++;
				}
				if($numPositions < $strapCodeL1Out) {
					$error = true;
					$status .= "Head 2 Is Deselected: ";
					if(!$position1Selected) {
						$status .= "Position 1 Is Deselected - ";
					}
					if(!$position2Selected) {
						$status .= "Position 2 Is Deselected - ";
					}
					if(!$position3Selected) {
						$status .= "Position 3 Is Deselected - ";
					}
					$status .= "Unable To Apply $strapCodeL1Out Bands<br>";
				}
			}else if($onlyHead2Selected) {
				$numPositions = 0;
				if($position3Selected) {
					$numPositions++;
				}
				if($position4Selected) {
					$numPositions++;
				}
				
				if($numPositions < $strapCodeL1Out) {
					$error = true;
					$status .= "Head 1 Is Deselected - ";
					if(!$position3Selected) {
						$status .= "Position 3 Is Deselected - ";
					}
					if(!$position4Selected) {
						$status .= "Position 4 Is Deselected - ";
					}
					if($numPositions = ($strapCodeL1Out - 1)) {
						$status .= "Position 5 Is Only Used For 5 Band Requests - ";
					}
					$status .= "Unable To Apply $strapCodeL1Out Bands<br>";
				}
			}else {
				$error = true;
				$status .= "Heads 1 & 2 Are Deselected - Unable To Apply $strapCodeL1Out Bands<br>";
			}
		}else {
			$numPositions = 0;
			if($position1Selected) {
				$numPositions++;
			}
			if($position2Selected) {
				$numPositions++;
			}
			if($position3Selected) {
				$numPositions++;
			}
			if($position4Selected) {
				$numPositions++;
			}
			if($numPositions < $strapCodeL1Out) {
				$error = true;
				if(!$position1Selected) {
					$status .= "Position 1 Is Deselected - ";
				}
				if(!$position2Selected) {
					$status .= "Position 2 Is Deselected - ";
				}
				if(!$position3Selected) {
					$status .= "Position 3 Is Deselected - ";
				}
				if(!$position4Selected) {
					$status .= "Position 4 Is Deselected - ";
				}
				if($numPositions = ($strapCodeL1Out - 1)) {
					$status .= "Position 5 Is Only Used For 5 Band Requests - ";
				}
				$status .= "Unable To Apply $strapCodeL1Out Bands<br>";
			}
		}
	}else if($strapCodeL1Out == 5) {
		if(!$bothHeads) {
			$error = true;
			if($onlyHead1Selected) {
				$status .= "Head 2 Is Deselected - Unable To Apply $strapCodeL1Out Bands<br>";
			}else if($onlyHead2Selected) {
				$status .= "Head 1 Is Deselected - Unable To Apply $strapCodeL1Out Bands<br>";
			}else {
				$status .= "Heads 1 & 2 Are Deselected - Unable To Apply $strapCodeL1Out Bands<br>";
			}
		}
		if(!$position1Selected) {
			$status .= "Position 1 Is Deselected - ";
		}
		if(!$position2Selected) {
			$status .= "Position 2 Is Deselected - ";
		}
		if(!$position3Selected) {
			$status .= "Position 3 Is Deselected - ";
		}
		if(!$position4Selected) {
			$status .= "Position 4 Is Deselected - ";
		}
		if(!$position5Selected) {
			$status .= "Position 5 Is Deselected - ";
		}
		if(!$position1Selected || !$position2Selected || !$position3Selected || !$position4Selected || !$position5Selected) {
			$error = true;
			$status .= "Unable To Apply $strapCodeL1Out Bands<br>";
		}
	}else {
		$error = true;
		$status .= "L1 Asked For Impossible Amount Of Bands: $strapCodeL1Out<br>";
	}
	if(!$error && !$bandRequestError) {
		$status = $strapCodeL1Out == 0 ? "No Bands" : "No Error";
	}
	if($bandRequestError && !$autoPulpit) {
		$status .= "Selected Manual From Pulpit HMI.<br>";
	}
	return CTSFormatStatus($status, $incidentCode, true);
}

function ProcessOD2Inch($date, $repdb, $l2FBLink, $OD2InchReport, $L3OD, $L2OD) {
	if(!is_array($OD2InchReport) || !empty($OD2InchReport['MissingReport'])) {
		return CTSFormatStatus("Missing 2 inch OD CTS report.<br>Possible coil tracking/report alignment issue.<br>", 5, true);
	}

	//PrintCTSReport($report);
	/*
	//Report Structure
	'IncidentCode' - 5: Identifier For 1.25" OD Bander Reports
	'CoilID' - L1 ID Of Requested Coil
	'WBPosition' - Position Of 1.25" OD Bander On The WB
	'ODStrapCode' - The Number Of Straps Requested By L2 (Sent To L1) 
	'ODStrapCodeNew' - The Number Of Straps Requested By L1 (Sent To Machine)
	'IDStrapCode' - Unused: Projected Number Of ID Bands
	'IDStrapCodeNew' - Unused: Copied IDStrapCode
	'Flags1' - First DWORD Of Bit Encoded Information
		(Descriptions If Bit = 1
		0: Strapping Started - Start Command Was Sent
		1: Strapping Stopped - Strapping Was Detected As Having Stopped (Normally Or By Error)
		2: 
		3: 
		4: 
		5: 
		6: 
		7: 
		8: Auto - Machine Was In Automatic Mode Before Cycle Started
		9: Remote - Machine Was In Remote Mode Before Cycle Started
		10: Beam Released - The Walking Beam Released The Banding Machine Before Cycle Started
		11: No Beam E-Stop - The Walking Beam Did Not Have An E-Stop At Any Point During The Cycle
		12: Ready - The Banding Machine Was Ready Before Cycle Started
		13: 
		14: E-Stop - The Banding Machine Did Have An E-Stop At Some Point During The Cycle
		15: 
		16: Alive - At No Point During The Cycle Did The Banding Machine Stop Communicating
		17: 
		18: 
		19: 
		20: 
		21: 
		22: 
		23: 
		24: 
		25: 
		26: 
		27: Cycle Complete - The Banding Cycle Completed
		28: Pulpit Auto - The Bander Is In Automatic Mode From The Pulpit HMI
		29: 
		30: 
		31: 
	'Flags2' - Unused: Second DWORD Of Bit Encoded Information
	'Error1' - Unused: First DWORD Of Bit Encoded Error Information
	'Error2' - Unused: Second DWORD Of Bit Encoded Error Information
	'ScrapLength' - Unused: Projected Scrap Length
	'SampleLength1' - Unused: Projected Sample Length 1
	'SampleLength2' - Unused: Projected Sample Length 2
	*/
	$status = "";
	$incidentCode = 5;
	$coilID = $OD2InchReport['CoilID'];
	$banderPosition = $OD2InchReport['WBPosition'];
	$strapCodeL3 = ConvertStrapCode($L3OD, $incidentCode);
	$strapCodeL2In = ConvertStrapCode($L2OD, $incidentCode);
	$strapCodeL1In = ConvertStrapCode($OD2InchReport['ODStrapCode'], $incidentCode);
	$strapCodeL1Out = $OD2InchReport['ODStrapCodeNew'];
	$cycleFlags = $OD2InchReport['Flags1'];
	$flags = Extract32Bits($cycleFlags);
	$checkRemote = CTSReportFeatureEnabled(CTS_FEATURE_OD2_REMOTE_MODE, $OD2InchReport);
	
	$strappingStarted = $flags[0];
	$strappingStopped = $flags[1];
	$auto = $flags[8];
	$remote = $flags[9];
	$beamReleased = $flags[10];
	$noBeamEStop = $flags[11];
	$ready = $flags[12];
	$eStop = $flags[14];
	$alive = $flags[16];
	$selected = $flags[18];
	$cycleComplete = $flags[27];
	$autoPulpit = $flags[28];
	
	$error = false;
	if(!$selected) {
		$error = true;
		$status = $status . "Not Selected From Pulpit<br>";
	}
	if(!$alive) {
		$error = true;
		$status = $status . "Lost Communications<br>";
	}
	if(!$beamReleased) {
		$error = true;
		$status = $status . "Never Released By Walking Beam<br>";
	}
	if(!$auto) {
		$error = true;
		$status = $status . "Not In Automatic From Local HMI<br>";
	}
	if($checkRemote && !$remote) {
		$error = true;
		$status = $status . "Not In Remote From Local HMI<br>";
	}
	if($eStop) {
		$error = true;
		$status = $status . "Fault Occurred In Cycle<br>";
	}
	if(!$noBeamEStop) {
		$error = true;
		$status = $status . "Walking Beam E-Stop Occurred In Cycle<br>";
	}
	if(!$ready) {
		$error = true;
		$status = $status . "Not Ready At Start Of Cycle<br>";
	}
	$bandRequestError = false;
	if($strapCodeL3 != $strapCodeL2In) {
		$bandRequestError = true;
		$status = $status . "L3/L2 Comm Error: L3 Requested " . $strapCodeL3 . " Band(s), L2 Received " . $strapCodeL2In . " Band(s).<br>";
	}
	if($strapCodeL2In != $strapCodeL1In || $strapCodeL1In != $strapCodeL1Out) {
		$bandRequestError = true;
		//Check for an HMI edit
		$hmiEdits = GetHMIEdits($repdb, $coilID, $banderPosition, $incidentCode);
		$initialOD = -1;
		$finalOD = -1;
		if($hmiEdits !== false) {
			$oldODs = $hmiEdits[0];
			$newODs = $hmiEdits[1];
			$wbPos = @$hmiEdits[2];//emiller 20250124
			$changeAtBander = false;
			//Iterate through edit history
			for($i = 0; $i < count($oldODs); $i++) {
				//Check if change happened prior to banding
				if($wbPos[$i] < $banderPosition) {
					if($initialOD == -1)
					{
						$initialOD = $oldODs[$i];
					}
					$finalOD = $newODs[$i];
				}else {
					$changeAtBander = true;
				}
			}
			//If strap count was not changed before banding
			if($initialOD == -1 && $finalOD == -1 && $changeAtBander) {
				if($strapCodeL2In == $strapCodeL1Out) {
					$bandRequestError = false;
				}
			}
		}
		if($bandRequestError) {
			$hmiEditCausedIssue = false;
			$initialODDisplay = null;
			$finalODDisplay = null;
			if($initialOD != -1 && $finalOD != -1) {
				$initialODDisplay = ConvertStrapCode($initialOD, $incidentCode);
				$finalODDisplay = ConvertStrapCode($finalOD, $incidentCode);
				$hmiEditCausedIssue = ($initialODDisplay == $strapCodeL3 && $finalODDisplay != $strapCodeL3);
			}
			if($hmiEditCausedIssue) {
				$status .= "Pulpit HMI Edit From " . $initialODDisplay . " To " . $finalODDisplay . " Band(s).<br>";
			}else {
				$L2Feedback = VerifyL2($l2FBLink, $coilID, $incidentCode);
				if($L2Feedback !== false) {
					if($strapCodeL2In != $strapCodeL1In) {
						if($L2Feedback === true) {
							$status .= "L1 Override: ";
						}else {
							$status .= "L2/L1 Comm Error: ";
						}
						$status .= "L2 Requested " . $strapCodeL2In . " Band(s), L1 Set Up To Use " . $strapCodeL1In . " Band(s).<br>";
					}
					if($strapCodeL1In != $strapCodeL1Out) {
						if($autoPulpit) {
							if($L2Feedback === true) {
								$status .= "L1 Override: ";
							}else {
								$status .= "L2/L1 Comm Error: ";
							}
						}else {
							$status .= "Manual Override: ";
						}
						$status .= "L1 Set Up To Use " . $strapCodeL1In . " Band(s), L1 Requested " . $strapCodeL1Out . " Band(s) From Bander.<br>";
					}
				}else {
					$status .= "L2/L1 Comm Error: ";
					$status .= "L2 Requested " . $strapCodeL2In . " Band(s), L1 Set Up To Use " . $strapCodeL1In . " Band(s).<br>";
				}
			}
		}
	}
	if($strapCodeL1Out < 0 || $strapCodeL1Out > 5) {
		$error = true;
		$status = $status . "L1 Asked For Impossible Amount Of Bands: $strapCodeL1Out<br>";
	}
	$manualPulpitMismatch = (!$autoPulpit && $strapCodeL1In != $strapCodeL1Out);
	if($manualPulpitMismatch) {
		// In manual pulpit mode, L1 uses the operator's selection. Manual mode is
		// only a failure when that selection differs from the L1 setup value.
		if(!$bandRequestError) {
			$status .= "Manual Override: L1 Set Up To Use " . $strapCodeL1In . " Band(s), L1 Requested " . $strapCodeL1Out . " Band(s) From Bander.<br>";
		}
		$bandRequestError = true;
		$status .= "Selected Manual From Pulpit HMI.<br>";
	}
	if(!$error && !$bandRequestError) {
		$status = $strapCodeL1Out == 0 ? "No Bands" : "No Error";
	}
	return CTSFormatStatus($status, $incidentCode, true);
}

function ProcessID($date, $repdb, $l2FBLink, $IDReport, $L3ID, $L2ID) {
	if(!is_array($IDReport) || !empty($IDReport['MissingReport'])) {
		return CTSFormatStatus("Missing ID CTS report.<br>Possible coil tracking/report alignment issue.<br>", 6, true);
	}

	//PrintCTSReport($IDReport);
	/*
	//Report Structure
	'IncidentCode' - 6: Identifier For ID Bander Reports
	'CoilID' - L1 ID Of Requested Coil
	'WBPosition' - Position Of ID Bander On The WB
	'ODStrapCode' - Unused: Projected Number Of OD Bands
	'ODStrapCodeNew' - Unused: Copied ODStrapCode
	'IDStrapCode' - The Number Of Straps Requested By L2 (Sent To L1)
	'IDStrapCodeNew' - The Number Of Straps Requested By L1 (Sent To Machine)
	'Flags1' - First DWORD Of Bit Encoded Information
		(Descriptions If Bit = 1
		0: Strapping Started - Start Command Was Sent
		1: Strapping Stopped - Strapping Was Detected As Having Stopped (Normally Or By Error)
		2:
		3: Strapping Empty - Machine Was Out Of Strapping Before Cycle Started
		4: 
		5: Clips 1 Empty - Machine Was Out Of Clips Before Cycle Started
		6: 
		7: 
		8: Auto - Machine Was In Automatic Mode Before Cycle Started
		9: Remote - Machine Was In Remote Mode Before Cycle Started
		10: Beam Released - The Walking Beam Released The Banding Machine Before Cycle Started
		11: No Beam E-Stop - The Walking Beam Did Not Have An E-Stop At Any Point During The Cycle
		12: Ready - The Banding Machine Was Ready Before Cycle Started
		13: No Fault - The Banding Machine Did Not Have A Fault At Any Point During The Cycle
		14: E-Stop - The Banding Machine Did Have An E-Stop At Some Point During The Cycle
		15: 
		16: Alive - At No Point During The Cycle Did The Banding Machine Stop Communicating
		17: Gate - The Gate Was Open Before the Cycle Started
		18:
		19: 
		20: 
		21: 
		22: 
		23: 
		24: 
		25: 
		26: 
		27: Cycle Complete - The Banding Cycle Completed
		28: 
		29: Laser - Coil Is Not Blocking The Lasers
		30: A Auto - A Line Coils Are Selected From The Pulpit
		31: B Auto - B Line Coils Are Selected From The Pulpit
	'Flags2' - Second DWORD Of Bit Encoded Information
		(Descriptions If Bit = 1
		0: Correct Straps - The number of coil rotations was consistent with the number of requested straps
		1: Manual Cycle - Un-implemented
		2: 
		3: 
		4:  
		5: 
		6: 
		7: 
		8: 
		9: 
		10: 
		11: 
		12: 
		13: 
		14: 
		15: 
		16: 
		17: 
		18: 
		19: 
		20: 
		21: 
		22: 
		23: 
		24: 
		25: 
		26: 
		27: 
		28: 
		29: 
		30: 
		31: 
	'Error1' - Unused: First DWORD Of Bit Encoded Error Information
	'Error2' - Unused: Second DWORD Of Bit Encoded Error Information
	'ScrapLength' - Unused: Projected Scrap Length
	'SampleLength1' - Unused: Projected Sample Length 1
	'SampleLength2' - Unused: Projected Sample Length 2
	*/
	$status = "";
	$incidentCode = 6;
	$coilID = $IDReport['CoilID'];
	$banderPosition = $IDReport['WBPosition'];
	$strapCodeL3 = ConvertStrapCode($L3ID, $incidentCode);
	$strapCodeL2In = ConvertStrapCode($L2ID, $incidentCode);
	$strapCodeL1In = ConvertStrapCode($IDReport['IDStrapCode'], $incidentCode);
	$strapCodeL1Out = ConvertStrapCode($IDReport['IDStrapCodeNew'], $incidentCode);
	
	
	$cycleFlags = $IDReport['Flags1'];
	$flags = Extract32Bits($cycleFlags);
	
	$strappingStarted = $flags[0];
	$strappingStopped = $flags[1];
	$strappingEmptyW = $flags[3];
	$clipsEmptyW = $flags[5];
	$autoW = $flags[8];
	$remoteW = $flags[9];
	$beamReleased = $flags[10];
	$noBeamEStop = $flags[11];
	$readyW = $flags[12];
	$noFaultW = $flags[13];
	$noEStopW = $flags[14];
	$aliveW = $flags[16];
	$gateW = $flags[17];
	$selectedW = $flags[18];
	$cycleComplete = $flags[27];
	$laserW = $flags[29];
    $error = true;
	$aAuto = $flags[30];
	$bAuto = $flags[31];
	
	$cycleFlags = $IDReport['Flags2'];
	$flags = Extract32Bits($cycleFlags);
	$correctStraps = $flags[0];
	$manualCycle = $flags[1];
	$strappingEmptyE = $flags[3];
	$clipsEmptyE = $flags[5];
	$autoE = $flags[8];
	$remoteE = $flags[9];
	$readyE = $flags[12];
	$noFaultE = $flags[13];
	$noEStopE = $flags[14];
	$aliveE = $flags[16];
	$gateE = $flags[17];
	$selectedE = $flags[18];
	$laserE = $flags[29];

	$activeW = $autoW && $remoteW && $aliveW && $noEStopW && $noFaultW && !$gateW;
	$activeE = $autoE && $remoteE && $aliveE && $noEStopE && $noFaultE && !$gateE;
    /*
    * Build operator-facing explanations for why each machine was unavailable.
    */
    $inactiveReasonsW = array();
    $inactiveReasonsE = array();

    if(!$autoW) {
        $inactiveReasonsW[] = "The West Bander was not in automatic mode.";
    }
    if(!$remoteW) {
        $inactiveReasonsW[] = "The West Bander was not in remote mode.";
    }
    if(!$aliveW) {
        $inactiveReasonsW[] = "Communication with the West Bander was lost.";
    }
    if(!$noEStopW) {
        $inactiveReasonsW[] = "The West Bander had an emergency stop active.";
    }
    if(!$noFaultW) {
        $inactiveReasonsW[] = "The West Bander had an active fault.";
    }
    if($gateW) {
        $inactiveReasonsW[] = "The West Bander safety gate was open.";
    }

    if(!$autoE) {
        $inactiveReasonsE[] = "The East Bander was not in automatic mode.";
    }
    if(!$remoteE) {
        $inactiveReasonsE[] = "The East Bander was not in remote mode.";
    }
    if(!$aliveE) {
        $inactiveReasonsE[] = "Communication with the East Bander was lost.";
    }
    if(!$noEStopE) {
        $inactiveReasonsE[] = "The East Bander had an emergency stop active.";
    }
    if(!$noFaultE) {
        $inactiveReasonsE[] = "The East Bander had an active fault.";
    }
    if($gateE) {
        $inactiveReasonsE[] = "The East Bander safety gate was open.";
    }
	$error = false;
	if(substr($coilID, 0, 1) == "A" && !$aAuto) {
		$error = true;
		$status = $status . "A-Line Not Selected From Pulpit<br>";
	}else if(substr($coilID, 0, 1) == "B" && !$bAuto) {
		$error = true;
		$status = $status . "B-Line Not Selected From Pulpit<br>";
	}else if(substr($coilID, 0, 1) != "A" && substr($coilID, 0, 1) != "B") {
		$error = true;
		$status = $status . "Invalid Slab ID - Unable To Determine If Selected From Pulpit<br>";
	}
	if(!$beamReleased) {
		$error = true;
		$status = $status . "Never Released By Walking Beam<br>";
	}
	if(!$noBeamEStop) {
		$error = true;
		$status = $status . "Walking Beam E-Stop Occurred In Cycle<br>";
	}	
	$bandRequestError = false;
	if($strapCodeL3 != $strapCodeL2In) {
		$bandRequestError = true;
		$status = $status . "L3/L2 Comm Error: L3 Requested " . $strapCodeL3 . " Band(s), L2 Received " . $strapCodeL2In . " Band(s).<br>";
	}
	if($strapCodeL2In != $strapCodeL1In || $strapCodeL1In != $strapCodeL1Out) {
        $bandRequestError = true;
		//Check for an HMI edit
		$hmiEdits = GetHMIEdits($repdb, $coilID, $banderPosition, $incidentCode);
		if($hmiEdits !== false) {
			$finalID = -1;
			$oldIDs = $hmiEdits[0];
			$newIDs = $hmiEdits[1];
			$wbPos = @$hmiEdits[2];//emiller 20250124
			if(count($oldIDs) > 0) {
				$initialID = ConvertStrapCode($oldIDs[0], $incidentCode);
				//Iterate through edit history
				for($i = 0; $i < count($oldIDs); $i++) {
					//Check if change happened prior to banding
					if($wbPos[$i] < $banderPosition) {
						$finalID = $newIDs[$i];
					}else {
						break;
					}
				}
				if($finalID != -1) {
					$finalID = ConvertStrapCode($finalID, $incidentCode);
				}
				if($initialID == $strapCodeL3 && $finalID != -1 && $finalID != $strapCodeL3) {
					$status .= "Pulpit HMI Edit From " . $initialID . " To " . $finalID . " Band(s).<br>";
				}
			}
		}
		if($strapCodeL2In != $strapCodeL1In) {
			$L2Feedback = VerifyL2($l2FBLink, $coilID, $incidentCode);
			if($L2Feedback == false) {
				$status .= "L2/L1 Comm Error: ";
				$status .= "L2 Requested " . $strapCodeL2In . " Band(s), L1 Set Up To Use " . $strapCodeL1In . " Band(s).<br>";
			}else {
				$status .= "L1 Override: ";
				$status .= "L2 Requested " . $strapCodeL2In . " Band(s), L1 Set Up To Use " . $strapCodeL1In . " Band(s).<br>";
			}
		}
		if($strapCodeL1In != $strapCodeL1Out) {
			if((substr($coilID, 0, 1) == "A" && $aAuto) || (substr($coilID, 0, 1) == "B" && $bAuto)) {
				$status .= "L1 Override: ";
			}else {
				$status .= "Manual Override: ";
			}
			$status .= "L1 Set Up To Use " . $strapCodeL1In . " Band(s), L1 Requested " . $strapCodeL1Out . " Band(s) From Bander.<br>";
            if($strapCodeL1Out == 0) {
                $status .= "Potentially No Machines Available.<br>";
            }else if($strapCodeL1Out == 1) {
                $status .= "Spinner Rolls May Be Interlocked / Safety Gate May Be Unlocked At Either Bander.<br>";
            }
		}
	}
    /*
    * Only evaluate bander availability when L1 requested at least one band.
    */
    if($strapCodeL1Out > 0) {
        /*
        * A blocked laser indicates that the affected machine was expected to run,
        * but could not detect a clear banding path.
        */
        if(!$laserW) {
            $error = true;
            $status .= "West Bander Could Not Run Because Its Lasers Were Blocked.<br>";
        }

        if(!$laserE) {
            $error = true;
            $status .= "East Bander Could Not Run Because Its Lasers Were Blocked.<br>";
        }

        /*
        * A single unavailable machine is not necessarily an error because either
        * machine may perform the work alone. If both machines were unavailable,
        * however, the requested band count may not have been completed.
        */
        if(!$activeW && !$activeE) {
            $error = true;
            $status .= "Neither Bander Was Available.<br>";
            $status .= "The Requested Number Of Bands May Not Have Been Applied.<br>";

            foreach($inactiveReasonsW as $reason) {
                $status .= $reason . "<br>";
            }

            foreach($inactiveReasonsE as $reason) {
                $status .= $reason . "<br>";
            }
        }
    }
	if($strapCodeL1Out < 0) {
		$error = true;
		$status = $status . "L1 Asked For Impossible Amount Of Bands: $strapCodeL1Out<br>";
	}else if($strapCodeL1Out <= 8) {
		if(!$correctStraps) {
			$error = true;
            $status = $status . "Incorrect Number Of Cycles Detected<br>";
			if(!CTSFeatureEnabledAt(CTS_FEATURE_ID_APPLIED_STRAPS_FIX, $date)) {
                $status = $status . "Before bugfix affecting cycle count, verify with cameras if needed<br>";
            }else {
			    $status = $status . "Lasers may be misaligned<br>";
            }
		}
	}else {
		$error = true;
		$status = $status . "L1 Asked For Impossible Amount Of Bands: $strapCodeL1Out<br>";
	}
	if(!$error && !$bandRequestError) {
	    $status = $strapCodeL1Out == 0 ? "No Bands" : "No Error";
	}
	return CTSFormatStatus($status, $incidentCode, true);
}

function Extract32Bits($encodedVal) {
	$bits = [];
	$encodedVal = (int)$encodedVal;
	for($i = 0; $i < 32; $i++) {
		$bits[] = ($encodedVal >> $i) & 1;
	}
	return $bits;
}

function GetCTSFlagDefinitions($incidentCode) {
	$incidentCode = (int)$incidentCode;

	if($incidentCode == 3) {
		return array(
			'Flags1' => array(
				0 => 'Strapping Started',
				1 => 'Strapping Stopped',
				2 => 'Narrow Coil',
				3 => 'Strapping 1 Empty',
				4 => 'Strapping 2 Empty',
				5 => 'Clips 1 Empty',
				6 => 'Clips 2 Empty',
				7 => 'Both Heads',
				8 => 'Auto',
				9 => 'Remote',
				10 => 'Beam Released',
				11 => 'No Beam E-Stop',
				12 => 'Ready',
				13 => 'No Fault',
				14 => 'E-Stop',
				15 => 'Safe Stop',
				16 => 'Alive',
				17 => 'Gate',
				18 => 'Selected',
				19 => 'Service',
				20 => 'Only Head 1 Selected',
				21 => 'Only Head 2 Selected',
				22 => 'Position 1 Selected',
				23 => 'Position 2 Selected',
				24 => 'Position 3 Selected',
				25 => 'Position 4 Selected',
				26 => 'Position 5 Selected',
				27 => 'Cycle Complete',
				28 => 'Pulpit Auto'
			)
		);
	}

	if($incidentCode == 5) {
		return array(
			'Flags1' => array(
				0 => 'Strapping Started',
				1 => 'Strapping Stopped',
				8 => 'Auto',
				9 => 'Remote',
				10 => 'Beam Released',
				11 => 'No Beam E-Stop',
				12 => 'Ready',
				14 => 'E-Stop',
				16 => 'Alive',
				18 => 'Selected',
				27 => 'Cycle Complete',
				28 => 'Pulpit Auto'
			)
		);
	}

	if($incidentCode == 6) {
		return array(
			'Flags1' => array(
				0 => 'Strapping Started',
				1 => 'Strapping Stopped',
				3 => 'Strapping Empty (West)',
				5 => 'Clips Empty (West)',
				8 => 'Auto (West)',
				9 => 'Remote (West)',
				10 => 'Beam Released',
				11 => 'No Beam E-Stop',
				12 => 'Ready (West)',
				13 => 'No Fault (West)',
				14 => 'No E-Stop (West)',
				16 => 'Alive (West)',
				17 => 'Gate (West)',
				18 => 'Selected (West)',
				27 => 'Cycle Complete',
				29 => 'Laser (West)',
				30 => 'A Auto',
				31 => 'B Auto'
			),
			'Flags2' => array(
				0 => 'Correct Straps',
				1 => 'Manual Cycle',
				3 => 'Strapping Empty (East)',
				5 => 'Clips Empty (East)',
				8 => 'Auto (East)',
				9 => 'Remote (East)',
				12 => 'Ready (East)',
				13 => 'No Fault (East)',
				14 => 'No E-Stop (East)',
				16 => 'Alive (East)',
				17 => 'Gate (East)',
				18 => 'Selected (East)',
				29 => 'Laser (East)'
			)
		);
	}

	return array();
}

function DecodeCTSReportFlags($report) {
	if(!is_array($report) || !empty($report['MissingReport'])) {
		return array();
	}

	$incidentCode = isset($report['IncidentCode']) ? $report['IncidentCode'] : 0;
	$definitions = GetCTSFlagDefinitions($incidentCode);
	$decoded = array();

	foreach($definitions as $fieldName => $fieldDefinitions) {
		if(!isset($report[$fieldName]) || $report[$fieldName] === '') {
			continue;
		}

		$bits = Extract32Bits($report[$fieldName]);
		$decoded[$fieldName] = array();
		foreach($fieldDefinitions as $bit => $name) {
			$decoded[$fieldName][] = array(
				'bit' => (int)$bit,
				'name' => $name,
				'value' => (int)$bits[$bit]
			);
		}
	}

	return $decoded;
}

function MakeCTSDebugReport($report) {
	return array(
		'entry' => $report,
		'decodedFlags' => DecodeCTSReportFlags($report)
	);
}

function ConvertStrapCode($strapCode, $incidentCode) {
	$strapCode = (int)$strapCode;
	$incidentCode = (int)$incidentCode;
	if($incidentCode == 5 && $strapCode < 20) {
		return 0;
	}
	if($incidentCode == 3 || $incidentCode == 5) {
		if($strapCode > 20) {
			$strapCode -= 20;
		}
		if($strapCode == 6) {
			$strapCode = 2;
		}
	}
	return $strapCode;
}

function ms_since($time) {
    return round((microtime(true) - $time) * 1000, 1);
}
?>
