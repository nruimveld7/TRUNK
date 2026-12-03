function EscapeHtml(s) {
	return String(s)
		.replaceAll('&', '&amp;')
		.replaceAll('<', '&lt;')
		.replaceAll('>', '&gt;')
		.replaceAll('"', '&quot;')
		.replaceAll("'", '&#039;');
}

function IsLiveMode() {
	const params = new URLSearchParams(window.location.search);
	return params.has('live');
}

function IsDebugMode() {
	const params = new URLSearchParams(window.location.search);
	for (const key of params.keys()) {
		if (key.toLowerCase() === 'debug') {
			return true;
		}
	}
	return false;
}

let g_isVerboseMode = false;

function IsVerboseMode() {
	return g_isVerboseMode;
}

function BuildLiveModeUrl(isLive) {
	const url = new URL(window.location.href);
	if (isLive) {
		url.searchParams.set('live', '1');
	} else {
		url.searchParams.delete('live');
	}
	return url.toString();
}

function GetPageRoot() {
	return document.querySelector('.page');
}

function GetInitialDateIso() {
	const root = GetPageRoot();
	return root ? (root.getAttribute('data-start-date-iso') || '') : '';
}

function GetInitialShiftKey() {
	const root = GetPageRoot();
	return root ? (root.getAttribute('data-shift-key') || 'day') : 'day';
}

function AppendReportModeParams(url) {
	const params = [];
	if (IsLiveMode()) {
		params.push('live=1');
	}
	if (IsDebugMode()) {
		params.push('debug=1');
	}
	if (params.length === 0) {
		return url;
	}
	return url + (url.indexOf('?') >= 0 ? '&' : '?') + params.join('&');
}

function UpdateLiveModeToggle() {
	const isLive = IsLiveMode();
	const button = $('#liveModeToggle');
	if (!button.length) {
		return;
	}

	button.attr('data-live', isLive ? 'true' : 'false');
	button.attr('aria-label', isLive ? 'Disable live mode' : 'Enable live mode');
	button.attr('title', isLive ? 'Reload without the live query parameter' : 'Reload with the live query parameter');
}

function InitLiveModeToggle() {
	UpdateLiveModeToggle();

	$('#liveModeToggle').on('click', function() {
		window.location.href = BuildLiveModeUrl(!IsLiveMode());
	});
}

function UpdateVerboseModeToggle() {
	const isVerbose = IsVerboseMode();
	const button = $('#verboseModeToggle');
	if (!button.length) {
		return;
	}

	button.attr('data-verbose', isVerbose ? 'true' : 'false');
	button.attr('aria-pressed', isVerbose ? 'true' : 'false');
	button.attr('aria-label', isVerbose ? 'Use simple descriptions' : 'Use verbose descriptions');
	button.attr('title', isVerbose ? 'Show simple operator descriptions' : 'Show detailed engineering descriptions');
}

function InitVerboseModeToggle() {
	UpdateVerboseModeToggle();

	$('#verboseModeToggle').on('click', function() {
		g_isVerboseMode = !g_isVerboseMode;
		UpdateVerboseModeToggle();
		UpdateVisibleStatusDescriptions();
	});
}

function BuildStatusDescriptionHtml(simpleHtml, verboseHtml) {
	const simpleHidden = IsVerboseMode() ? ' hidden' : '';
	const verboseHidden = IsVerboseMode() ? '' : ' hidden';
	return (
		"<span data-description-mode='simple'" + simpleHidden + ">" + (simpleHtml || '') + "</span>" +
		"<span data-description-mode='verbose'" + verboseHidden + ">" + (verboseHtml || simpleHtml || '') + "</span>"
	);
}

function UpdateVisibleStatusDescriptions() {
	const isVerbose = IsVerboseMode();
	$("[data-description-mode='simple']").prop('hidden', isVerbose);
	$("[data-description-mode='verbose']").prop('hidden', !isVerbose);
}

function ClearStreamedRows() {
	$('#ctsReportTable tbody tr.report-row').remove();
	$('#ctsReportTable tbody tr.stream-error-row').remove();
	if ($('#summaryRow').length) {
		$('#sumCoils').text('0');
		$('#sumCoils2').text('0');
		$('#sumBadCoils').text('0');
		$('#sumBadOD1').text('0');
		$('#sumOD1Den').text('0');
		$('#sumBadOD2').text('0');
		$('#sumOD2Den').text('0');
		$('#sumBadID').text('0');
		$('#sumIDDen').text('0');
		if ($('#sumProgress').length) {
			$('#sumProgress').text('0/0');
		}
		$('#summaryRow').show();
	}
}

function GetRowKey(msg) {
	if (!msg) {
		return '';
	}
	if (msg.isWarning) {
		return '__warning__';
	}
	return String(msg.rowKey || msg.coil || msg.time || '');
}

