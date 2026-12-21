(function(window, document) {

	var textarea = document.getElementById('text');
	var totalOut = document.getElementById('total');
	var totalChars = document.getElementById('total-chars');
	var taperOut = document.getElementById('taper');
	var taperChars = document.getElementById('taper-chars');
	var crlf = document.getElementById('crlf');
	var fileInput = document.getElementById('file');
	var openLink = document.getElementById('open');
	var drop = document.getElementById('drop');
	var saveBody = document.querySelector('#save tbody');
	var saveTable = document.getElementById('save');
	var saveNone = document.getElementById('save-none');
	var saveScope = document.getElementById('save-scope');
	var regexNumberGroup = /(?=(?:\d{3})+$)(?!\b)/g;
	var TAPER_LIMIT = 2048;
	var MULTI_ROWS = 40;
	var STORE_KEY = 'taperByteCounterText8';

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

	function count(string, regex) {
		return (string.match(regex) || []).length;
	}

	function sumMatches(string, regex, fn) {
		var total = 0;
		string.replace(regex, function() {
			total += fn.apply(null, arguments);
			return arguments[0];
		});
		return total;
	}

	function escapeRegex(string) {
		return string.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
	}

	function looksLikeTaper(string) {
		return /<\/header>/i.test(string) && /<header[\s>]/i.test(string);
	}

	// Where the closing header tag is: the first one after the <body> tag
	// (template3's head script mentions "</header>" too), or -1.
	function headerEnd(string) {
		var body = string.search(/<body[\s>]/i);
		return string.toLowerCase().indexOf('</header>', body < 0 ? 0 : body);
	}

	// The part of a Taper file that counts toward the limit: everything
	// between the closing header tag and the closing body tag, trimmed.
	function taperPart(string) {
		var start = headerEnd(string);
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

	// Lists the characters that take more than one byte, costliest first,
	// inside the parentheses after the total.
	function showMulti(string, into, prefix) {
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
		into.textContent = '(' + prefix;
		if (rows.length) {
			var chars = 0, bytes = 0;
			rows.forEach(function(r) { chars += r.times; bytes += r.each * r.times; });
			into.append('; ' + formatNumber(chars, 'multi-byte character') + ', ' + formatNumber(bytes, 'byte') + ': ');
			rows.forEach(function(r, i) {
				if (i >= MULTI_ROWS) {
					return;
				}
				if (i) {
					into.append(' ');
				}
				var span = document.createElement('span');
				var name = names[r.cp];
				var isMark = /\p{M}/u.test(String.fromCodePoint(r.cp));
				span.className = name ? 'invisible' : 'char';
				span.textContent = name ? '[' + name + ']' : (isMark ? '\u25CC' : '') + String.fromCodePoint(r.cp);
				span.title = hex(r.cp) + ', ' + formatNumber(r.each, 'byte') + ' each' +
					(r.times > 1 ? ', ' + group(r.times) + ' times = ' + formatNumber(r.each * r.times, 'byte') : '');
				into.appendChild(span);
				if (r.times > 1) {
					into.append('\u00D7' + group(r.times));
				}
			});
			if (rows.length > MULTI_ROWS) {
				into.append(' and ' + group(rows.length - MULTI_ROWS) + ' more');
			}
		}
		into.append(')');
	}

	/* ---------- Byte-saving analysis ---------- */

	var PU_OPEN = '\uE000', PU_CLOSE = '\uE001';
	var regexStringMark = /\uE000(\d+)\uE001/g;

	// Splits JavaScript into code, strings, regular expressions and comments.
	// Returns the code with every string and regex replaced by a marker
	// (so later searches never look inside them), the strings themselves,
	// and the comments.
	function lexJS(src) {
		var masked = '';
		var strings = [];
		var comments = [];
		var i = 0, n = src.length, prev = '';
		while (i < n) {
			var c = src[i], d = src[i + 1], j;
			if (c == '/' && d == '/') {
				j = src.indexOf('\n', i);
				j = j < 0 ? n : j;
				comments.push(src.slice(i, j));
				i = j;
				continue;
			}
			if (c == '/' && d == '*') {
				j = src.indexOf('*/', i + 2);
				j = j < 0 ? n : j + 2;
				comments.push(src.slice(i, j));
				masked += ' ';
				i = j;
				continue;
			}
			if (c == '"' || c == "'" || c == '`') {
				j = i + 1;
				while (j < n && src[j] != c) {
					if (src[j] == '\\') {
						j++;
					} else if (c != '`' && src[j] == '\n') {
						break;
					}
					j++;
				}
				j = Math.min(j + 1, n);
				masked += PU_OPEN + strings.length + PU_CLOSE;
				strings.push(src.slice(i, j));
				prev = '"';
				i = j;
				continue;
			}
			if (c == '/' && (prev == '' || /[(,=:[!&|?{};+\-*%<>~^]/.test(prev) || /\b(?:return|typeof|case|do|else|in|of)\s*$/.test(masked))) {
				j = i + 1;
				var inClass = false;
				while (j < n) {
					var ch = src[j];
					if (ch == '\\') {
						j++;
					} else if (ch == '[') {
						inClass = true;
					} else if (ch == ']') {
						inClass = false;
					} else if ((ch == '/' && !inClass) || ch == '\n') {
						break;
					}
					j++;
				}
				j++;
				while (j < n && /[a-z]/i.test(src[j])) {
					j++;
				}
				masked += PU_OPEN + strings.length + PU_CLOSE;
				strings.push(src.slice(i, j));
				prev = '"';
				i = j;
				continue;
			}
			masked += c;
			if (!/\s/.test(c)) {
				prev = c;
			}
			i++;
		}
		return { masked: masked, strings: strings, comments: comments };
	}

	// CSS: comments out, strings masked.
	function lexCSS(src) {
		var comments = [];
		var strings = [];
		var masked = src.replace(/\/\*[\s\S]*?(?:\*\/|$)|("|')(?:\\.|(?!\1)[^\\\n])*\1?/g, function(match) {
			if (match[0] == '/') {
				comments.push(match);
				return '';
			}
			strings.push(match);
			return PU_OPEN + (strings.length - 1) + PU_CLOSE;
		});
		return { masked: masked, strings: strings, comments: comments };
	}

	// Cuts the poem code into its scripts, its style sheets and the HTML around them.
	function splitCode(code) {
		var js = [], css = [];
		var html = code.replace(/(<script\b[^>]*>)([\s\S]*?)(<\/script\s*>|$)|(<style\b[^>]*>)([\s\S]*?)(<\/style\s*>|$)/gi,
			function(match, so, sBody, sc, to, tBody, tc) {
				if (so) {
					if (!/\bsrc\s*=/i.test(so)) {
						js.push(sBody);
					}
					return so + sc;
				}
				css.push(tBody);
				return to + tc;
			});
		// Inline event handlers (onclick="…") are JavaScript too.
		html.replace(/\son\w+\s*=\s*("([^"]*)"|'([^']*)')/gi, function(m, q, a, b) {
			js.push(a != null ? a : b);
			return m;
		});
		return { js: js, css: css, html: html };
	}

	var JS_WORDS = ('break case catch class const continue debugger default delete do else export extends false finally for function if import in ' +
		'instanceof let new null of return super switch this throw true try typeof var void while with yield async await static get set undefined NaN Infinity arguments')
		.split(' ');

	function isBrowserGlobal(name) {
		// The tool's own element ids are window properties too; don't count those.
		return name in window && !document.getElementById(name);
	}

	// Names the code declares (var, let, const, function, class, parameters)
	// or assigns as new globals.
	function declaredNames(masked) {
		var found = new Set();
		var regexDecl = /\b(?:var|let|const)\s+/g, m;
		while ((m = regexDecl.exec(masked))) {
			var depth = 0, piece = '', k = regexDecl.lastIndex;
			for (; k < masked.length; k++) {
				var c = masked[k];
				if ('([{'.indexOf(c) > -1) {
					depth++;
				} else if (')]}'.indexOf(c) > -1) {
					if (!depth) {
						break;
					}
					depth--;
				} else if (!depth && (c == ';' || c == '\n')) {
					break;
				}
				if (!depth && c == ',') {
					addLead(piece);
					piece = '';
				} else if (!depth) {
					piece += c;
				}
			}
			addLead(piece);
		}
		function addLead(piece) {
			var lead = piece.match(/^\s*([A-Za-z_$][\w$]*)/);
			lead && found.add(lead[1]);
		}
		masked.replace(/\b(?:function|class)\s+([A-Za-z_$][\w$]*)/g, function(x, name) {
			found.add(name);
			return x;
		});
		masked.replace(/\bfunction\b[^(]*\(([^)]*)\)/g, function(x, params) {
			params.split(',').forEach(addLead);
			return x;
		});
		masked.replace(/\(([^()]*)\)\s*=>/g, function(x, params) {
			params.split(',').forEach(addLead);
			return x;
		});
		masked.replace(/(?:^|[^\w$.])([A-Za-z_$][\w$]*)\s*=>/g, function(x, name) {
			found.add(name);
			return x;
		});
		masked.replace(/(?:^|[;{}\n,(])\s*([A-Za-z_$][\w$]*)\s*=(?![=>])/g, function(x, name) {
			if (!isBrowserGlobal(name)) {
				found.add(name);
			}
			return x;
		});
		masked.replace(/\b(?:for)\s*\(\s*([A-Za-z_$][\w$]*)\s+(?:of|in)\b/g, function(x, name) {
			found.add(name);
			return x;
		});
		JS_WORDS.forEach(function(word) {
			found.delete(word);
		});
		return found;
	}

	function topList(items, max) {
		items.sort(function(a, b) { return b.save - a.save; });
		var shown = items.slice(0, max).map(function(item) { return item.label; });
		return shown.join(', ') + (items.length > max ? ', and ' + (items.length - max) + ' more' : '');
	}

	function analyse(code) {
		var rows = [];
		function add(kind, found, save, how) {
			if (found > 0 && save > 0) {
				rows.push({ kind: kind, found: found, save: save, how: how });
			}
		}
		var parts = splitCode(code);
		var js = parts.js.map(lexJS);
		var css = parts.css.map(lexCSS);
		var jsCode = js.map(function(x) { return x.masked; }).join('\n;\n');
		var jsStrings = [].concat.apply([], js.map(function(x) { return x.strings; }));
		var cssCode = css.map(function(x) { return x.masked; }).join('\n');
		var cssStrings = [].concat.apply([], css.map(function(x) { return x.strings; }));
		var tags = (parts.html.match(/<[^>]*>/g) || []).join(' ');

		/* Whitespace, over the whole poem code */
		var lines = code.split('\n');
		var indent = 0, trailing = 0, blankLines = 0, blankBytes = 0;
		lines.forEach(function(line) {
			if (/^[ \t]*$/.test(line)) {
				blankLines++;
				blankBytes += line.length + 1;
				return;
			}
			indent += line.match(/^[ \t]*/)[0].length;
			trailing += line.match(/[ \t]*$/)[0].length;
		});
		add('Whitespace: indentation at the start of lines', count(code, /^[ \t]+(?=\S)/gm), indent,
			'Delete it. Indentation never matters in HTML, CSS or JavaScript (only inside <pre>, template strings and similar text).');
		add('Whitespace: spaces and tabs at the end of lines', count(code, /\S[ \t]+$/gm), trailing, 'Delete them.');
		add('Whitespace: blank lines', blankLines, blankBytes, 'Delete them (each one also takes a line break).');

		var codeBreaks = 0;
		parts.js.concat(parts.css).forEach(function(src) {
			var nonBlank = src.split('\n').filter(function(line) { return /\S/.test(line); }).length;
			codeBreaks += Math.max(0, nonBlank - 1);
		});
		add('Whitespace: line breaks inside <script> and <style>', codeBreaks, codeBreaks,
			'Join the lines. In CSS any line break can go. In JavaScript a line break sometimes ends a statement: put a ; in its place there (0 bytes saved) or the code may break.');
		var tagBreaks = count(parts.html, />[ \t]*\n\s*</g);
		add('Whitespace: line breaks between HTML tags', tagBreaks, tagBreaks,
			'Join the tags (>< with nothing between). Between inline elements (span, a, b, i…) this removes a visible space.');

		// Spaces inside lines: those next to punctuation can go; runs can shrink to one.
		var punctSave = 0, punctCount = 0, runSave = 0, runCount = 0;
		function innerSpaces(masked, punct, keepPair) {
			masked.split('\n').forEach(function(line) {
				var body = line.replace(/^[ \t]+|[ \t]+$/g, '');
				var regex = /[ \t]+/g, m;
				while ((m = regex.exec(body))) {
					var before = body[m.index - 1], after = body[m.index + m[0].length];
					if (keepPair(before, after)) {
						if (m[0].length > 1) {
							runCount++;
							runSave += m[0].length - 1;
						}
					} else if (punct.test(before) || punct.test(after)) {
						punctCount++;
						punctSave += m[0].length;
					} else if (m[0].length > 1) {
						runCount++;
						runSave += m[0].length - 1;
					}
				}
			});
		}
		js.forEach(function(x) {
			innerSpaces(x.masked, /[{}()[\];,:=<>+\-*/%!&|?^~.]/, function(a, b) {
				// "a + +b", "a - -b" and "x - --y" need their space.
				return /[+-]/.test(a) && a == b;
			});
		});
		css.forEach(function(x) {
			// Only where it's always safe: around { } ; , > ~ and after a colon.
			// Not before ":" (descendant pseudo-classes), not around + or - (calc), not before "(" (and (…)).
			x.masked.split('\n').forEach(function(line) {
				var body = line.replace(/^[ \t]+|[ \t]+$/g, '');
				var regex = /[ \t]+/g, m;
				while ((m = regex.exec(body))) {
					var before = body[m.index - 1], after = body[m.index + m[0].length];
					if (/[{};,>~:]/.test(before) || /[{};,>~!]/.test(after)) {
						punctCount++;
						punctSave += m[0].length;
					} else if (m[0].length > 1) {
						runCount++;
						runSave += m[0].length - 1;
					}
				}
			});
		});
		add('Whitespace: spaces next to punctuation in code', punctCount, punctSave,
			'Delete spaces around = { } ( ) ; , + and the like in JavaScript, and around { } ; , : in CSS: a = b + c; → a=b+c;');
		add('Whitespace: runs of several spaces in code', runCount, runSave,
			'Shrink each run to one space.');
		var htmlInner = sumMatches(parts.html.replace(/^[ \t]+|[ \t]+$/gm, ''), /<[^>]*>/g, function(tag) {
			return sumMatches(tag, /\s{2,}|\s+(?=\/?>)|\s*=\s*(?=\S)/g, function(ws) {
				return ws.length - (/^\s{2,}$/.test(ws) ? 1 : 0) - (/=/.test(ws) ? 1 : 0);
			});
		});
		add('Whitespace: extra spaces inside HTML tags', htmlInner ? 1 : 0, htmlInner,
			'<div  id = "a" > → <div id="a">');

		/* Comments */
		var jsComments = [].concat.apply([], js.map(function(x) { return x.comments; }));
		var cssComments = [].concat.apply([], css.map(function(x) { return x.comments; }));
		var htmlComments = parts.html.match(/<!--[\s\S]*?-->/g) || [];
		var allComments = jsComments.concat(cssComments, htmlComments);
		add('Comments', allComments.length, allComments.reduce(function(s, c) { return s + byteLength(c); }, 0),
			'Delete // and /* */ comments in code and <!-- --> comments in HTML. (Taper\u2019s template comment above the header doesn\u2019t count.)');

		/* Long names */
		var nameItems = [];
		declaredNames(jsCode).forEach(function(name) {
			if (name.length < 2) {
				return;
			}
			var uses = count(jsCode, new RegExp('(?<![\\w$.])' + escapeRegex(name) + '(?![\\w$])', 'g'));
			if (uses) {
				nameItems.push({ label: name + ' \u00d7' + uses, save: uses * (name.length - 1) });
			}
		});
		add('Names: JavaScript variables and functions longer than one letter', nameItems.length,
			nameItems.reduce(function(s, x) { return s + x.save; }, 0),
			'Rename to single letters (there are 52, plus _ and $). ' + topList(nameItems, 8) + '.');

		var idSet = new Set(), classSet = new Set();
		tags.replace(/\sid\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi, function(x, a, b, c) {
			idSet.add((a || b || c || '').trim());
			return x;
		});
		tags.replace(/\sclass\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi, function(x, a, b, c) {
			(a || b || c || '').split(/\s+/).forEach(function(name) { name && classSet.add(name); });
			return x;
		});
		var idItems = [];
		var stringText = jsStrings.concat(cssStrings).join(' ');
		function wordCount(text, name) {
			return count(text, new RegExp('(?<![\\w$-])' + escapeRegex(name) + '(?![\\w$-])', 'g'));
		}
		idSet.forEach(function(name) {
			if (name.length < 2) {
				return;
			}
			var uses = wordCount(tags, name) + wordCount(cssCode, name) + wordCount(jsCode, name) + wordCount(stringText, name);
			idItems.push({ label: '#' + name + ' \u00d7' + uses, save: uses * (name.length - 1) });
		});
		classSet.forEach(function(name) {
			if (name.length < 2) {
				return;
			}
			var uses = wordCount(tags, name) + wordCount(cssCode, name) + wordCount(stringText, name);
			idItems.push({ label: '.' + name + ' \u00d7' + uses, save: uses * (name.length - 1) });
		});
		add('Names: ids and classes longer than one letter', idItems.length,
			idItems.reduce(function(s, x) { return s + x.save; }, 0),
			'Rename everywhere they appear (HTML, CSS, JavaScript). ' + topList(idItems, 8) + '.');

		var tagItems = [];
		var swap = { div: 'b, i, p, s, u or q with CSS', span: 'b, i, s, u or q with CSS', section: 'p or b', article: 'p or b', main: 'p or b',
			aside: 'p or b', strong: 'b', em: 'i', label: 'b with CSS', blockquote: 'q with CSS', nav: 'p or b', figure: 'p' };
		Object.keys(swap).forEach(function(tag) {
			var opens = count(parts.html, new RegExp('<' + tag + '(?=[\\s>/])', 'gi'));
			var closes = count(parts.html, new RegExp('</' + tag + '\\s*>', 'gi'));
			var inCss = count(cssCode, new RegExp('(?<![\\w$.#-])' + tag + '(?![\\w$-])', 'gi'));
			var inJs = count(stringText, new RegExp('([\'"`])' + tag + '\\1', 'gi'));
			var uses = opens + closes + inCss + inJs;
			if (uses) {
				tagItems.push({ label: '<' + tag + '> \u00d7' + uses + ' (\u2192 ' + swap[tag] + ')', save: uses * (tag.length - 1) });
			}
		});
		add('Names: tags longer than one letter', tagItems.length, tagItems.reduce(function(s, x) { return s + x.save; }, 0),
			'One-letter tags carry their own look (b is bold, i italic, p has margins, q adds quotes): reset it in CSS if needed. ' + topList(tagItems, 6) + '.');

		/* Lists of strings */
		var arrayItems = [];
		var regexArray = new RegExp('\\[\\s*(?:' + PU_OPEN + '\\d+' + PU_CLOSE + '\\s*,\\s*)+' + PU_OPEN + '\\d+' + PU_CLOSE + '\\s*,?\\s*\\]', 'g');
		js.forEach(function(x) {
			(x.masked.match(regexArray) || []).forEach(function(literal) {
				var values = [], ok = true, original = 2;
				literal.replace(regexStringMark, function(mark, index) {
					var s = x.strings[index];
					if (!/^["'`]/.test(s) || /\\|\$\{/.test(s)) {
						ok = false;
					}
					values.push(s.slice(1, -1));
					return mark;
				});
				if (!ok) {
					return;
				}
				// Compare with the list already written without spaces, so the whitespace rows aren't counted twice.
				original = byteLength(literal.replace(/\s+/g, '').replace(regexStringMark, function(mark, index) { return x.strings[index]; }));
				var sep = [' ', ',', '|', ';', '/'].find(function(c) {
					return values.every(function(v) { return v.indexOf(c) < 0; });
				});
				if (!sep) {
					return;
				}
				var shorter = '`' + values.join(sep) + '`.split`' + sep + '`';
				var save = original - byteLength(shorter);
				if (save > 0) {
					arrayItems.push({ label: '[' + values.slice(0, 3).map(function(v) { return JSON.stringify(v); }).join(',') +
						(values.length > 3 ? ',\u2026' : '') + '] (\u2212' + save + ')', save: save });
				}
			});
		});
		add('Arrays of strings', arrayItems.length, arrayItems.reduce(function(s, x) { return s + x.save; }, 0),
			'Write the list as one string and split it: ["red","green","blue"] \u2192 `red green blue`.split` `. ' + topList(arrayItems, 4) + '.');
		var splitCalls = count(jsCode, new RegExp('\\.split\\(\\s*' + PU_OPEN + '\\d+' + PU_CLOSE + '\\s*\\)', 'g'));
		add('split() calls', splitCalls, splitCalls * 2, '.split(",") \u2192 .split`,` (a tagged template saves the parentheses).');

		/* Numbers and colors */
		var leadZero = count(jsCode + '\n' + cssCode, /(?<![\w.$#-])0\.\d/g);
		add('Numbers: leading zeros', leadZero, leadZero, '0.5 \u2192 .5');
		var trailZero = 0, trailSave = 0;
		(jsCode + '\n' + cssCode).replace(/(?<![\w.$#])\d+\.(\d*?)(0+)(?![\d.])/g, function(x, frac, zeros) {
			trailZero++;
			trailSave += zeros.length + (frac ? 0 : 1);
			return x;
		});
		add('Numbers: trailing zeros after the point', trailZero, trailSave, '1.50 \u2192 1.5, 2.0 \u2192 2');
		var bigCount = 0, bigSave = 0;
		jsCode.replace(/(?<![\w.$#])\d+?(0{3,})(?![\w.$])/g, function(x, zeros) {
			bigCount++;
			bigSave += zeros.length - 1 - String(zeros.length).length;
			return x;
		});
		add('Numbers: round thousands in JavaScript', bigCount, bigSave, '1000 \u2192 1e3, 60000 \u2192 6e4');
		var zeroUnits = 0, zeroUnitSave = 0;
		cssCode.replace(/(?<![\w.#-])0(px|em|rem|vh|vw|vmin|vmax|pt|ch|ex)(?![\w-])/g, function(x, unit) {
			zeroUnits++;
			zeroUnitSave += unit.length;
			return x;
		});
		add('CSS: units on zero', zeroUnits, zeroUnitSave, '0px \u2192 0 (keep 0% and 0s, which need their unit in some places)');
		var allColorText = cssCode + ' ' + stringText + ' ' + tags;
		var shortHex = count(allColorText, /#([\da-f])\1([\da-f])\2([\da-f])\3(?![\da-f])/gi);
		add('Colors: six-digit codes that have a three-digit form', shortHex, shortHex * 3, '#ffcc00 \u2192 #fc0');
		var namedSave = 0, namedCount = 0;
		var shorterNames = { '#ff0000': 'red', '#f00': 'red', '#d2b48c': 'tan', '#808080': 'gray', '#008000': 'green', '#000080': 'navy', '#800000': 'maroon',
			'#ffa500': 'orange', '#fffafa': 'snow', '#ffd700': 'gold', '#cd853f': 'peru', '#dda0dd': 'plum', '#fa8072': 'salmon', '#a0522d': 'sienna',
			'#ff6347': 'tomato', '#ee82ee': 'violet', '#f5deb3': 'wheat', '#00ffff': 'cyan', '#c0c0c0': 'silver', '#ff7f50': 'coral', '#fffff0': 'ivory',
			'#f0e68c': 'khaki', '#faf0e6': 'linen', '#808000': 'olive', '#008080': 'teal', '#800080': 'purple', '#a52a2a': 'brown', '#4b0082': 'indigo' };
		allColorText.replace(/#[\da-f]{6}(?![\da-f])|#[\da-f]{3}(?![\da-f])/gi, function(color) {
			var word = shorterNames[color.toLowerCase()];
			if (word && word.length < color.length) {
				namedCount++;
				namedSave += color.length - word.length;
			}
			return color;
		});
		add('Colors: codes with a shorter name', namedCount, namedSave, '#ff0000 \u2192 red, #d2b48c \u2192 tan, #008080 \u2192 teal');

		/* JavaScript shortcuts */
		var fnCount = count(jsCode, /\bfunction\b/g);
		add('JavaScript: function \u2192 arrow function', fnCount, fnCount * 6,
			'function(a){\u2026} \u2192 (a)=>{\u2026} or a=>{\u2026}; function f(a){\u2026} \u2192 f=a=>{\u2026}. About 6 bytes each, more if the body is a single return. Arrows don\u2019t have their own this.');
		var constCount = count(jsCode, /\bconst\b/g);
		add('JavaScript: const \u2192 let', constCount, constCount * 2, 'Or drop the keyword and use a global (a=1), if the name isn\u2019t taken.');
		var eqCount = count(jsCode, /[=!]==/g);
		add('JavaScript: === and !==', eqCount, eqCount, '=== \u2192 ==, !== \u2192 != (only where both sides are the same type).');
		var trueCount = count(jsCode, /(?<![\w$.])true(?![\w$])/g), falseCount = count(jsCode, /(?<![\w$.])false(?![\w$])/g);
		add('JavaScript: true and false', trueCount + falseCount, trueCount * 2 + falseCount * 3, 'true \u2192 !0, false \u2192 !1 (or 1 and 0 where a number will do).');
		var floorCount = count(jsCode, /\bMath\.floor\(/g);
		add('JavaScript: Math.floor()', floorCount, floorCount * 10, 'Math.floor(x) \u2192 x|0 (for numbers under 2 billion; add parentheses if x is an expression: (a+b)|0).');
		var windowCount = count(jsCode, /(?<![\w$.])window\.(?=[A-Za-z_$])/g);
		add('JavaScript: window. before globals', windowCount, windowCount * 7, 'window.innerWidth \u2192 innerWidth');
		var semis = count(jsCode, /;\s*\}/g) + count(cssCode, /;\s*\}/g);
		add('Semicolons before }', semis, semis, '{a();b();} \u2192 {a();b()}; in CSS {color:red;} \u2192 {color:red}');
		var byIdSave = 0, byIdCount = 0;
		jsCode.replace(new RegExp('(?:document\\.)?(?:getElementById\\(\\s*' + PU_OPEN + '(\\d+)' + PU_CLOSE + '\\s*\\)|querySelector\\(\\s*' + PU_OPEN + '(\\d+)' + PU_CLOSE + '\\s*\\))', 'g'),
			function(call, a, b) {
				var s = jsStrings[a != null ? a : b] || '';
				var id = s.slice(1, -1).replace(/^#/, '');
				if (b != null && s.slice(1, 2) != '#') {
					return call;
				}
				if (/^[A-Za-z_$][\w$]*$/.test(id) && !isBrowserGlobal(id)) {
					byIdCount++;
					byIdSave += byteLength(call.replace(regexStringMark, function() { return s; })) - id.length;
				}
				return call;
			});
		add('JavaScript: looking up elements by id', byIdCount, byIdSave,
			'Every element with an id is already a global variable: document.getElementById("box") \u2192 box (if no variable has the same name).');

		// Long names used over and over: alias them once.
		var repeatItems = [];
		var globalsSeen = {};
		jsCode.replace(/(?<![\w$.])(document|Math|window|console|String|Array|Object|JSON|Date|performance|navigator)(?![\w$])/g, function(x, name) {
			globalsSeen[name] = (globalsSeen[name] || 0) + 1;
			return x;
		});
		Object.keys(globalsSeen).forEach(function(name) {
			var k = globalsSeen[name], L = name.length;
			var save = k * (L - 1) - (L + 3);
			if (k >= 3 && save > 0) {
				repeatItems.push({ label: name + ' \u00d7' + k + ' (' + name[0] + '=' + name + ')', save: save });
			}
		});
		var propsSeen = {};
		jsCode.replace(/\.([A-Za-z_$][\w$]{4,})(?![\w$])/g, function(x, name) {
			propsSeen[name] = (propsSeen[name] || 0) + 1;
			return x;
		});
		Object.keys(propsSeen).forEach(function(name) {
			var k = propsSeen[name], L = name.length;
			var save = k * (L + 1 - 3) - (L + 5);
			if (k >= 3 && save > 0) {
				repeatItems.push({ label: '.' + name + ' \u00d7' + k, save: save });
			}
		});
		add('JavaScript: long names used again and again', repeatItems.length, repeatItems.reduce(function(s, x) { return s + x.save; }, 0),
			'Store them once under a short name: M=Math then M.random(); for a method, R=\'fillRect\' then c[R](\u2026), or a helper such as r=n=>Math.random()*n. Estimates after the cost of the alias. ' + topList(repeatItems, 6) + '.');

		/* HTML */
		var quoteCount = count(tags, /\s[\w-]+\s*=\s*(["'])[^"'\s=<>`]+\1/g);
		add('HTML: quotes around attribute values', quoteCount, quoteCount * 2, 'id="box" \u2192 id=box (only values without spaces or = < > \' " `).');
		var typeAttrs = 0, typeSave = 0;
		tags.replace(/\s+type\s*=\s*(["']?)text\/(?:javascript|css)\1/gi, function(x) {
			typeAttrs++;
			typeSave += x.length;
			return x;
		});
		add('HTML: type attributes on <script> and <style>', typeAttrs, typeSave, 'Delete them: type="text/javascript" and type="text/css" are the default.');
		var optional = 0, optionalSave = 0;
		parts.html.replace(/<\/(?:p|li|td|th|tr|option|dt|dd|tbody|thead)\s*>/gi, function(x) {
			optional++;
			optionalSave += x.length;
			return x;
		});
		add('HTML: optional closing tags', optional, optionalSave, '</p>, </li>, </td>, </tr>, </option> can usually go: the next tag closes them.');
		var selfClose = 0, selfSave = 0;
		parts.html.replace(/<(?:br|img|input|hr|meta|link|source|wbr|area|col|embed|track)\b[^>]*?(\s*\/)>/gi, function(x, slash) {
			selfClose++;
			selfSave += slash.length;
			return x;
		});
		add('HTML: slashes in empty tags', selfClose, selfSave, '<br /> \u2192 <br>');

		/* Characters */
		var vs16 = count(code, /\uFE0F/g);
		add('Characters: emoji style selectors (U+FE0F)', vs16, vs16 * 3,
			'Invisible; asks for the colour-emoji form of the character before it. Many emoji (\u2764\uFE0F, \u2600\uFE0F) can show as plain text symbols without it, so check how it looks after removing.');
		var nbsp = count(code, /\u00A0/g);
		add('Characters: no-break spaces', nbsp, nbsp, 'Replace with ordinary spaces where the line may break there.');

		return rows;
	}

	function showSavings(code, isTaper) {
		var rows = analyse(code);
		rows.sort(function(a, b) { return b.save - a.save; });
		saveScope.textContent = isTaper ?
			'Looking at the poem code only (the part that counts toward Taper\u2019s ' + group(TAPER_LIMIT) + ' bytes).' :
			'No Taper header found, so this looks at all the text.';
		saveBody.textContent = '';
		saveTable.hidden = rows.length == 0;
		saveNone.hidden = rows.length > 0;
		rows.forEach(function(r) {
			var tr = document.createElement('tr');
			cell(tr, r.kind, 'kind');
			cell(tr, group(r.found), 'n');
			cell(tr, formatNumber(r.save, 'byte'), 'n');
			cell(tr, r.how, 'how');
			saveBody.appendChild(tr);
		});
	}

	/* ---------- W3C validation ---------- */

	var W3C_URL = 'https://validator.w3.org/nu/?out=json';
	var w3cRun = document.getElementById('w3c-run');
	var w3cStatus = document.getElementById('w3c-status');
	var w3cResults = document.getElementById('w3c-results');
	var w3cFallback = document.getElementById('w3c-fallback');
	var w3cChecked = null; // the text the shown results are for

	// Messages every <style> inside a Taper poem gets: the poem code sits in
	// <body>, and HTML only allows <style> there in a narrow case. Browsers
	// apply such style sheets all the same.
	function isBodyStyleMessage(message) {
		return /^A \u201cstyle\u201d element in \u201cbody\u201d must be the first child/.test(message) ||
			/^Style rule \u201c[\s\S]*\u201d not allowed outside an \u201c@scope\u201d rule in a \u201cstyle\u201d element in \u201cbody\u201d/.test(message);
	}

	// First and last line of the poem code in the full text, or null.
	function poemLines(full) {
		var start = headerEnd(full);
		if (start < 0) {
			return null;
		}
		start += '</header>'.length;
		var end = full.toLowerCase().lastIndexOf('</body>');
		if (end < start) {
			end = full.length;
		}
		var lineAt = function(index) {
			return full.slice(0, index).split('\n').length;
		};
		var lead = full.slice(start, end).match(/^\s*/)[0].length;
		var body = full.slice(start, end).replace(/\s+$/, '');
		return { first: lineAt(start + lead), last: lineAt(start + body.length) };
	}

	function messageItem(m) {
		var li = document.createElement('li');
		var kind = m.type == 'error' ? 'Error' : m.type == 'non-document-error' ? 'Checker problem' :
			m.subType == 'warning' ? 'Warning' : 'Note';
		li.className = kind.toLowerCase().replace(/\s/g, '-');
		var head = document.createElement('span');
		head.className = 'w3c-kind';
		head.textContent = kind;
		li.appendChild(head);
		var where = m.lastLine ? ' Line ' + (m.firstLine && m.firstLine != m.lastLine ? m.firstLine + '\u2013' : '') + m.lastLine +
			(m.lastColumn ? ', column ' + (m.firstColumn && m.firstColumn != m.lastColumn ? m.firstColumn + '\u2013' : '') + m.lastColumn : '') + ': ' : ' ';
		li.appendChild(document.createTextNode(where + m.message));
		if (m.extract) {
			var code = document.createElement('code');
			code.className = 'extract';
			var s = m.hiliteStart || 0, n = m.hiliteLength || 0;
			code.appendChild(document.createTextNode(m.extract.slice(0, s)));
			var mark = document.createElement('mark');
			mark.textContent = m.extract.slice(s, s + n);
			code.appendChild(mark);
			code.appendChild(document.createTextNode(m.extract.slice(s + n)));
			li.appendChild(code);
		}
		return li;
	}

	function messageGroup(title, note, messages, open) {
		var box = document.createElement('details');
		box.className = 'w3c-group';
		box.open = open;
		var summary = document.createElement('summary');
		summary.textContent = title + ' (' + describe(messages) + ')';
		box.appendChild(summary);
		if (note) {
			var p = document.createElement('p');
			p.className = 'note';
			p.textContent = note;
			box.appendChild(p);
		}
		var ol = document.createElement('ol');
		messages.forEach(function(m) {
			ol.appendChild(messageItem(m));
		});
		box.appendChild(ol);
		return box;
	}

	function describe(messages) {
		var errors = messages.filter(function(m) { return m.type != 'info'; }).length;
		var warnings = messages.length - errors;
		var parts = [];
		errors && parts.push(formatNumber(errors, 'error'));
		warnings && parts.push(formatNumber(warnings, messages.some(function(m) { return m.subType == 'warning'; }) ? 'warning' : 'note'));
		return parts.join(', ') || 'none';
	}

	function showW3C(full, messages) {
		w3cResults.textContent = '';
		w3cResults.hidden = false;
		var lines = poemLines(full);
		var poem = [], template = [], styles = [], other = [];
		messages.forEach(function(m) {
			var line = m.lastLine || m.firstLine;
			var inPoem = lines && line >= lines.first && line <= lines.last;
			if (!lines) {
				other.push(m);
			} else if (inPoem && isBodyStyleMessage(m.message)) {
				styles.push(m);
			} else if (inPoem) {
				poem.push(m);
			} else {
				template.push(m);
			}
		});
		var summary = document.createElement('p');
		summary.className = 'w3c-summary';
		if (!messages.length) {
			summary.textContent = 'No errors or warnings: the W3C checker found nothing to report.';
			summary.classList.add('ok');
		} else if (lines) {
			summary.textContent = 'Poem code: ' + describe(poem) + '. Template: ' + describe(template) + '.' +
				(styles.length ? ' Plus ' + formatNumber(styles.length, 'message') + ' about <style> in the poem code, listed separately below.' : '');
			summary.classList.toggle('ok', !poem.length && !template.length);
		} else {
			summary.textContent = 'Found ' + describe(other) + '.';
		}
		w3cResults.appendChild(summary);
		if (lines) {
			poem.length && w3cResults.appendChild(messageGroup('In the poem code (lines ' + lines.first + '\u2013' + lines.last + ')', '', poem, true));
			template.length && w3cResults.appendChild(messageGroup('In the template (outside the poem code)',
				'These are in the part every Taper work shares. Check the header, comment and style against the issue\u2019s template before changing anything.', template, true));
			styles.length && w3cResults.appendChild(messageGroup('<style> inside the poem code',
				'Taper puts the poem code inside <body>, and HTML allows <style> there only as the first child of its parent with every rule inside @scope { }. ' +
				'Browsers apply these style sheets anyway, so these messages are expected for most works with a <style> in the poem code. ' +
				'Other problems with the CSS itself (misspelled properties, bad values) are listed above with the poem code.', styles, false));
		} else if (other.length) {
			w3cResults.appendChild(messageGroup('Messages', '', other, true));
		}
	}

	w3cRun.addEventListener('click', function() {
		var full = textarea.value.replace(/\r\n/g, '\n');
		w3cRun.disabled = true;
		w3cStatus.textContent = 'Checking\u2026';
		w3cFallback.hidden = true;
		fetch(W3C_URL, {
			method: 'POST',
			headers: { 'Content-Type': 'text/html; charset=utf-8' },
			body: full
		}).then(function(response) {
			if (!response.ok) {
				throw new Error('The checker answered ' + response.status + ' ' + response.statusText + '.');
			}
			return response.json();
		}).then(function(data) {
			w3cChecked = full;
			showW3C(full, data.messages || []);
			w3cStatus.textContent = 'Checked ' + new Date().toLocaleTimeString() + ' (Nu Html Checker ' + (data.version || '') + ').';
		}).catch(function(error) {
			w3cStatus.textContent = 'Could not reach the W3C checker (' + (/^The checker/.test(error.message) ? error.message : 'check your connection, or try again in a minute') +
				'). You can try again later, or open the text in the W3C\u2019s own checker page:';
			w3cFallback.hidden = false;
		}).then(function() {
			w3cRun.disabled = false;
		});
	});

	// Fallback: post the text to the W3C's own checker page in a new tab (no JSON service needed)
	document.getElementById('w3c-open').addEventListener('click', function() {
		var form = document.createElement('form'), field = document.createElement('textarea'), show = document.createElement('input');
		form.method = 'post';
		form.enctype = 'multipart/form-data';
		form.action = 'https://validator.w3.org/nu/#textarea';
		form.target = '_blank';
		field.name = 'content';
		field.value = textarea.value.replace(/\r\n/g, '\n');
		show.type = 'hidden';
		show.name = 'showsource';
		show.value = 'yes';
		form.append(field, show);
		form.hidden = true;
		document.body.append(form);
		form.submit();
		form.remove();
	});

	function markW3CStale(full) {
		if (w3cChecked !== null && full !== w3cChecked) {
			w3cChecked = null;
			w3cResults.classList.add('stale');
			w3cStatus.textContent = 'The text has changed since this check: click the button to check again.';
		} else if (w3cChecked !== null) {
			w3cResults.classList.remove('stale');
		}
	}

	/* ---------- Counting ---------- */

	function update() {
		var full = textarea.value.replace(/\r\n/g, '\n');
		var totalBytes = byteLength(full);
		totalOut.textContent = formatNumber(totalBytes, 'byte');
		showMulti(full, totalChars, formatNumber([...full].length, 'character'));

		var part = taperPart(full);
		var taperBytes = part === null ? null : byteLength(part);
		taperOut.classList.toggle('none', part === null);
		taperOut.classList.toggle('over', taperBytes > TAPER_LIMIT);
		if (part === null) {
			taperOut.textContent = 'no Taper header found';
			taperChars.textContent = '';
		} else {
			taperOut.textContent = formatNumber(taperBytes, 'byte');
			taperChars.textContent = taperBytes > TAPER_LIMIT ?
				'(' + formatNumber(taperBytes - TAPER_LIMIT, 'byte') + ' over Taper\u2019s ' + group(TAPER_LIMIT) + ')' :
				'(' + formatNumber([...part].length, 'character') + ')';
		}

		// Files with Windows line endings take one more byte per line break on disk.
		crlf.hidden = true;
		if (rawFile !== null && /\r\n/.test(rawFile)) {
			var rawPart = taperPart(rawFile);
			crlf.hidden = false;
			crlf.textContent = 'This file uses Windows line endings (CR LF), one more byte per line break. Counted with them, as saved on disk: ' +
				formatNumber(byteLength(rawFile), 'byte') + ' in total' +
				(rawPart !== null ? ', ' + formatNumber(byteLength(rawPart), 'byte') + ' of poem code' : '') + '.';
		}

		var scope = part === null ? full : part;
		if (saveTable) { // the Editor Edition lists minification opportunities; this page does not
			showSavings(scope, part !== null);
		}

		markW3CStale(full);

		if (storage) {
			storage[STORE_KEY] = full;
		}
	}

	function setText(text, fromFile) {
		rawFile = fromFile ? text : null;
		textarea.value = text;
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
		fetched.textContent = 'Loading ' + url + '\u2026';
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
			fetched.textContent = 'The box holds a page address, so the counts above are for the address itself. ' +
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

	var pending = null;
	textarea.addEventListener('input', function() {
		rawFile = null;
		// Update once per frame, however fast the typing.
		cancelAnimationFrame(pending);
		pending = requestAnimationFrame(update);
		checkAddress();
	});
	openLink.addEventListener('click', function(event) {
		event.preventDefault();
		fileInput.click();
	});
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

	if (storage && storage[STORE_KEY] != null && storage[STORE_KEY] !== '') {
		textarea.value = storage[STORE_KEY];
	}

	if (location.hash) {
		window.onhashchange();
	} else {
		update();
	}

}(this, document));
