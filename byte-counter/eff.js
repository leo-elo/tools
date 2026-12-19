(function(window, document) {

	var textarea = document.getElementById('text');
	var characters = document.getElementById('characters');
	var bytes = document.getElementById('bytes');
	var result = document.getElementById('result');
	var fill = document.getElementById('fill');
	var remaining = document.getElementById('remaining');
	var source = document.getElementById('source');
	var crlf = document.getElementById('crlf');
	var limitInput = document.getElementById('limit');
	var fileInput = document.getElementById('file');
	var drop = document.getElementById('drop');
	var permalink = document.getElementById('permalink');
	var multiTable = document.getElementById('multi');
	var multiNone = document.getElementById('multi-none');
	var multiMore = document.getElementById('multi-more');
	var wsBody = document.querySelector('#ws tbody');
	var wsSave = document.getElementById('ws-save');
	var modeInputs = document.querySelectorAll('input[name=mode]');
	var regexNumberGroup = /(?=(?:\d{3})+$)(?!\b)/g;
	var PERMALINK_MAX = 2000; // characters; longer text makes an unwieldy address
	var MULTI_ROWS = 40;

	// The text as read from a file, before the textarea turned CRLF into LF.
	// Cleared as soon as the text is edited.
	var rawFile = null;

	// https://mathiasbynens.be/notes/localstorage-pattern
	var storage = (function() {
		var uid = new Date;
		var storage;
		var result;
		try {
			(storage = window.localStorage).setItem(uid, uid);
			result = storage.getItem(uid) == uid;
			storage.removeItem(uid);
			return result && storage;
		} catch (exception) {}
	}());

	function encode(string) {
		// URL-encode some more characters to avoid issues when using permalink URLs in Markdown
		return encodeURIComponent(string).replace(/['()_*]/g, function(character) {
			return '%' + character.charCodeAt().toString(16);
		});
	}

	function group(number) {
		return String(number).replace(regexNumberGroup, ',');
	}

	function formatNumber(number, unit) {
		return group(number) + ' ' + unit + (number == 1 ? '' : 's');
	}

	function byteLength(string) {
		return new Blob([string]).size;
	}

	function utf8Size(codePoint) {
		return codePoint < 0x80 ? 1 : codePoint < 0x800 ? 2 : codePoint < 0x10000 ? 3 : 4;
	}

	function mode() {
		return document.querySelector('input[name=mode]:checked').value;
	}

	function setMode(value) {
		for (var i = 0; i < modeInputs.length; i++) {
			modeInputs[i].checked = modeInputs[i].value == value;
		}
	}

	function looksLikeTaper(string) {
		return /<\/header>/i.test(string) && /<header[\s>]/i.test(string);
	}

	// The part of a Taper file that counts toward the limit: everything
	// between the closing header tag and the closing body tag, trimmed.
	function taperPart(string) {
		var start = string.search(/<\/header>/i);
		if (start < 0) {
			return null;
		}
		start += '</header>'.length;
		var end = string.toLowerCase().lastIndexOf('</body>');
		if (end < start) {
			end = string.length;
		}
		return string.slice(start, end).replace(/^\s+|\s+$/g, '');
	}

	var names = {
		0x00A0: 'no-break space',
		0x00AD: 'soft hyphen',
		0x2002: 'en space',
		0x2003: 'em space',
		0x2009: 'thin space',
		0x200A: 'hair space',
		0x200B: 'zero-width space',
		0x200C: 'zero-width non-joiner',
		0x200D: 'zero-width joiner',
		0x2028: 'line separator',
		0x2029: 'paragraph separator',
		0x202F: 'narrow no-break space',
		0x2060: 'word joiner',
		0x3000: 'ideographic space',
		0xFE0E: 'text style selector',
		0xFE0F: 'emoji style selector',
		0xFEFF: 'byte order mark'
	};

	function hex(codePoint) {
		var h = codePoint.toString(16).toUpperCase();
		return 'U+' + ('0000' + h).slice(-Math.max(4, h.length));
	}

	function cell(row, text, className) {
		var td = document.createElement('td');
		td.textContent = text;
		if (className) {
			td.className = className;
		}
		row.appendChild(td);
		return td;
	}

	function showMulti(string) {
		var counts = new Map();
		for (var ch of string) {
			var cp = ch.codePointAt(0);
			if (cp >= 0x80) {
				counts.set(cp, (counts.get(cp) || 0) + 1);
			}
		}
		var rows = Array.from(counts, function(entry) {
			return { cp: entry[0], times: entry[1], each: utf8Size(entry[0]) };
		}).sort(function(a, b) {
			return b.each * b.times - a.each * a.times || a.cp - b.cp;
		});
		var tbody = multiTable.tBodies[0];
		tbody.textContent = '';
		multiNone.hidden = rows.length > 0;
		multiTable.hidden = rows.length == 0;
		var total = 0;
		rows.forEach(function(r, i) {
			total += r.each * r.times;
			if (i >= MULTI_ROWS) {
				return;
			}
			var tr = document.createElement('tr');
			var name = names[r.cp];
			var isMark = /\p{M}/u.test(String.fromCodePoint(r.cp));
			if (name) {
				cell(tr, '(' + name + ')', 'invisible');
			} else {
				cell(tr, (isMark ? '\u25CC' : '') + String.fromCodePoint(r.cp), 'char');
			}
			cell(tr, hex(r.cp));
			cell(tr, r.each, 'n');
			cell(tr, group(r.times), 'n');
			cell(tr, group(r.each * r.times), 'n');
			tbody.appendChild(tr);
		});
		var extra = rows.length - MULTI_ROWS;
		multiMore.hidden = rows.length == 0;
		multiMore.textContent = (extra > 0 ? 'Showing the ' + MULTI_ROWS + ' costliest of ' + group(rows.length) + ' different characters. ' : '') +
			'In all, these characters take ' + formatNumber(total, 'byte') + '; as plain 1-byte characters they would take ' +
			formatNumber(rows.reduce(function(s, r) { return s + r.times; }, 0), 'byte') + '.';
	}

	function showWhitespace(string) {
		var lines = string.split('\n');
		var breaks = lines.length - 1;
		var indent = 0, trailing = 0, blankWs = 0, blankLines = 0, inner = 0, tabs = 0;
		lines.forEach(function(line) {
			tabs += (line.match(/\t/g) || []).length;
			if (/^[ \t]*$/.test(line)) {
				if (line.length || lines.length > 1) {
					blankLines++;
				}
				blankWs += line.length;
				return;
			}
			var lead = line.match(/^[ \t]*/)[0].length;
			var tail = line.match(/[ \t]*$/)[0].length;
			indent += lead;
			trailing += tail;
			inner += (line.slice(lead, line.length - tail).match(/[ \t]/g) || []).length;
		});
		// A blank line between two lines costs its own line break.
		var blankBreaks = Math.max(0, Math.min(blankLines, breaks));
		var rows = [
			['Line breaks (' + group(breaks) + ')', breaks],
			['Indentation at the start of lines', indent],
			['Spaces and tabs at the end of lines', trailing],
			['Blank lines (' + group(blankLines) + '), their spaces and tabs', blankWs],
			['Spaces and tabs between other characters', inner]
		];
		wsBody.textContent = '';
		var total = 0;
		rows.forEach(function(r) {
			total += r[1];
			var tr = document.createElement('tr');
			cell(tr, r[0]);
			cell(tr, group(r[1]), 'n');
			wsBody.appendChild(tr);
		});
		var tr = document.createElement('tr');
		cell(tr, 'All whitespace' + (tabs ? ' (' + formatNumber(tabs, 'tab') + ', 1 byte each)' : ''));
		cell(tr, group(total), 'n');
		tr.style.fontWeight = 'bold';
		wsBody.appendChild(tr);
		var save = indent + trailing + blankWs + blankBreaks;
		wsSave.textContent = save ?
			'Removing indentation, end-of-line spaces and blank lines would save up to ' + formatNumber(save, 'byte') +
			'. Check before removing: in some code (text inside <pre>, template strings, some languages) that whitespace matters.' :
			'No indentation, end-of-line spaces or blank lines to remove.';
	}

	function update() {
		var full = textarea.value.replace(/\r\n/g, '\n');
		var taper = mode() == 'taper';
		var counted = full;
		source.hidden = true;
		if (taper) {
			var part = taperPart(full);
			if (part === null) {
				source.hidden = false;
				source.textContent = 'No </header> found, so this counts all the text. Paste a whole Taper file to count only its poem code.';
			} else {
				counted = part;
				source.hidden = false;
				source.textContent = 'Counting only the poem code: everything after </header> and before </body>, without the blank space at either end.';
			}
		}

		var byteCount = byteLength(counted);
		var characterCount = [...counted].length;
		characters.textContent = formatNumber(characterCount, 'character');
		bytes.textContent = formatNumber(byteCount, 'byte');

		var limit = parseInt(limitInput.value, 10);
		if (limit > 0) {
			var over = byteCount > limit;
			result.classList.toggle('over', over);
			fill.style.width = Math.min(100, byteCount / limit * 100) + '%';
			remaining.textContent = over ?
				formatNumber(byteCount - limit, 'byte') + ' over the ' + group(limit) + '-byte limit.' :
				formatNumber(limit - byteCount, 'byte') + ' left of ' + group(limit) + '.';
			fill.parentNode.hidden = remaining.hidden = false;
		} else {
			result.classList.remove('over');
			fill.parentNode.hidden = remaining.hidden = true;
		}

		// Files with Windows line endings take one more byte per line break on disk.
		crlf.hidden = true;
		if (rawFile !== null && /\r\n/.test(rawFile)) {
			var rawCounted = taper ? (taperPart(rawFile) || rawFile) : rawFile;
			var rawBytes = byteLength(rawCounted);
			if (rawBytes != byteCount) {
				crlf.hidden = false;
				crlf.textContent = 'This file uses Windows line endings (CR LF). Counted with them, as saved on disk, it is ' +
					formatNumber(rawBytes, 'byte') + '; the count above uses one byte per line break, as Unix and Mac files do.';
			}
		}

		showMulti(counted);
		showWhitespace(counted);

		if (full.length <= PERMALINK_MAX) {
			permalink.hidden = false;
			permalink.hash = encode(full);
		} else {
			permalink.hidden = true;
		}

		if (storage) {
			storage.byteCountText = full;
			storage.byteCountMode = mode();
			storage.byteCountLimit = limitInput.value;
		}
	}

	function setText(text, fromFile) {
		rawFile = fromFile ? text : null;
		textarea.value = text;
		wasTaper = looksLikeTaper(text);
		if (wasTaper) {
			setMode('taper');
		}
		update();
	}

	function readFile(file) {
		if (!file) {
			return;
		}
		var reader = new FileReader();
		reader.onload = function() {
			setText(String(reader.result).replace(/^\uFEFF/, ''), true);
		};
		reader.readAsText(file);
	}

	// A page address on its own: try to load the page's source.
	var fetched = document.getElementById('fetched');
	var fetchTimer = null;
	var fetchCount = 0;
	var regexURL = /^\s*(https?:\/\/[^\s]+)\s*$/i;

	function loadAddress(url) {
		var ticket = ++fetchCount;
		fetched.hidden = false;
		fetched.textContent = 'Loading ' + url + '…';
		fetch(url, { credentials: 'omit' }).then(function(response) {
			if (!response.ok) {
				throw new Error('The site answered ' + response.status + ' ' + response.statusText + '.');
			}
			return response.text();
		}).then(function(text) {
			if (ticket != fetchCount || !regexURL.test(textarea.value)) {
				return;
			}
			setText(text.replace(/^\uFEFF/, ''), true);
			fetched.hidden = false;
			fetched.textContent = 'Loaded the source of ' + url + '.';
		}).catch(function(error) {
			if (ticket != fetchCount) {
				return;
			}
			fetched.hidden = false;
			fetched.textContent = 'The box holds a page address, so the count above is for the address itself. ' +
				'This tool could not read ' + url + ' (' + (/^The site/.test(error.message) ? error.message : 'the site does not let other sites read its pages') + '). ' +
				'To count the page: open it, choose View Page Source (Ctrl+U or Option-Command-U), select all, copy, and paste it here. Or save the page and drop the file here.';
		});
	}

	function checkAddress() {
		clearTimeout(fetchTimer);
		var match = textarea.value.match(regexURL);
		if (!match) {
			fetchCount++;
			fetched.hidden = true;
			return;
		}
		fetchTimer = setTimeout(function() {
			loadAddress(match[1]);
		}, 400);
	}

	// Switch to Taper mode when the box turns into a Taper file, however the
	// text got there (paste, menu, drag, typing). Choosing a mode by hand still
	// wins until the box stops looking like a Taper file.
	var wasTaper = looksLikeTaper(textarea.value);
	var lastLength = textarea.value.length;
	textarea.addEventListener('input', function(event) {
		rawFile = null;
		var isTaper = looksLikeTaper(textarea.value);
		var bigChange = /^insertFrom/.test(event.inputType || '') ||
			Math.abs(textarea.value.length - lastLength) > 200;
		lastLength = textarea.value.length;
		if (isTaper && (!wasTaper || bigChange)) {
			setMode('taper');
		}
		wasTaper = isTaper;
		update();
		checkAddress();
	});
	for (var i = 0; i < modeInputs.length; i++) {
		modeInputs[i].addEventListener('change', update);
	}
	limitInput.addEventListener('input', update);
	fileInput.addEventListener('change', function() {
		readFile(fileInput.files[0]);
		fileInput.value = '';
	});

	['dragenter', 'dragover'].forEach(function(type) {
		document.addEventListener(type, function(event) {
			if (event.dataTransfer && Array.prototype.indexOf.call(event.dataTransfer.types, 'Files') > -1) {
				event.preventDefault();
				drop.classList.add('over');
			}
		});
	});
	['dragleave', 'drop'].forEach(function(type) {
		document.addEventListener(type, function(event) {
			if (type == 'dragleave' && event.relatedTarget) {
				return;
			}
			drop.classList.remove('over');
		});
	});
	document.addEventListener('drop', function(event) {
		var file = event.dataTransfer && event.dataTransfer.files[0];
		if (file) {
			event.preventDefault();
			readFile(file);
		}
	});

	window.onhashchange = function() {
		setText(decodeURIComponent(location.hash.slice(1)), false);
	};

	if (storage) {
		storage.byteCountMode && setMode(storage.byteCountMode);
		storage.byteCountLimit && (limitInput.value = storage.byteCountLimit);
		storage.byteCountText != null && (textarea.value = storage.byteCountText);
	}
	wasTaper = looksLikeTaper(textarea.value);

	if (location.hash) {
		window.onhashchange();
	} else {
		update();
	}

}(this, document));