function GetRowFingerprint(msg) {
	return JSON.stringify({
		key: GetRowKey(msg),
		time: msg && msg.time ? String(msg.time) : '',
		coil: msg && msg.coil ? String(msg.coil) : '',
        sourceWarning: msg && msg.sourceWarning ? String(msg.sourceWarning) : '',
		orderedOD1: msg && typeof msg.orderedOD1 !== 'undefined' ? String(msg.orderedOD1) : '',
		orderedOD2: msg && typeof msg.orderedOD2 !== 'undefined' ? String(msg.orderedOD2) : '',
		orderedID: msg && typeof msg.orderedID !== 'undefined' ? String(msg.orderedID) : '',
		od1StatusHtml: msg && msg.od1StatusHtml ? String(msg.od1StatusHtml) : '',
		od1VerboseStatusHtml: msg && msg.od1VerboseStatusHtml ? String(msg.od1VerboseStatusHtml) : '',
		od2StatusHtml: msg && msg.od2StatusHtml ? String(msg.od2StatusHtml) : '',
		od2VerboseStatusHtml: msg && msg.od2VerboseStatusHtml ? String(msg.od2VerboseStatusHtml) : '',
		idStatusHtml: msg && msg.idStatusHtml ? String(msg.idStatusHtml) : '',
		idVerboseStatusHtml: msg && msg.idVerboseStatusHtml ? String(msg.idVerboseStatusHtml) : '',
        od1Uncertain: msg && msg.od1Uncertain ? 1 : 0,
        od2Uncertain: msg && msg.od2Uncertain ? 1 : 0,
        idUncertain: msg && msg.idUncertain ? 1 : 0,
		debugReports: msg && msg.debugReports ? msg.debugReports : null,
		od1Good: msg && msg.od1Good ? 1 : 0,
		od2Good: msg && msg.od2Good ? 1 : 0,
		idGood: msg && msg.idGood ? 1 : 0,
		isWarning: msg && msg.isWarning ? 1 : 0
	});
}

function BuildOrderedValuesHtml(msg) {
	if (!msg || msg.isWarning) {
		return '';
	}
	return (
		"<div class='coil-details'>" +
            (msg.sourceWarning ? "<div class='coil-details__line coil-details__warning'>" + EscapeHtml(msg.sourceWarning) + "</div>" : "") +
			"<div class='coil-details__line'>1.25&quot; OD: " + EscapeHtml(msg.orderedOD1 || '') + "</div>" +
			"<div class='coil-details__line'>2&quot; OD: " + EscapeHtml(msg.orderedOD2 || '') + "</div>" +
			"<div class='coil-details__line'>ID: " + EscapeHtml(msg.orderedID || '') + "</div>" +
		"</div>"
	);
}

function BuildDebugHtml(msg) {
	if (!IsDebugMode() || !msg || msg.isWarning) {
		return '';
	}

	const reports = msg.debugReports || {};
	const reportLabels = [
		['od1', '1.25" OD'],
		['od2', '2" OD'],
		['id', 'ID']
	];
	let html = "<div class='debug-reports'>";

	reportLabels.forEach(function(reportInfo) {
		const debugReport = reports[reportInfo[0]];
		const report = debugReport && debugReport.entry ? debugReport.entry : debugReport;
		const decodedFlags = debugReport && debugReport.decodedFlags ? debugReport.decodedFlags : {};
		html += "<div class='debug-report'><div class='debug-report__title'>" + EscapeHtml(reportInfo[1]) + "</div>";
		html += "<div class='debug-report__columns'><div class='debug-report__raw'>";
		html += "<div class='debug-report__subtitle'>Entry data</div>";
		if (!report || typeof report !== 'object') {
			html += "<div class='debug-report__entry'>Report unavailable</div>";
		} else {
			Object.keys(report).forEach(function(key) {
				const rawValue = report[key];
				let value = rawValue;
				if (rawValue === null) {
					value = 'null';
				} else if (typeof rawValue === 'object') {
					value = JSON.stringify(rawValue);
				}
				html +=
					"<div class='debug-report__entry'><span class='debug-report__key'>" + EscapeHtml(key) +
					":</span> <span class='debug-report__value'>" + EscapeHtml(value) + "</span></div>";
			});
		}
		html += "</div><div class='debug-report__decoded'>";
		html += "<div class='debug-report__subtitle'>Decoded flags</div>";

		const flagFields = Object.keys(decodedFlags);
		if (flagFields.length === 0) {
			html += "<div class='debug-report__entry'>No flag data available</div>";
		} else {
			flagFields.forEach(function(fieldName) {
				html += "<div class='debug-flags__field'>" + EscapeHtml(fieldName) + "</div>";
				const flags = Array.isArray(decodedFlags[fieldName]) ? decodedFlags[fieldName] : [];
				flags.forEach(function(flag) {
					const value = Number(flag.value) === 1 ? 1 : 0;
					html +=
						"<div class='debug-flag debug-flag--" + (value ? 'set' : 'clear') + "'>" +
						"<span class='debug-flag__bit'>Bit " + EscapeHtml(flag.bit) + "</span> " +
						"<span class='debug-flag__name'>" + EscapeHtml(flag.name) + ":</span> " +
						"<span class='debug-flag__value'>" + value + "</span></div>";
				});
			});
		}
		html += '</div></div></div>';
	});

	return html + '</div>';
}

