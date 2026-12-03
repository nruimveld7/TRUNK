// DataStream.js
// Generic NDJSON streaming helper.
//
// Public API (global):
//   DataStream.Start(dateISO, shiftKey, handlers, options)
//   DataStream.Abort()
//
// handlers (all optional):
//   onOpen({ url })
//   onHttpError({ url, status, statusText })
//   onMeta(msg)
//   onRow(msg)
//   onSummary(msg)
//   onBench(msg)            // server-sent {type:'bench', ...}
//   onError(msg)            // server-sent {type:'error', ...}
//   onUnknown(msg)          // any other msg.type
//   onParseError({ line, error })
//   onException(error)      // fetch/read exceptions
//   onDone(msg)             // server-sent {type:'done', ...}
//   onChunk(info)           // client-side stream diagnostic
//   onFinally()             // always
//
// options:
//   endpoint: 'DataStream.php' (default)
//   bench: true|false (default false) => adds &bench=1
//   yieldRows: true|false (default true) => yield a browser paint opportunity after every row
//   yieldControl: true|false (default true) => yield after meta/error/done/bench/unknown messages
//   debug: true|false (default false) => console stream diagnostics
//   buildUrl(dateISO, shiftKey, endpoint, bench) => string

(function (global) {
	'use strict';

	let currentController = null;

	function SafeCall(fn, arg) {
		try {
			if (typeof fn === 'function') {
				return fn(arg);
			}
		} catch (e) {
			// Never let UI callback kill the stream loop.
			console.error('DataStream handler error:', e);
		}
		return undefined;
	}

	function DefaultBuildUrl(dateISO, shiftKey, endpoint, bench) {
		return (
			endpoint +
			"?date=" + encodeURIComponent(dateISO) +
			"&shift=" + encodeURIComponent(shiftKey) +
			(bench ? "&bench=1" : "")
		);
	}

	function YieldForPaint() {
		// requestAnimationFrame fires before paint. Resolving from a 0ms timer
		// inside that rAF gives the browser a real chance to commit the DOM work
		// that the handler just performed before this stream loop continues.
		return new Promise(function(resolve) {
			requestAnimationFrame(function() {
				setTimeout(resolve, 0);
			});
		});
	}

	async function DispatchMessage(msg, handlers, options) {
		const t = msg && msg.type;
		const yieldRows = options.yieldRows !== false;
		const yieldControl = options.yieldControl !== false;

		if (t === 'meta') {
			SafeCall(handlers.onMeta, msg);
			if (yieldControl) {
				await YieldForPaint();
			}
		} else if (t === 'row') {
			SafeCall(handlers.onRow, msg);

			// Preserve legacy behavior: row messages also carry rolling summary data.
			SafeCall(handlers.onSummary, msg);

			if (yieldRows) {
				await YieldForPaint();
			}
		} else if (t === 'summary') {
			SafeCall(handlers.onSummary, msg);
			if (yieldControl) {
				await YieldForPaint();
			}
		} else if (t === 'bench') {
			SafeCall(handlers.onBench, msg);
			if (yieldControl) {
				await YieldForPaint();
			}
		} else if (t === 'error') {
			SafeCall(handlers.onError, msg);
			if (yieldControl) {
				await YieldForPaint();
			}
		} else if (t === 'done') {
			SafeCall(handlers.onDone, msg);
			if (yieldControl) {
				await YieldForPaint();
			}
		} else {
			SafeCall(handlers.onUnknown, msg);
			if (yieldControl) {
				await YieldForPaint();
			}
		}
	}

	async function Start(dateISO, shiftKey, handlers, options) {
		handlers = handlers || {};
		options = options || {};

		// Abort any existing stream.
		if (currentController) {
			currentController.abort();
		}
		currentController = new AbortController();

		const endpoint = options.endpoint || 'DataStream.php';
		const bench = !!options.bench;
		const debug = !!options.debug;
		const buildUrl = (typeof options.buildUrl === 'function') ? options.buildUrl : DefaultBuildUrl;
		const url = buildUrl(dateISO, shiftKey, endpoint, bench);

		SafeCall(handlers.onOpen, { url: url });

		let resp;
		try {
			resp = await fetch(url, {
				signal: currentController.signal,
				cache: 'no-store'
			});
		} catch (e) {
			if (e && e.name === 'AbortError') {
				SafeCall(handlers.onFinally, undefined);
				return;
			}
			SafeCall(handlers.onException, e);
			SafeCall(handlers.onFinally, undefined);
			return;
		}

		if (!resp || !resp.ok || !resp.body) {
			SafeCall(handlers.onHttpError, {
				url: url,
				status: resp ? resp.status : 0,
				statusText: resp ? resp.statusText : 'No response'
			});
			SafeCall(handlers.onFinally, undefined);
			return;
		}

		const reader = resp.body.getReader();
		const decoder = new TextDecoder();
		let buf = '';
		let chunkIndex = 0;
		let totalBytes = 0;
		let totalLines = 0;
		let totalRows = 0;
		let lastChunkAt = performance.now();

		try {
			const fullLoadStart = performance.now();

			while (true) {
				const readStart = performance.now();
				const result = await reader.read();
				const readDelta = performance.now() - readStart;

				if (result.done) {
					break;
				}

				chunkIndex++;
				const now = performance.now();
				const gapMs = now - lastChunkAt;
				lastChunkAt = now;

				const value = result.value;
				const chunkBytes = value ? value.byteLength : 0;
				totalBytes += chunkBytes;

				buf += decoder.decode(value, { stream: true });
				const lines = buf.split('\n');
				buf = lines.pop();

				let parsedMessages = [];
                let chunkRows = 0;
                let chunkLines = 0;

                for (let i = 0; i < lines.length; i++) {
                    const line = lines[i];
                    if (!line || !line.trim()) {
                        continue;
                    }

                    chunkLines++;
                    totalLines++;

                    let msg;
                    try {
                        msg = JSON.parse(line);
                    } catch (e) {
                        SafeCall(handlers.onParseError, { line: line, error: e });
                        continue;
                    }

                    if (msg && msg.type === 'row') {
                        chunkRows++;
                        totalRows++;
                    }

                    parsedMessages.push(msg);
                }

                const receivedInfo = {
                    phase: 'received',
                    chunkIndex: chunkIndex,
                    chunkBytes: chunkBytes,
                    chunkLines: chunkLines,
                    chunkRows: chunkRows,
                    totalBytes: totalBytes,
                    totalLines: totalLines,
                    totalRows: totalRows,
                    readMs: readDelta,
                    gapMs: gapMs
                };

                SafeCall(handlers.onChunk, receivedInfo);
                if (debug) {
                    console.log('[stream chunk received]', receivedInfo);
                }

                const renderStart = performance.now();

                for (let i = 0; i < parsedMessages.length; i++) {
                    await DispatchMessage(parsedMessages[i], handlers, options);
                }

                const renderDelta = performance.now() - renderStart;

                const processedInfo = {
                    phase: 'processed',
                    chunkIndex: chunkIndex,
                    chunkBytes: chunkBytes,
                    chunkLines: chunkLines,
                    chunkRows: chunkRows,
                    totalBytes: totalBytes,
                    totalLines: totalLines,
                    totalRows: totalRows,
                    readMs: readDelta,
                    gapMs: gapMs,
                    renderMs: renderDelta
                };

                SafeCall(handlers.onChunk, processedInfo);
                if (debug) {
                    console.log('[stream chunk processed]', processedInfo);
                }
			}

			// Flush any final unterminated line. NDJSON should end with \n, but this
			// keeps diagnostics/errors robust if a server-side fatal truncates output.
			const finalLine = buf.trim();
			if (finalLine) {
				try {
					await DispatchMessage(JSON.parse(finalLine), handlers, options);
				} catch (e) {
					SafeCall(handlers.onParseError, { line: finalLine, error: e });
				}
			}

			if (debug) {
				console.log('[stream complete]', {
					fullLoadMs: performance.now() - fullLoadStart,
					chunks: chunkIndex,
					bytes: totalBytes,
					lines: totalLines,
					rows: totalRows
				});
			}
		} catch (e) {
			if (e && e.name !== 'AbortError') {
				SafeCall(handlers.onException, e);
			}
		} finally {
			SafeCall(handlers.onFinally, undefined);
			if (currentController && currentController.signal.aborted) {
				currentController = null;
			}
		}
	}

	function Abort() {
		if (currentController) {
			currentController.abort();
		}
	}

	global.DataStream = {
		Start: Start,
		Abort: Abort
	};

})(window);