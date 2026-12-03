<!doctype html>
<html lang="en">
	<?php
		function CTSAssetVersion($fileName) {
			$filePath = __DIR__ . DIRECTORY_SEPARATOR . $fileName;
			$modifiedTime = @filemtime($filePath);
			return ($modifiedTime === false) ? '1' : (string)$modifiedTime;
		}
	?>
	<head>
		<meta charset="utf-8">
		<meta name="viewport" content="width=device-width, initial-scale=1">
		<title>CTS Banding Shift Report</title>
		<link rel="icon" href="SDILogo.ico" type="image/x-icon">
		<link rel="shortcut icon" href="SDILogo.ico" type="image/x-icon">
		<link rel="stylesheet" href="CTSBandingReport.css?v=<?php echo CTSAssetVersion('CTSBandingReport.css'); ?>">
		<link rel="stylesheet" href="DatePicker.css">
		<script src="jquery.js?v=<?php echo CTSAssetVersion('jquery.js'); ?>"></script>
	</head>
	<body>
		<?php
			require_once("include/getCrewByTime.php");
			$isLiveMode = isset($_GET['live']);
			$isDebugMode = false;
			foreach ($_GET as $queryKey => $queryValue) {
				if (strcasecmp($queryKey, 'debug') === 0) {
					$isDebugMode = true;
					break;
				}
			}
			$date = new DateTime(date('Y-m-d H:00:00'));
			$hour = (int) $date->format("H");
			$shiftKey = "day";
			$shiftHuman = "Day Shift";

			if($hour < 7) {
				$date->modify("-1 day");
				$date->setTime(19, 0, 0);
				$shiftKey = "night";
				$shiftHuman = "Night Shift";
			} else if($hour < 19) {
				$date->setTime(7, 0, 0);
				$shiftKey = "day";
				$shiftHuman = "Day Shift";
			} else {
				$date->setTime(19, 0, 0);
				$shiftKey = "night";
				$shiftHuman = "Night Shift";
			}

			$startDateISO = $date->format('Y-m-d');
			$startDateHuman = $date->format('l m/d/y');
			$startTime = $date->format('Y-m-d H:i:s');
			$crew = getCrewByTime(strtotime($startTime) + 1);
		?>
		<div
			class="page"
			data-start-date-iso="<?php echo htmlspecialchars($startDateISO, ENT_QUOTES); ?>"
			data-shift-key="<?php echo htmlspecialchars($shiftKey, ENT_QUOTES); ?>">
			<header class="topbar">
				<div class="theme-switch" title="Toggle theme">
					<button id="themeToggle"
						class="theme-toggle is-system"
						type="button"
						data-mode="system"
						aria-label="Theme: System (click to change)">
						<span class="theme-toggle__thumb" aria-hidden="true"></span>
					</button>
				</div>
				<div class="topbar__center">
					<h2 class="title" id="reportTitle">
						<?php if ($isLiveMode) { ?>
						CTS Banding Report - Last 20 Coils
						<?php } else { ?>
						CTS Banding Report for <?php echo htmlspecialchars($crew, ENT_QUOTES); ?> Crew's <?php echo $shiftHuman; ?> on <?php echo $startDateHuman; ?>
						<?php } ?>
					</h2>
					<?php if (!$isLiveMode) { ?>
					<div class="controls">
						<input class="control control--date dateSelect" id="beginDate" type="text" value="<?php echo $startDateHuman; ?>" inputmode="none" autocomplete="off" readonly />
						<input class="control control--btn" type="button" id="shift" value="<?php echo $shiftHuman; ?>"/>
						<input
							type="button"
							id="excel"
							class="control control--icon"
							aria-label="Excel Export"
							title="Excel Export"
						/>
					</div>
					<?php } ?>
				</div>
				<div class="topbar__brand">
					<button
						id="verboseModeToggle"
						class="control control--btn control--verbose-toggle"
						type="button"
						aria-live="polite">
						<span>VERBOSE</span>
					</button>
					<button
						id="liveModeToggle"
						class="control control--btn control--live-toggle"
						type="button"
						aria-live="polite">
						<span class="live-toggle__dot" aria-hidden="true"></span>
						<span class="live-toggle__label">LIVE</span>
					</button>
					<a class="topbar__logo" href="/hotmill/" aria-label="Home">
						<img src="../images/sdi.jpg" alt="SDI">
					</a>
				</div>
			</header>
			<h1 id="loading" class="loading" style="display:none;"></h1>
			<div class="table-card">
				<table id="ctsReportTable" class="report-table">
					<thead>
						<tr>
							<th class="col col--time">Arrived @ Marker</th>
							<th class="col col--coil">
								Coil ID
								<?php if (!$isLiveMode) { ?>
								<div id="ErrorsOnlyContainer" class="th-controls">
								<input type="checkbox" id="ErrorsOnly" checked />
								<label for="ErrorsOnly">Errors Only</label>
								</div>
								<?php } ?>
							</th>
							<th class="col col--od1">
								1.25&quot; OD
								<div id="OD1InchRequiredContainer" class="th-controls th-controls--sub is-hidden">
								<input type="checkbox" id="OD1InchRequired" checked />
								<label for="OD1InchRequired">Show Errors</label>
								</div>
							</th>
							<th class="col col--od2">
								2&quot; OD
								<div id="OD2InchRequiredContainer" class="th-controls th-controls--sub is-hidden">
								<input type="checkbox" id="OD2InchRequired" checked />
								<label for="OD2InchRequired">Show Errors</label>
								</div>
							</th>
							<th class="col col--id">
								ID
								<div id="IDRequiredContainer" class="th-controls th-controls--sub is-hidden">
								<input type="checkbox" id="IDRequired" checked />
								<label for="IDRequired">Show Errors</label>
								</div>
							</th>
							<?php if ($isDebugMode) { ?>
							<th class="col col--debug">Debug</th>
							<?php } ?>
						</tr>
					</thead>
					<tbody id="reportBody">
						<tr id="summaryRow" class="summary-row" style="display:none;">
						<td class="cell cell--summary"><b><span id="sumCoils">0</span> Coils</b></td>
						<td class="cell cell--summary"><b><span id="sumBadCoils">0</span>/<span id="sumCoils2">0</span> Errors</b></td>
						<td class="cell cell--summary"><b><span id="sumBadOD1">0</span>/<span id="sumOD1Den">0</span> Errors</b></td>
						<td class="cell cell--summary"><b><span id="sumBadOD2">0</span>/<span id="sumOD2Den">0</span> Errors</b></td>
						<td class="cell cell--summary"><b><span id="sumBadID">0</span>/<span id="sumIDDen">0</span> Errors</b></td>
						<?php if ($isDebugMode) { ?>
						<td class="cell cell--summary cell--debug"></td>
						<?php } ?>
						</tr>
					</tbody>
				</table>
			</div>
		</div>
		<script src="CTSBandingReport.js?v=<?php echo CTSAssetVersion('CTSBandingReport.js'); ?>"></script>
		<script src="DataStream.js?v=<?php echo CTSAssetVersion('DataStream.js'); ?>"></script>
		<script src="DatePicker.js?v=<?php echo CTSAssetVersion('DatePicker.js'); ?>"></script>
		<script>
			ApplyFilters();
		</script>
	</body>
</html>