function BuildReportRowHtml(msg) {
	const rowKey = EscapeHtml(GetRowKey(msg));
	const rowFingerprint = EscapeHtml(GetRowFingerprint(msg));
	if (msg && msg.isWarning) {
		return (
			"<tr class='stream-error-row report-row' " +
				"data-warning='1' " +
				"data-rowkey='" + rowKey + "' " +
				"data-rowfingerprint='" + rowFingerprint + "' " +
				"data-od1good='0' " +
				"data-od2good='0' " +
				"data-idgood='0' " +
				"data-hasanyerror='1'>" +
				"<td class='cell cell--time'>" + EscapeHtml(msg.time || "") + "</td>" +
				"<td class='cell cell--coil'>" + EscapeHtml(msg.coil || "Warning") + "</td>" +
				"<td class='cell cell--status is-bad' colspan='3'>" + BuildStatusDescriptionHtml(msg.od1StatusHtml, msg.od1VerboseStatusHtml) + "</td>" +
				(IsDebugMode() ? "<td class='cell cell--debug'></td>" : '') +
			"</tr>"
		);
	}

    const hasAnyError = (msg.od1Good == 0 || msg.od2Good == 0 || msg.idGood == 0) ? 1 : 0;
    const od1Class = msg.od1Uncertain ? 'is-uncertain' : (msg.od1Good ? 'is-ok' : 'is-bad');
    const od2Class = msg.od2Uncertain ? 'is-uncertain' : (msg.od2Good ? 'is-ok' : 'is-bad');
    const idClass = msg.idUncertain ? 'is-uncertain' : (msg.idGood ? 'is-ok' : 'is-bad');
	return (
		"<tr class='report-row' " +
			"data-rowkey='" + rowKey + "' " +
			"data-rowfingerprint='" + rowFingerprint + "' " +
			"data-od1good='" + msg.od1Good + "' " +
			"data-od2good='" + msg.od2Good + "' " +
			"data-idgood='"  + msg.idGood  + "' " +
			"data-hasanyerror='" + hasAnyError + "'>" +
			"<td class='cell cell--time'>" + EscapeHtml(msg.time) + "</td>" +
			"<td class='cell cell--coil'>" + EscapeHtml(msg.coil) + BuildOrderedValuesHtml(msg) + "</td>" +
            "<td class='cell cell--status " + od1Class + "'>" + BuildStatusDescriptionHtml(msg.od1StatusHtml, msg.od1VerboseStatusHtml) + "</td>" +
            "<td class='cell cell--status " + od2Class + "'>" + BuildStatusDescriptionHtml(msg.od2StatusHtml, msg.od2VerboseStatusHtml) + "</td>" +
            "<td class='cell cell--status " + idClass + "'>" + BuildStatusDescriptionHtml(msg.idStatusHtml, msg.idVerboseStatusHtml) + "</td>" +
			(IsDebugMode() ? "<td class='cell cell--debug'>" + BuildDebugHtml(msg) + "</td>" : '') +
		"</tr>"
	);
}

function CreateReportRowElement(msg) {
	return $(BuildReportRowHtml(msg));
}

function AppendStreamErrorRow(message) {
	$('#ctsReportTable tbody').append(
		"<tr class='stream-error-row'><td colspan='" + (IsDebugMode() ? '6' : '5') + "' class='error-cell'>" + EscapeHtml(message) + "</td></tr>"
	);
}

function AppendReportRow(msg) {
	$('#ctsReportTable tbody').append(CreateReportRowElement(msg));
}

function UpdateSummary(msg) {
	if ($('#summaryRow').length === 0) {
		return;
	}
	$('#summaryRow').show();
	$('#sumCoils').text(msg.numCoils);
	$('#sumCoils2').text(msg.numCoils);
	$('#sumBadCoils').text(msg.numBadCoils);
	$('#sumBadOD1').text(msg.numBadOD1);
	$('#sumOD1Den').text(msg.numOD1Den);
	$('#sumBadOD2').text(msg.numBadOD2);
	$('#sumOD2Den').text(msg.numOD2Den);
	$('#sumBadID').text(msg.numBadID);
	$('#sumIDDen').text(msg.numIDDen);
	if ($('#sumProgress').length && typeof msg.rowsProcessed !== 'undefined') {
		$('#sumProgress').text(msg.rowsProcessed + "/" + msg.numCoils);
	}
	const cells = $('#summaryRow td.cell--summary');
	if (cells.length >= 5) {
		$(cells[1]).toggleClass('is-bad', msg.numBadCoils > 0).toggleClass('is-ok', msg.numBadCoils <= 0);
		$(cells[2]).toggleClass('is-bad', msg.numBadOD1 > 0).toggleClass('is-ok', msg.numBadOD1 <= 0);
		$(cells[3]).toggleClass('is-bad', msg.numBadOD2 > 0).toggleClass('is-ok', msg.numBadOD2 <= 0);
		$(cells[4]).toggleClass('is-bad', msg.numBadID  > 0).toggleClass('is-ok', msg.numBadID  <= 0);
	}
}

