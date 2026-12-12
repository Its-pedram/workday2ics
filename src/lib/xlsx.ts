// Minimal .xlsx reader: cell values of the first worksheet only. No styles, merged cells or
// formulas (their cached results are read).

export type CellValue = string | number | boolean | null;

export interface Worksheet {
	rowCount: number;
	/** e.g. getCell(5, 'K'). Null when empty. */
	getCell(row: number, column: string): CellValue;
	/** The row's non-empty values, in column order. */
	getRowValues(row: number): CellValue[];
	/** Excel date serial to Date; whole days become midnight UTC. */
	toDate(serial: number): Date;
}

/** Returns undefined if the workbook has no worksheet. */
export async function readFirstWorksheet(data: ArrayBuffer): Promise<Worksheet | undefined> {
	const zip = readZip(data);
	const decoder = new TextDecoder();
	const readXml = async (path: string): Promise<XmlElement | undefined> => {
		const entry = zip.get(path);
		return entry ? parseXml(decoder.decode(await entry())) : undefined;
	};
	const readRels = async (part: string): Promise<Relationship[]> => {
		const rels = await readXml(relsPathFor(part));
		return rels
			? children(documentElement(rels), 'Relationship').map((rel) => ({
					id: rel.attrs.Id,
					type: rel.attrs.Type ?? '',
					path: resolvePath(part, rel.attrs.Target ?? '')
				}))
			: [];
	};

	const rootRels = await readRels('');
	const workbookPath =
		rootRels.find((rel) => rel.type.endsWith('/officeDocument'))?.path ?? 'xl/workbook.xml';
	const workbookXml = await readXml(workbookPath);
	if (!workbookXml) throw new Error('Not an .xlsx file: workbook not found');
	const workbook = documentElement(workbookXml);

	const workbookPr = child(workbook, 'workbookPr');
	const date1904 = workbookPr?.attrs.date1904 === '1' || workbookPr?.attrs.date1904 === 'true';

	// <sheet> elements are in tab order; r:id maps to the sheet's file through the workbook rels.
	const sheets = child(workbook, 'sheets');
	const firstSheet = sheets && child(sheets, 'sheet');
	if (!firstSheet) return undefined;
	const workbookRels = await readRels(workbookPath);
	const sheetPath = workbookRels.find((rel) => rel.id === firstSheet.attrs.id)?.path;
	const sheetXml = sheetPath && (await readXml(sheetPath));
	if (!sheetXml) return undefined;
	const sheet = documentElement(sheetXml);
	if (sheet.name !== 'worksheet') return undefined; // e.g. a chart sheet

	const sharedStringsPath = workbookRels.find((rel) => rel.type.endsWith('/sharedStrings'))?.path;
	const sharedStringsXml = sharedStringsPath && (await readXml(sharedStringsPath));
	const sharedStrings = sharedStringsXml
		? children(documentElement(sharedStringsXml), 'si').map(richText)
		: [];

	const rows = new Map<number, Map<number, CellValue>>();
	let rowNumber = 0;
	for (const row of children(child(sheet, 'sheetData') ?? sheet, 'row')) {
		// The r attribute is optional; without it, a row or cell directly follows the previous one.
		rowNumber = row.attrs.r ? Number(row.attrs.r) : rowNumber + 1;
		const cells = new Map<number, CellValue>();
		let column = 0;
		for (const cell of children(row, 'c')) {
			column = cell.attrs.r ? columnNumber(cell.attrs.r) : column + 1;
			const value = cellValue(cell, sharedStrings);
			if (value !== null) cells.set(column, value);
		}
		rows.set(rowNumber, cells);
	}

	return {
		rowCount: Math.max(0, ...rows.keys()),
		getCell: (row, column) => rows.get(row)?.get(columnNumber(column)) ?? null,
		getRowValues: (row) =>
			[...(rows.get(row) ?? new Map<number, CellValue>())]
				.sort(([a], [b]) => a - b)
				.map(([, value]) => value),
		// Serial 25569 is 1970-01-01; the 1904 date system is offset by 1462 days.
		toDate: (serial) => new Date(Math.round((serial - 25569 + (date1904 ? 1462 : 0)) * 86_400_000))
	};
}

