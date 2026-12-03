<?php

/*
 * Timestamp-gated report behavior.
 *
 * All activation times are plant-local (America/Chicago), and a feature is
 * active strictly after its configured timestamp. Keeping the comparison here
 * ensures every rollout handles the boundary the same way.
 */
define('CTS_FEATURE_OD2_REMOTE_MODE', 'OD2_REMOTE_MODE');
define('CTS_FEATURE_ID_APPLIED_STRAPS_FIX', 'ID_APPLIED_STRAPS_FIX');

function CTSFeatureDefinitions() {
	return array(
		CTS_FEATURE_OD2_REMOTE_MODE => '2026-09-29 14:00:00',
		CTS_FEATURE_ID_APPLIED_STRAPS_FIX => '2026-06-26 19:00:00'
	);
}

function CTSFeatureStartTimestamp($feature) {
	static $timestamps = null;

	if($timestamps === null) {
		$timestamps = array();
		$timezone = new DateTimeZone('America/Chicago');

		foreach(CTSFeatureDefinitions() as $name => $startTime) {
			$date = DateTime::createFromFormat('Y-m-d H:i:s', $startTime, $timezone);
			$timestamps[$name] = ($date !== false) ? $date->getTimestamp() : false;
		}
	}

	return array_key_exists($feature, $timestamps) ? $timestamps[$feature] : false;
}

function CTSFeatureEnabledAt($feature, $dateTime) {
	$startTimestamp = CTSFeatureStartTimestamp($feature);
	if($startTimestamp === false) {
		return false;
	}

	if(is_object($dateTime) && method_exists($dateTime, 'getTimestamp')) {
		$dateTime = $dateTime->getTimestamp();
	}

	if(!is_numeric($dateTime)) {
		return false;
	}

	return intval($dateTime) > $startTimestamp;
}

function CTSReportFeatureEnabled($feature, $report) {
	return is_array($report)
		&& isset($report['DAANTI'])
		&& CTSFeatureEnabledAt($feature, $report['DAANTI']);
}