let g_pendingFilter = false;
function RequestFilter() {
	if (g_pendingFilter) {
		return;
	}
	g_pendingFilter = true;
	requestAnimationFrame(() => {
		g_pendingFilter = false;
		ApplyFilters();
	});
}

$('#beginDate').change(function() {
	var selectedDate = $('#beginDate').val();
	var selectedShift = GetShift();
	LoadData(selectedDate, selectedShift);
});

$('#shift').click(function() {
	var selectedDate = GetDate();
	var selectedShift = "day";
	if($('#shift').val() == "Day Shift")
	{
		selectedShift = "night";
	}
	LoadData(selectedDate, selectedShift);
});

$('#ErrorsOnly').change(function() {
	ApplyFilters();
});

$('#ErrorsOnlyContainer').on('click', function (event) {
	if ($(event.target).is('input, label')) {
		return;
	}
	const checkbox = $('#ErrorsOnly');
	checkbox.prop('checked', !checkbox.prop('checked')).trigger('change');
});

$('#OD1InchRequired').change(function() {
	ApplyFilters();
});

$('#OD1InchRequiredContainer').on('click', function (event) {
	if ($(event.target).is('input, label')) {
		return;
	}
	const checkbox = $('#OD1InchRequired');
	checkbox.prop('checked', !checkbox.prop('checked')).trigger('change');
});

$('#OD2InchRequired').change(function() {
	ApplyFilters();
});

$('#OD2InchRequiredContainer').on('click', function (event) {
	if ($(event.target).is('input, label')) {
		return;
	}
	const checkbox = $('#OD2InchRequired');
	checkbox.prop('checked', !checkbox.prop('checked')).trigger('change');
});

$('#IDRequired').change(function() {
	ApplyFilters();
});

$('#IDRequiredContainer').on('click', function (event) {
	if ($(event.target).is('input, label')) {
		return;
	}
	const checkbox = $('#IDRequired');
	checkbox.prop('checked', !checkbox.prop('checked')).trigger('change');
});

let g_loadDataSeq = 0;
let g_activeSlowToken = '';
let g_activeSlowController = null;
let g_liveRefreshTimer = null;
let g_liveRefreshInFlight = false;

function YieldForPaint() {
	return new Promise(function(resolve) {
		requestAnimationFrame(function() {
			setTimeout(resolve, 0);
		});
	});
}

async function FetchJson(url, signal) {
	const resp = await fetch(url, {
		cache: 'no-store',
		signal: signal
	});

	if (!resp.ok) {
		throw new Error('HTTP ' + resp.status + ' from ' + url);
	}

	return await resp.json();
}

function CancelSlowToken(token) {
	if (!token) {
		return;
	}

	try {
		fetch('DataStreamCancel.php?token=' + encodeURIComponent(token) + '&_=' + Date.now(), {
			cache: 'no-store'
		});
	} catch (e) {
		// Non-fatal cleanup failure.
	}
}

function BuildStreamUrl(dateISO, shiftKey, endpoint, bench) {
	let url = endpoint;
	if (IsLiveMode()) {
		if (bench) {
			url += '?bench=1';
		}
		return AppendReportModeParams(url);
	}
	url +=
		'?date=' + encodeURIComponent(dateISO) +
		'&shift=' + encodeURIComponent(shiftKey) +
		(bench ? '&bench=1' : '');
	return AppendReportModeParams(url);
}

function GetLiveSummaryFromRows(rows) {
	if (!rows || rows.length === 0) {
		return {
			numCoils: 0,
			numBadCoils: 0,
			numBadOD1: 0,
			numOD1Den: 0,
			numBadOD2: 0,
			numOD2Den: 0,
			numBadID: 0,
			numIDDen: 0,
			rowsProcessed: 0
		};
	}
	return rows[rows.length - 1];
}