function cellValue(cell: XmlElement, sharedStrings: string[]): CellValue {
	const type = cell.attrs.t ?? 'n';
	if (type === 'inlineStr') {
		const inline = child(cell, 'is');
		return inline ? richText(inline) : null;
	}
	const v = child(cell, 'v');
	if (!v) return null;
	const raw = textContent(v);
	switch (type) {
		case 's': {
			const text = sharedStrings[Number(raw)];
			if (text === undefined) throw new Error(`Cell ${cell.attrs.r} refers to a missing string`);
			return text;
		}
		case 'n':
			return Number(raw);
		case 'b':
			return raw === '1';
		default:
			return raw; // 'str' (formula result), 'e' (error code), 'd' (ISO 8601 date)
	}
}

/** Joins the <t> runs of an <si> or <is>, skipping phonetic hints (<rPh>). */
function richText(item: XmlElement): string {
	let text = '';
	for (const node of item.children) {
		if (typeof node === 'string' || node.name === 'rPh') continue;
		text += node.name === 't' ? textContent(node) : richText(node);
	}
	// Excel writes some characters as _xHHHH_, e.g. _x000D_ for \r.
	return text.replace(/_x([0-9A-Fa-f]{4})_/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
}

/** 'K' or 'K5' -> 11. */
function columnNumber(ref: string): number {
	const letters = /^[A-Za-z]+/.exec(ref)?.[0];
	if (!letters) throw new Error(`Invalid cell reference "${ref}"`);
	let number = 0;
	for (const letter of letters.toUpperCase()) number = number * 26 + letter.charCodeAt(0) - 64;
	return number;
}

interface Relationship {
	id: string;
	type: string;
	path: string;
}

/** 'xl/workbook.xml' -> 'xl/_rels/workbook.xml.rels'; '' (package root) -> '_rels/.rels'. */
function relsPathFor(part: string): string {
	const slash = part.lastIndexOf('/');
	return `${part.slice(0, slash + 1)}_rels/${part.slice(slash + 1)}.rels`;
}

function resolvePath(part: string, target: string): string {
	const segments = target.startsWith('/') ? [] : part.split('/').slice(0, -1);
	for (const segment of target.split('/')) {
		if (segment === '..') segments.pop();
		else if (segment && segment !== '.') segments.push(segment);
	}
	return segments.join('/');
}

/** Maps each file name in the archive to a function that extracts it. */
function readZip(data: ArrayBuffer): Map<string, () => Promise<Uint8Array>> {
	const view = new DataView(data);
	const bytes = new Uint8Array(data);

	// The end-of-central-directory record is 22 bytes, followed by a comment of up to 64 KiB.
	let end = -1;
	for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 0xffff); i--) {
		if (view.getUint32(i, true) === 0x06054b50) {
			end = i;
			break;
		}
	}
	if (end < 0) throw new Error('Not an .xlsx file: not a zip archive');
	const count = view.getUint16(end + 10, true);
	let offset = view.getUint32(end + 16, true);
	if (count === 0xffff || offset === 0xffffffff)
		throw new Error('ZIP64 archives are not supported');

	const entries = new Map<string, () => Promise<Uint8Array>>();
	const decoder = new TextDecoder();
	for (let i = 0; i < count; i++) {
		if (view.getUint32(offset, true) !== 0x02014b50) throw new Error('Corrupt zip archive');
		const flags = view.getUint16(offset + 8, true);
		const method = view.getUint16(offset + 10, true);
		const compressedSize = view.getUint32(offset + 20, true);
		const nameLength = view.getUint16(offset + 28, true);
		const extraLength = view.getUint16(offset + 30, true);
		const commentLength = view.getUint16(offset + 32, true);
		const localHeader = view.getUint32(offset + 42, true);
		const name = decoder.decode(bytes.subarray(offset + 46, offset + 46 + nameLength));

		entries.set(name, async () => {
			if (flags & 1) throw new Error(`${name} is encrypted`);
			if (view.getUint32(localHeader, true) !== 0x04034b50) throw new Error('Corrupt zip archive');
			const start =
				localHeader +
				30 +
				view.getUint16(localHeader + 26, true) +
				view.getUint16(localHeader + 28, true);
			const content = bytes.subarray(start, start + compressedSize);
			if (method === 0) return content;
			if (method === 8) return inflateRaw(content);
			throw new Error(`${name} uses unsupported compression method ${method}`);
		});
		offset += 46 + nameLength + extraLength + commentLength;
	}
	return entries;
}