function ApplyLiveSnapshot(snapshot) {
	const tbody = $('#ctsReportTable tbody');
	const summaryRow = $('#summaryRow');
	const orderedRows = Array.isArray(snapshot.rows) ? snapshot.rows : [];
	const desiredKeys = new Set();
	let anchor = summaryRow.length ? summaryRow : null;

	tbody.find('tr.stream-error-row:not([data-warning="1"])').remove();
	tbody.find('tr.stream-error-row[data-warning="1"]').remove();
	if (snapshot.warningRow) {
		const warningEl = CreateReportRowElement(snapshot.warningRow);
		if (anchor && anchor.length) {
			warningEl.insertAfter(anchor);
		} else {
			tbody.prepend(warningEl);
		}
		anchor = warningEl;
	}

	orderedRows.forEach(function(msg) {
		const key = GetRowKey(msg);
		if (!key) {
			return;
		}
		desiredKeys.add(key);
		const fingerprint = GetRowFingerprint(msg);
		let rowEl = tbody.find("tr.report-row").filter(function() {
			return $(this).attr('data-warning') !== '1' && String($(this).attr('data-rowkey') || '') === key;
		}).first();
		if (!rowEl.length) {
			rowEl = CreateReportRowElement(msg);
		} else if (rowEl.attr('data-rowfingerprint') !== fingerprint) {
			const replacement = CreateReportRowElement(msg);
			rowEl.replaceWith(replacement);
			rowEl = replacement;
		}

		if (anchor && anchor.length) {
			rowEl.insertAfter(anchor);
		} else {
			tbody.prepend(rowEl);
		}
		anchor = rowEl;
	});

	tbody.find("tr.report-row[data-warning!='1']").each(function() {
		const rowKey = String($(this).attr('data-rowkey') || '');
		if (!desiredKeys.has(rowKey)) {
			$(this).remove();
		}
	});

	UpdateSummary(snapshot.summary || GetLiveSummaryFromRows(orderedRows));
	RequestFilter();
}

function FetchLiveSnapshot() {
	return new Promise(function(resolve, reject) {
		const rows = [];
		let warningRow = null;
		let latestSummary = null;
		let settled = false;

		if (!window.DataStream || typeof window.DataStream.Start !== 'function') {
			reject(new Error('DataStream.js is not loaded. Ensure DataStream.js is included on the page.'));
			return;
		}

		DataStream.Start('', '', {
			onRow: function(msg) {
				if (msg && msg.isWarning) {
					warningRow = msg;
					return;
				}
				rows.push(msg);
			},
			onSummary: function(msg) {
				if (msg && msg.type === 'row' && !msg.isWarning) {
					latestSummary = msg;
				}
			},
			onHttpError: function(info) {
				if (!settled) {
					settled = true;
					reject(new Error('Stream HTTP error: ' + info.status));
				}
			},
			onException: function(err) {
				if (!settled) {
					settled = true;
					reject(err instanceof Error ? err : new Error(String(err)));
				}
			},
			onError: function(msg) {
				if (!settled) {
					settled = true;
					reject(new Error(msg && msg.message ? msg.message : 'Stream error'));
				}
			},
			onDone: function() {
				if (!settled) {
					settled = true;
					resolve({
						rows: rows,
						warningRow: warningRow,
						summary: latestSummary || GetLiveSummaryFromRows(rows)
					});
				}
			},
			onFinally: function() {
				if (!settled) {
					settled = true;
					reject(new Error('Live stream ended before completion.'));
				}
			}
		}, {
			buildUrl: BuildStreamUrl,
			bench: false,
			debug: false,
			yieldRows: false,
			yieldControl: false
		});
	});
}

function ScheduleLiveRefresh(delayMs) {
	if (!IsLiveMode()) {
		return;
	}
	if (g_liveRefreshTimer) {
		clearTimeout(g_liveRefreshTimer);
	}
	g_liveRefreshTimer = setTimeout(function() {
		LoadLiveData(false);
	}, delayMs);
}

function LoadData(selectedDate, selectedShift) {
	if (IsLiveMode()) {
		LoadLiveData(true);
		return;
	}
	LoadDataAsync(selectedDate, selectedShift);
}

async function LoadLiveData(resetTable) {
	if (g_liveRefreshInFlight) {
		return;
	}

	g_liveRefreshInFlight = true;
	const seq = ++g_loadDataSeq;
	$('#ctsReportTable').css('display', '');
	if (resetTable) {
		$('#loading').css('display', 'block');
		ClearStreamedRows();
	}

	try {
		const snapshot = await FetchLiveSnapshot();
		if (seq !== g_loadDataSeq) {
			return;
		}
		ApplyLiveSnapshot(snapshot);
	} catch (err) {
		if (seq === g_loadDataSeq) {
			console.error(err);
			AppendStreamErrorRow(err && err.message ? err.message : String(err));
		}
	} finally {
		if (seq === g_loadDataSeq) {
			if (resetTable) {
				$('#loading').css('display', 'none');
			}
			ScheduleLiveRefresh(30000);
		}
		g_liveRefreshInFlight = false;
	}
}

async function LoadDataAsync(selectedDate, selectedShift) {
	selectedDate = NormalizeDateForPhp(selectedDate);
	if (!selectedDate) {
		AppendStreamErrorRow('Invalid date format.');
		return;
	}

	const seq = ++g_loadDataSeq;

	if (g_activeSlowController) {
		g_activeSlowController.abort();
		g_activeSlowController = null;
	}

	if (g_activeSlowToken) {
		CancelSlowToken(g_activeSlowToken);
		g_activeSlowToken = '';
	}

	const slowController = new AbortController();
	g_activeSlowController = slowController;

	$('#loading').css('display', 'block');
	$('#ctsReportTable').css('display', '');
	ClearStreamedRows();

	try {
		const initUrl =
			'DataStreamInit.php?date=' + encodeURIComponent(selectedDate) +
			'&shift=' + encodeURIComponent(selectedShift) +
			'&_=' + Date.now();

		const init = await FetchJson(AppendReportModeParams(initUrl), slowController.signal);

		if (seq !== g_loadDataSeq) {
			return;
		}

		if (!init || !init.ok) {
			AppendStreamErrorRow(init && init.message ? init.message : 'Report init failed.');
			$('#loading').css('display', 'none');
			return;
		}

		if (init.bench) {
			console.log('[init bench]', init.bench);
		}

		if (init.meta) {
			UpdateTitle(init.meta.crew, init.meta.shift, init.meta.startDateHuman);
			UpdateShiftButton(init.meta.shift === "Night Shift" ? "night" : "day");
		}

		if (init.summary) {
			UpdateSummary(init.summary);
		}

		if (init.mode === 'empty') {
			RequestFilter();
			$('#loading').css('display', 'none');
			return;
		}

		if (init.mode === 'slow') {
			g_activeSlowToken = init.token || '';

			if (init.warningRow) {
				AppendReportRow(init.warningRow);
				UpdateSummary(init.warningRow);
				RequestFilter();
				await YieldForPaint();
			}

			await LoadSlowRows(init.token, init.total, seq, slowController.signal);

			if (seq === g_loadDataSeq) {
				g_activeSlowToken = '';
				$('#loading').css('display', 'none');
			}
			return;
		}

		// Fast path: keep the existing NDJSON endpoint and frontend row pacing.
		// This intentionally duplicates the lightweight init query, but preserves the
		// original fast report behavior and avoids the Apache-buffered slow path.
		if (!window.DataStream || typeof window.DataStream.Start !== 'function') {
			AppendStreamErrorRow('DataStream.js is not loaded. Ensure DataStream.js is included on the page.');
			$('#loading').css('display', 'none');
			return;
		}

		StartFastStream(selectedDate, selectedShift, seq);
	} catch (err) {
		if (err && err.name === 'AbortError') {
			return;
		}
		if (seq === g_loadDataSeq) {
			console.error(err);
			AppendStreamErrorRow(err && err.message ? err.message : String(err));
			$('#loading').css('display', 'none');
		}
	}
}

function StartFastStream(selectedDate, selectedShift, seq) {
	DataStream.Start(selectedDate, selectedShift, {
		onHttpError: function(info) {
			if (seq !== g_loadDataSeq) {
				return;
			}
			AppendStreamErrorRow('Stream HTTP error: ' + info.status);
		},
		onParseError: function(info) {
			console.error('NDJSON parse error:', info.error, info.line);
		},
		onException: function(err) {
			if (seq !== g_loadDataSeq) {
				return;
			}
			console.error(err);
			AppendStreamErrorRow(err && err.message ? err.message : String(err));
		},
		onMeta: function(msg) {
			if (seq !== g_loadDataSeq) {
				return;
			}
			UpdateTitle(msg.crew, msg.shift, msg.startDateHuman);
			UpdateShiftButton(msg.shift === "Night Shift" ? "night" : "day");
			RequestFilter();
		},
		onRow: function(msg) {
			if (seq !== g_loadDataSeq) {
				return;
			}
			AppendReportRow(msg);
			RequestFilter();
		},
		onSummary: function(msg) {
			if (seq !== g_loadDataSeq) {
				return;
			}
			UpdateSummary(msg);
		},
		onError: function(msg) {
			if (seq !== g_loadDataSeq) {
				return;
			}
			AppendStreamErrorRow(msg && msg.message ? msg.message : 'Stream error');
		},
		onDone: function(msg) {
			if (seq !== g_loadDataSeq) {
				return;
			}
			RequestFilter();
		},
		onFinally: function() {
			if (seq !== g_loadDataSeq) {
				return;
			}
			$('#loading').css('display', 'none');
		},
		onBench: function(msg) {
			if (seq !== g_loadDataSeq) {
				return;
			}
			console.log('[php bench]', msg);
		},
		onChunk: function(info) {
			if (seq !== g_loadDataSeq) {
				return;
			}
			console.log('[stream chunk ' + info.phase + ']', info);
		}
	}, {
		buildUrl: BuildStreamUrl,
		bench: false,
		debug: false,
		yieldRows: true,
		yieldControl: true
	});
}