async function inflateRaw(data: Uint8Array<ArrayBuffer>): Promise<Uint8Array> {
	const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
	return new Uint8Array(await new Response(stream).arrayBuffer());
}

// A strict parser for the plain XML in .xlsx files, so the same code runs in Node for testing.
// Namespace prefixes are dropped. DOCTYPEs are rejected, so custom entities are never expanded.

interface XmlElement {
	name: string;
	attrs: Record<string, string>;
	children: Array<XmlElement | string>;
}

const XML_TOKEN =
	/<\?[\s\S]*?\?>|<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<(\/?)([^\s/>]+)((?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/y;
const XML_ATTRIBUTE = /([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
const XML_ENTITIES: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };

function parseXml(xml: string): XmlElement {
	const root: XmlElement = { name: '', attrs: {}, children: [] };
	const stack = [root];
	XML_TOKEN.lastIndex = 0;
	while (XML_TOKEN.lastIndex < xml.length) {
		const at = XML_TOKEN.lastIndex;
		const match = XML_TOKEN.exec(xml);
		if (!match) throw new Error(`Malformed XML at offset ${at}`);
		const [, cdata, closing, tag, attrs, selfClosing, text] = match;
		const parent = stack[stack.length - 1];
		if (text !== undefined) {
			parent.children.push(decodeXmlText(text.replace(/\r\n?/g, '\n')));
		} else if (cdata !== undefined) {
			parent.children.push(cdata);
		} else if (tag !== undefined) {
			const name = localName(tag);
			if (closing) {
				if (stack.length === 1 || parent.name !== name) {
					throw new Error(`Malformed XML: unexpected </${tag}> at offset ${at}`);
				}
				stack.pop();
			} else {
				const element: XmlElement = { name, attrs: {}, children: [] };
				for (const [, attr, double, single] of attrs.matchAll(XML_ATTRIBUTE)) {
					element.attrs[localName(attr)] = decodeXmlText(double ?? single);
				}
				parent.children.push(element);
				if (!selfClosing) stack.push(element);
			}
		} // else: declaration, processing instruction or comment
	}
	if (stack.length !== 1) throw new Error('Malformed XML: unclosed elements');
	return root;
}

function decodeXmlText(text: string): string {
	if (!text.includes('&')) return text;
	return text.replace(/&(#[xX][0-9a-fA-F]+|#[0-9]+|[A-Za-z]+);/g, (whole, entity: string) => {
		if (entity[0] !== '#') return XML_ENTITIES[entity] ?? whole;
		const hex = entity[1] === 'x' || entity[1] === 'X';
		return String.fromCodePoint(parseInt(entity.slice(hex ? 2 : 1), hex ? 16 : 10));
	});
}

const localName = (name: string): string => name.slice(name.indexOf(':') + 1);

function children(element: XmlElement, name: string): XmlElement[] {
	return element.children.filter(
		(node): node is XmlElement => typeof node !== 'string' && node.name === name
	);
}

const child = (element: XmlElement, name: string): XmlElement | undefined =>
	children(element, name)[0];

function documentElement(root: XmlElement): XmlElement {
	const element = root.children.find((node): node is XmlElement => typeof node !== 'string');
	if (!element) throw new Error('Malformed XML: no root element');
	return element;
}

const textContent = (element: XmlElement): string =>
	element.children.map((node) => (typeof node === 'string' ? node : textContent(node))).join('');