async function LoadSlowRows(token, total, seq, signal) {
	if (!token) {
		throw new Error('Slow report token was not returned by DataStreamInit.php.');
	}

	for (let i = 0; i < total; i++) {
		if (seq !== g_loadDataSeq) {
			return;
		}

		const url =
			'DataStreamRow.php?token=' + encodeURIComponent(token) +
			'&i=' + encodeURIComponent(i) +
			'&_=' + Date.now();

		const data = await FetchJson(AppendReportModeParams(url), signal);

		if (seq !== g_loadDataSeq) {
			return;
		}

		if (!data || !data.ok) {
			throw new Error(data && data.message ? data.message : 'Row ' + i + ' failed.');
		}

		if (data.bench) {
			console.log('[row bench]', i, data.bench);
		}

		AppendReportRow(data.row);
		UpdateSummary(data.row);
		RequestFilter();

		await YieldForPaint();
	}
}

function GetDate() {
	const input = $('#beginDate');
	if (input.length) {
		return input.val();
	}
	return GetInitialDateIso();
}

function GetShift() {
	const shiftButton = $('#shift');
	if (!shiftButton.length) {
		return GetInitialShiftKey();
	}
	var selectedShift = "day";
	if(shiftButton.val() == "Night Shift") {
		selectedShift = "night";
	}
	return selectedShift;
}

function GetErrorsOnly() {
	if (IsLiveMode()) {
		return false;
	}
	return $('#ErrorsOnly').prop('checked');
}

function GetOD1InchRequired() {
	return $('#OD1InchRequired').prop('checked');
}

function GetOD2InchRequired() {
	return $('#OD2InchRequired').prop('checked');
}

function GetIDRequired() {
	return $('#IDRequired').prop('checked');
}

function ApplyFilters() {
	const errorsOnly = GetErrorsOnly();
	const OD1InchRequired = GetOD1InchRequired();
	const OD2InchRequired = GetOD2InchRequired();
	const IDRequired = GetIDRequired();
	const showAllErrors = !OD1InchRequired && !OD2InchRequired && !IDRequired && errorsOnly;

	$('#ctsReportTable tbody tr.report-row').each(function() {
		const tr = $(this);
		const OD1InchGood = tr.data('od1good') == 1;
		const OD2InchGood = tr.data('od2good') == 1;
		const IDGood = tr.data('idgood') == 1;

		let hasError = false;
		if(errorsOnly) {
			hasError = hasError || ((showAllErrors || OD1InchRequired) && !OD1InchGood);
			hasError = hasError || ((showAllErrors || OD2InchRequired) && !OD2InchGood);
			hasError = hasError || ((showAllErrors || IDRequired) && !IDGood);
			tr.toggle(hasError);
		} else {
			tr.show();
		}
	});
	$('.th-controls--sub').toggleClass('is-hidden', !errorsOnly);
}

function UpdateTitle(crew, shift, date) {
	if (IsLiveMode()) {
		$('#reportTitle').text('CTS Banding Report for the Last 20 Coils');
		return;
	}
	const title = "CTS Banding Report for " + crew + " Crew's " + shift + " on " + date;
	$('#reportTitle').text(title);
}

function UpdateShiftButton(shift) {
	$('#shift').val(shift === 'night' ? 'Night Shift' : 'Day Shift');
}

function NormalizeDateForPhp(selectedDate) {
	selectedDate = String(selectedDate || "").trim();

	// Already ISO (YYYY-MM-DD)
	var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(selectedDate);
	if (m) {
		return selectedDate;
	}

	// Strip weekday prefix like "Thursday " if present
	// (works for any alphabetic weekday name)
    selectedDate = selectedDate.replace(/^[^\d]+/, "").trim();

	// Match M/D/YY, MM/DD/YY, M/D/YYYY, MM/DD/YYYY
	m = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/.exec(selectedDate);
	if (!m) {
		return "";
	}

	var mm = parseInt(m[1], 10);
	var dd = parseInt(m[2], 10);
	var yy = m[3];

	var yyyy = parseInt(yy, 10);
	if (yy.length === 2) {
		yyyy = (2000 + yyyy);
	}

	function Pad2(n) {
		return (n < 10 ? "0" : "") + n;
	}

	// Basic sanity clamp (avoid producing nonsense ISO)
	if (!(mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31 && yyyy >= 1900 && yyyy <= 2100)) {
		return "";
	}
	return yyyy + "-" + Pad2(mm) + "-" + Pad2(dd);
}

function GetCurrentShiftKey() {
	const hour = (new Date()).getHours();
	if (hour < 7) {
        return "night";
    }
	if (hour < 19) {
        return "day";
    }
	return "night";
}

document.addEventListener("datepick", function(e) {
	if (!e || !e.detail || e.detail.cause !== "today") {
		return;
	}

	const now = new Date();

	if (now.getHours() < 7) {
		now.setDate(now.getDate() - 1);

		const yyyy = now.getFullYear();
		const mm = String(now.getMonth() + 1).padStart(2, '0');
		const dd = String(now.getDate()).padStart(2, '0');

		$('#beginDate').val(yyyy + '-' + mm + '-' + dd);
	}

	UpdateShiftButton(GetCurrentShiftKey());
});

// Initial load
$(function() {
	LoadData(GetDate(), GetShift());
});

// ------------------- Excel export -------------------
$('#excel').click(function() {
	var date = GetDate();
	var shift = GetShift();
	var fileName = "CTSReport" + date + shift + ".csv";
	ExportTableToExcel('ctsReportTable', fileName);
});

function ExportTableToExcel(tableID, fileName) {
	if (!fileName) fileName = "CTSReport.csv";

	const original = document.getElementById(tableID);
	if (!original) return;

	// Clone so we can safely remove elements without touching the live UI.
	const table = original.cloneNode(true);

	// Normalize/trim: collapse whitespace and trim ends.
	function CleanText(s) {
		return String(s || "")
			.replace(/\u00A0/g, " ")     // nbsp -> space
			.replace(/\s+/g, " ")        // collapse runs
			.trim();                     // trim ends
	}

	// CSV-escape
	function CsvCell(s) {
		const t = CleanText(s).replace(/"/g, '""');
		return `"${t}"`;
	}

	// Only include visible rows based on the *original* table’s row visibility.
	const origRows = Array.from(original.querySelectorAll("tr"));
	const cloneRows = Array.from(table.querySelectorAll("tr"));

	let csvContent = '\uFEFF'; // BOM for Excel compatibility

	for (let i = 0; i < cloneRows.length; i++) {
		const origRow = origRows[i];
		const row = cloneRows[i];
		if (!origRow || !row) {
			continue;
		}

		// Visible-row test:
		// - offsetParent === null catches display:none and non-laid-out elements
		// - also guard against visibility:hidden and hidden attribute
		const cs = window.getComputedStyle(origRow);
		const isVisible =
			origRow.offsetParent !== null &&
			cs.visibility !== "hidden" &&
			!origRow.hasAttribute("hidden");

		if (!isVisible) {
			continue;
		}

		const cellData = [];
		row.querySelectorAll("th, td").forEach(function (cell) {
			cell.querySelectorAll("input, label").forEach(function (el) {
				el.remove();
			});
			cell.querySelectorAll("[hidden]").forEach(function (el) {
				el.remove();
			});
			cellData.push(CsvCell(cell.innerText));
		});

		// Skip entirely empty rows
		if (cellData.length === 0) {
			continue;
		}
		csvContent += cellData.join(",") + "\n";
	}

	const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });

	if (navigator.msSaveBlob) {
		navigator.msSaveBlob(blob, fileName);
		return;
	}

	const link = document.createElement("a");
	const url = URL.createObjectURL(blob);
	link.setAttribute("href", url);
	link.setAttribute("download", fileName);
	document.body.appendChild(link);
	link.click();
	document.body.removeChild(link);

	// Cleanup object URL
	setTimeout(function () { 
		URL.revokeObjectURL(url);
	}, 0);
}


// ------------------- Theme toggle -------------------
function SetThemeMode(mode, persist) {
	// mode: 'system' | 'light' | 'dark'
	const root = document.documentElement;

	if (mode === 'system') {
		root.removeAttribute('data-theme');
	} else {
		root.setAttribute('data-theme', mode);
	}

	const btn = $('#themeToggle');
	btn.removeClass('is-system is-light is-dark').addClass('is-' + mode);
	btn.attr('data-mode', mode);

	const label = (mode === 'system') ? 'System' : (mode === 'light' ? 'Light' : 'Dark');
	btn.attr('aria-label', 'Theme: ' + label + ' (click to change)');

	if (persist) {
		localStorage.setItem('theme', mode);
	}
}

function CycleThemeMode(current) {
	if (current === 'system') {
		return 'light';
	}
	if (current === 'light')  {
		return 'dark';
	}
	return 'system';
}

function InitThemeToggle() {
	const stored = localStorage.getItem('theme'); // 'system'|'light'|'dark'|null
	const initial = (stored === 'light' || stored === 'dark' || stored === 'system') ? stored : 'system';

	SetThemeMode(initial, false);

	$('#themeToggle').on('click', function() {
		const current = $(this).attr('data-mode') || 'system';
		const next = CycleThemeMode(current);
		SetThemeMode(next, true);
	});
}

$(function () {
	InitVerboseModeToggle();
	InitLiveModeToggle();
	InitThemeToggle();
});
