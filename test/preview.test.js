// Aperçu des fichiers Office et texte (web/js/preview/, affiché par web/js/ui/preview.js) : lecture
// des archives, du XML, des classeurs, documents, présentations, CSV et carnets Jupyter. Les
// fichiers sont fabriqués ici, en vrais ZIP, avec les pièges qu'un fichier reçu peut tendre
// (bombe de compression, fichier protégé, entités XML en cascade).
import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync, createInflateRaw } from 'node:zlib';
import { Duplex } from 'node:stream';
import { openZip, isZip, MAX_FILE } from '../web/js/preview/zip.js';
import { parseXml, textOf, find, resolve, relsOf, MAX_DEPTH } from '../web/js/preview/xml.js';
import { readXlsx, readCsv, readFormat, formatNumber, general, colName, colIndex, MAX_ROWS } from '../web/js/preview/sheet.js';
import { readDocx } from '../web/js/preview/docx.js';
import { readPptx, colorOf } from '../web/js/preview/pptx.js';
import { decodeText, looksText, readNotebook, mdLines } from '../web/js/preview/text.js';
import { previewKind, viewable, PREVIEW_EXT, extOf } from '../web/js/portals/files.js';

const enc = new TextEncoder();

// Node 20.11 n'a pas encore le format « deflate-raw » des navigateurs : même décompression, par zlib.
try {
  new DecompressionStream('deflate-raw');
} catch {
  const Native = globalThis.DecompressionStream;
  globalThis.DecompressionStream = class {
    constructor(format) {
      if (format !== 'deflate-raw') return new Native(format);
      return Duplex.toWeb(createInflateRaw());
    }
  };
}

/** Archive ZIP minimale : { nom: texte | octets } ; stored : noms rangés sans compression. */
function makeZip(files, { stored = [], encrypted = [], lie = {} } = {}) {
  const local = [];
  const central = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const data = typeof content === 'string' ? enc.encode(content) : content;
    const store = stored.includes(name);
    const comp = store ? data : new Uint8Array(deflateRawSync(data));
    const n = enc.encode(name);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0);
    head.writeUInt16LE(encrypted.includes(name) ? 1 : 0, 6);
    head.writeUInt16LE(store ? 0 : 8, 8);
    head.writeUInt32LE(comp.length, 18);
    head.writeUInt32LE(lie[name] ?? data.length, 22);
    head.writeUInt16LE(n.length, 26);
    local.push(head, n, comp);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(encrypted.includes(name) ? 1 : 0, 8);
    c.writeUInt16LE(store ? 0 : 8, 10);
    c.writeUInt32LE(comp.length, 20);
    c.writeUInt32LE(lie[name] ?? data.length, 24);
    c.writeUInt16LE(n.length, 28);
    c.writeUInt32LE(offset, 42);
    central.push(c, n);
    offset += 30 + n.length + comp.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...local, cd, end]));
}

const rels = (list) => `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.map(([id, type, target]) => `<Relationship Id="${id}" Type="http://x/${type}" Target="${target}"/>`).join('')}</Relationships>`;
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

// ------------------------------------------------------------------ archive et XML

test('ZIP : fichiers compressés ou non, et ce qui est refusé', async () => {
  const zip = openZip(makeZip({ 'a.txt': 'bonjour', 'b.xml': '<x>é</x>' }, { stored: ['a.txt'] }));
  assert.deepEqual(zip.names, ['a.txt', 'b.xml']);
  assert.equal(await zip.text('a.txt'), 'bonjour');
  assert.equal(await zip.text('b.xml'), '<x>é</x>');
  await assert.rejects(zip.text('absent.xml'), /absent/);
  await assert.rejects(openZip(makeZip({ 'p.xml': 'secret' }, { encrypted: ['p.xml'] })).text('p.xml'), /mot de passe/);
  assert.throws(() => openZip(enc.encode('pas une archive du tout')), /illisible/);
  assert.ok(isZip(makeZip({ x: 'y' })));
  assert.ok(!isZip(enc.encode('%PDF-1.7')));
});

test('ZIP : une bombe de compression est arrêtée, même si elle ment sur sa taille', async () => {
  const zeros = new Uint8Array(MAX_FILE + 1024 * 1024); // 49 Mo de zéros : ~50 Ko compressés
  const zip = openZip(makeZip({ 'bombe.xml': zeros }, { lie: { 'bombe.xml': 10 } }));
  await assert.rejects(zip.bytes('bombe.xml'), /trop gros/);
  const head = await zip.head('bombe.xml', 1000); // une feuille géante : seulement son début
  assert.equal(head.text.length, 1000);
  assert.equal(head.truncated, true);
});

test('XML : entités, CDATA, préfixes ; une DTD n’est jamais développée', () => {
  const doc = parseXml('<?xml version="1.0"?><w:doc a="1 &amp; 2"><w:t>L&apos;été &#233;&#x2713; <![CDATA[<b>brut</b>]]></w:t><w:br/></w:doc>');
  const d = find(doc, 'doc');
  assert.equal(d.attrs.a, '1 & 2');
  assert.equal(textOf(find(d, 't')), 'L\'été é✓ <b>brut</b>');
  assert.ok(find(d, 'br'));
  const bomb = parseXml('<!DOCTYPE x [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;&a;&a;">]><x>&b;&b;</x>');
  assert.equal(textOf(find(bomb, 'x')), '&b;&b;', 'entités déclarées laissées telles quelles');
  assert.equal(resolve('ppt/slides', '../media/image1.png'), 'ppt/media/image1.png');
  assert.equal(resolve('xl', '/xl/worksheets/sheet1.xml'), 'xl/worksheets/sheet1.xml');
  assert.equal(relsOf('ppt/slides/slide3.xml'), 'ppt/slides/_rels/slide3.xml.rels');
});

test('Fichier piégé : lu en un instant, jamais de page bloquée', () => {
  // Chacun bloquait l'ancienne lecture (par expressions régulières) de quelques secondes à plusieurs minutes.
  const N = 2_000_000;
  const traps = {
    '« < » répétés': '<'.repeat(N),
    'balise jamais fermée': `<a${' b="c"'.repeat(N / 6)}`,
    'guillemet jamais fermé': `<a b="${'x'.repeat(N)}`,
    'attributs sans valeur': `<a ${'b= '.repeat(N / 3)}>`,
    'fermetures orphelines': '<a>'.repeat(1000) + '</zz>'.repeat(N / 5),
    'DOCTYPE jamais fermé': `<!DOCTYPE x [${'<!ENTITY a "b">'.repeat(N / 16)}`,
    'imbrication sans fond': '<a>'.repeat(N / 3),
  };
  for (const [name, xml] of Object.entries(traps)) {
    const t = performance.now();
    const doc = parseXml(xml);
    textOf(doc); // le parcours des aperçus est récursif : la profondeur est bornée
    assert.ok(performance.now() - t < 1500, `${name} : ${Math.round(performance.now() - t)} ms`);
  }
  let depth = 0;
  for (let n = parseXml('<a>'.repeat(5000)); n.kids.length; n = n.kids[0]) depth++;
  assert.ok(depth <= MAX_DEPTH, 'profondeur bornée');
  assert.equal(parseXml('<b/>'.repeat(600_000)).truncated, true, 'nombre d’éléments borné');
  const t = performance.now();
  mdLines('<a'.repeat(200_000));
  assert.ok(performance.now() - t < 500, 'Markdown piégé');
  assert.deepEqual(mdLines("#### <font color='blue'>Consigne</font>\nTexte <b>gras</b>\n#sans-espace"), [
    { level: 3, text: 'Consigne' },
    { level: 0, text: 'Texte gras' },
    { level: 0, text: '#sans-espace' },
  ]);
});

// ------------------------------------------------------------------ tableurs

test('Excel : formats de nombre comme dans Excel', () => {
  assert.equal(general(0.1 + 0.2), '0,3');
  assert.equal(general(12), '12');
  assert.equal(formatNumber(45291, readFormat('dd/mm/yyyy')), '31/12/2023');
  assert.equal(formatNumber(45291.75, readFormat('dd/mm/yyyy hh:mm')), '31/12/2023 18:00');
  assert.equal(formatNumber(0.5, readFormat('h:mm')), '12:00');
  assert.equal(formatNumber(0.1234, readFormat('0.0%')), '12,3 %');
  assert.equal(formatNumber(1234.5, readFormat('#,##0.00 "€"')).replace(/\s/g, ' '), '1 234,50 €');
  assert.equal(formatNumber(1234.5, readFormat('[$€-40C] #,##0.00')).replace(/\s/g, ' '), '1 234,50 €');
  assert.equal(formatNumber(3.14159, readFormat('General')), '3,14159');
  assert.equal(readFormat('"jours" 0').kind, 'number', 'texte entre guillemets ignoré');
  assert.equal(readFormat('[Red]0.00').decimals, 2);
  assert.equal(formatNumber(0, readFormat('dd/mm/yyyy'), true), '01/01/1904');
  assert.equal(colName(0), 'A');
  assert.equal(colName(27), 'AB');
  assert.equal(colIndex('AB'), 27);
});

test('Excel : feuilles, textes partagés, styles, fusions et largeurs', async () => {
  const xlsx = makeZip({
    'xl/workbook.xml': '<workbook><workbookPr/><sheets><sheet name="Notes" sheetId="1" r:id="rId1"/><sheet name="Cachée" sheetId="2" state="hidden" r:id="rId2"/><sheet name="Bilan" sheetId="3" r:id="rId3"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': rels([['rId1', 'worksheet', 'worksheets/sheet1.xml'], ['rId2', 'worksheet', 'worksheets/sheet2.xml'], ['rId3', 'worksheet', '/xl/worksheets/sheet3.xml']]),
    'xl/sharedStrings.xml': '<sst><si><t>Nom</t></si><si><r><t>Moy</t></r><r><rPr><b/></rPr><t>enne</t></r><rPh><t>ignoré</t></rPh></si><si><t xml:space="preserve">Léa </t></si></sst>',
    'xl/styles.xml': '<styleSheet><numFmts><numFmt numFmtId="164" formatCode="0.0%"/></numFmts><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="164"/></cellXfs></styleSheet>',
    'xl/worksheets/sheet1.xml':
      '<worksheet><cols><col min="1" max="1" width="20"/></cols><sheetData>' +
      '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row>' +
      '<row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2"><f>AVERAGE(C2:D2)</f><v>14.5</v></c><c r="C2" s="1"><v>45291</v></c><c r="D2" s="2"><v>0.875</v></c></row>' +
      '<row r="4"><c r="A4" t="inlineStr"><is><t>Fin</t></is></c><c r="B4" t="b"><v>1</v></c><c r="C4" t="e"><v>#DIV/0!</v></c></row>' +
      '</sheetData><mergeCells><mergeCell ref="A4:A5"/></mergeCells></worksheet>',
    'xl/worksheets/sheet2.xml': '<worksheet><sheetData><row r="1"><c r="A1"><v>1</v></c></row></sheetData></worksheet>',
    'xl/worksheets/sheet3.xml': '<worksheet><sheetData/></worksheet>',
  });
  const { sheets } = await readXlsx(openZip(xlsx));
  assert.deepEqual(sheets.map((s) => s.name), ['Notes', 'Bilan'], 'feuille masquée absente');
  const [s] = sheets;
  const text = (r, c) => s.rows[r]?.[c]?.t;
  assert.equal(text(0, 1), 'Moyenne', 'texte riche, sans la phonétique');
  assert.equal(text(1, 0), 'Léa ');
  assert.equal(text(1, 1), '14,5', 'résultat de la formule');
  assert.equal(s.rows[1][1].n, true);
  assert.equal(text(1, 2), '31/12/2023');
  assert.equal(text(1, 3), '87,5 %');
  assert.equal(text(3, 0), 'Fin');
  assert.equal(text(3, 1), 'VRAI');
  assert.equal(text(3, 2), '#DIV/0!');
  assert.deepEqual(s.rows[2], [], 'ligne absente : vide');
  assert.equal(s.width, 4);
  assert.deepEqual(s.merges, [{ r: 3, c: 0, rs: 2, cs: 1 }]);
  assert.equal(s.widths[0], 145);
  assert.equal(sheets[1].width, 0);
});

test('Excel : une feuille géante ne montre que ses premières lignes', async () => {
  const rows = Array.from({ length: MAX_ROWS + 50 }, (_, i) => `<row r="${i + 1}"><c r="A${i + 1}"><v>${i}</v></c></row>`).join('');
  const xlsx = makeZip({
    'xl/workbook.xml': '<workbook><sheets><sheet name="Grande" r:id="rId1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': rels([['rId1', 'worksheet', 'worksheets/sheet1.xml']]),
    'xl/worksheets/sheet1.xml': `<worksheet><sheetData>${rows}</sheetData></worksheet>`,
  });
  const [s] = (await readXlsx(openZip(xlsx))).sheets;
  assert.equal(s.rows.length, MAX_ROWS);
  assert.equal(s.more, true);
});

test('CSV : séparateur trouvé, guillemets, accents de Windows', () => {
  const { sheets } = readCsv('Nom;Note;Commentaire\r\nLéa;14,5;"Très bien; ""top"""\r\nTom;9;"sur\ndeux lignes"\r\n');
  const [s] = sheets;
  assert.equal(s.width, 3);
  assert.deepEqual(s.rows.map((r) => r.map((c) => c?.t)), [['Nom', 'Note', 'Commentaire'], ['Léa', '14,5', 'Très bien; "top"'], ['Tom', '9', 'sur\ndeux lignes']]);
  assert.equal(s.rows[1][1].n, true);
  assert.equal(readCsv('a\tb\n1\t2').sheets[0].width, 2, 'tabulations');
  assert.equal(decodeText(new Uint8Array([0x63, 0x61, 0x66, 0xe9])), 'café', 'Windows-1252 quand ce n’est pas de l’UTF-8');
  assert.equal(decodeText(enc.encode('café')), 'café');
  assert.equal(decodeText(new Uint8Array([0xff, 0xfe, 0x61, 0, 0xe9, 0])), 'aé', 'UTF-16');
});

// ------------------------------------------------------------------ Word

test('Word : titres, listes, tableau fusionné, image et zone de texte', async () => {
  const W = (body) => `<w:document><w:body>${body}<w:sectPr/></w:body></w:document>`;
  const p = (inner, pPr = '') => `<w:p>${pPr ? `<w:pPr>${pPr}</w:pPr>` : ''}${inner}</w:p>`;
  const r = (t, rPr = '') => `<w:r>${rPr ? `<w:rPr>${rPr}</w:rPr>` : ''}<w:t xml:space="preserve">${t}</w:t></w:r>`;
  const docx = makeZip({
    'word/document.xml': W(
      p(r('Rapport'), '<w:pStyle w:val="Titre"/>') +
        p(r('Introduction'), '<w:pStyle w:val="Titre1"/>') +
        p(r('Texte ') + r('gras', '<w:b/>') + r(' non gras', '<w:b w:val="0"/>') + '<w:del><w:r><w:delText>effacé</w:delText></w:r></w:del>' + '<w:hyperlink r:id="rId9">' + r('lien') + '</w:hyperlink>', '<w:jc w:val="center"/>') +
        p(r('Un'), '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>') +
        p(r('Sous-point'), '<w:numPr><w:ilvl w:val="1"/><w:numId w:val="1"/></w:numPr>') +
        p(r('Deux'), '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>') +
        p(r('Puce'), '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="2"/></w:numPr>') +
        '<w:tbl><w:tblGrid><w:gridCol/><w:gridCol/></w:tblGrid>' +
        `<w:tr><w:tc><w:tcPr><w:gridSpan w:val="2"/></w:tcPr>${p(r('En-tête'))}</w:tc></w:tr>` +
        `<w:tr><w:tc><w:tcPr><w:vMerge w:val="restart"/></w:tcPr>${p(r('Haut'))}</w:tc><w:tc>${p(r('A'))}</w:tc></w:tr>` +
        `<w:tr><w:tc><w:tcPr><w:vMerge/></w:tcPr>${p('')}</w:tc><w:tc>${p(r('B'))}</w:tc></w:tr></w:tbl>` +
        p('<w:r><w:drawing><wp:inline><wp:extent cx="1905000" cy="952500"/><a:graphic><a:graphicData><pic:pic><pic:blipFill><a:blip r:embed="rId5"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>') +
        p('<w:r><mc:AlternateContent><mc:Choice Requires="wps"><w:drawing><wps:txbx><w:txbxContent>' + p(r('Dans la zone')) + '</w:txbxContent></wps:txbx></w:drawing></mc:Choice><mc:Fallback><w:pict><v:textbox><w:txbxContent>' + p(r('Dans la zone')) + '</w:txbxContent></v:textbox></w:pict></mc:Fallback></mc:AlternateContent></w:r>') +
        p('<w:r><w:br w:type="page"/></w:r>') +
        p(r('Suite')),
    ),
    'word/_rels/document.xml.rels': rels([['rId5', 'image', 'media/image1.png'], ['rId9', 'hyperlink', 'https://exemple.fr']]),
    'word/styles.xml': '<w:styles><w:style w:type="paragraph" w:styleId="Titre"><w:name w:val="Title"/></w:style><w:style w:type="paragraph" w:styleId="Titre1"><w:name w:val="heading 1"/><w:pPr><w:outlineLvl w:val="0"/></w:pPr></w:style></w:styles>',
    'word/numbering.xml':
      '<w:numbering><w:abstractNum w:abstractNumId="7"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/></w:lvl><w:lvl w:ilvl="1"><w:start w:val="1"/><w:numFmt w:val="lowerLetter"/><w:lvlText w:val="%1.%2)"/></w:lvl></w:abstractNum>' +
      '<w:abstractNum w:abstractNumId="8"><w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/><w:lvlText w:val=""/></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="7"/></w:num><w:num w:numId="2"><w:abstractNumId w:val="8"/></w:num></w:numbering>',
    'word/media/image1.png': PNG,
  });
  const { blocks } = await readDocx(openZip(docx));
  const texts = (b) => b.runs?.map((x) => x.text ?? '').join('');
  assert.equal(blocks[0].level, 'title');
  assert.equal(blocks[1].level, 1);
  assert.equal(texts(blocks[2]), 'Texte gras non graslien', 'texte effacé absent, lien en texte');
  assert.equal(blocks[2].align, 'center');
  assert.deepEqual(blocks[2].runs.map((x) => !!x.b), [false, true, false, false]);
  assert.deepEqual([3, 4, 5, 6].map((i) => blocks[i].list), [{ depth: 0, label: '1.' }, { depth: 1, label: '1.a)' }, { depth: 0, label: '2.' }, { depth: 0, label: '•' }]);
  const table = blocks[7];
  assert.equal(table.t, 'table');
  assert.equal(table.rows[0][0].cs, 2);
  assert.equal(table.rows[1][0].rs, 2, 'fusion verticale');
  assert.equal(table.rows[2].length, 1, 'cellule fusionnée non répétée');
  assert.deepEqual(blocks[8].runs, [{ img: 'word/media/image1.png', w: 200, h: 100 }]);
  const boxes = blocks.filter((b) => texts(b) === 'Dans la zone');
  assert.equal(boxes.length, 1, 'zone de texte une seule fois (pas sa copie de secours)');
  assert.ok(blocks.some((b) => b.t === 'break'), 'saut de page');
  assert.equal(texts(blocks.at(-1)), 'Suite');
});

// ------------------------------------------------------------------ PowerPoint

test('PowerPoint : couleurs du thème et retouches', () => {
  const el = (xml) => find(parseXml(xml), 'srgbClr') ?? find(parseXml(xml), 'schemeClr');
  assert.equal(colorOf(el('<a:srgbClr val="FF0000"/>')), '#ff0000');
  assert.equal(colorOf(el('<a:schemeClr val="accent1"/>'), { accent1: '4472C4' }), '#4472c4');
  assert.equal(colorOf(el('<a:schemeClr val="accent1"><a:lumMod val="50000"/></a:schemeClr>'), { accent1: 'FFFFFF' }), '#808080');
  assert.equal(colorOf(el('<a:schemeClr val="inconnu"/>'), {}), null);
});

test('PowerPoint : positions héritées, puces du masque, image recadrée, groupe, tableau', async () => {
  const sp = (ph, xfrm, body) => `<p:sp><p:nvSpPr><p:cNvPr id="2" name="x"/><p:cNvSpPr/><p:nvPr>${ph}</p:nvPr></p:nvSpPr><p:spPr>${xfrm}</p:spPr>${body ? `<p:txBody><a:bodyPr/>${body}</p:txBody>` : ''}</p:sp>`;
  const xfrm = (x, y, w, h) => `<a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${w}" cy="${h}"/></a:xfrm>`;
  const para = (t, pPr = '', rPr = '<a:rPr lang="fr-FR"/>') => `<a:p>${pPr ? `<a:pPr ${pPr}/>` : ''}<a:r>${rPr}<a:t>${t}</a:t></a:r></a:p>`;
  const pptx = makeZip({
    'ppt/presentation.xml': '<p:presentation><p:sldIdLst><p:sldId id="256" r:id="rId2"/><p:sldId id="257" r:id="rId3"/></p:sldIdLst><p:sldSz cx="9144000" cy="5143500"/></p:presentation>',
    'ppt/_rels/presentation.xml.rels': rels([['rId2', 'slide', 'slides/slide1.xml'], ['rId3', 'slide', 'slides/slide2.xml']]),
    'ppt/slides/slide1.xml':
      '<p:sld><p:cSld><p:bg><p:bgPr><a:solidFill><a:schemeClr val="accent1"/></a:solidFill></p:bgPr></p:bg><p:spTree>' +
      sp('<p:ph type="title"/>', '', para('Mon titre')) +
      sp('<p:ph idx="1"/>', '', para('Premier point') + para('Détail', 'lvl="1"') + para('Sans puce', '', '<a:rPr sz="1200"/>').replace('<a:p>', '<a:p><a:pPr><a:buNone/></a:pPr>')) +
      '<p:sp><p:nvSpPr><p:cNvPr id="5" name="t"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr>' + xfrm(100, 200, 300, 400) + '</p:spPr><p:txBody><a:bodyPr anchor="ctr"/>' + para('Rouge', 'algn="ctr"', '<a:rPr sz="2400" b="1"><a:solidFill><a:srgbClr val="FF0000"/></a:solidFill></a:rPr>') + '</p:txBody></p:sp>' +
      '<p:pic><p:nvPicPr><p:cNvPr id="6" name="i"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="rId7"/><a:srcRect l="10000" r="10000"/></p:blipFill><p:spPr>' + xfrm(0, 0, 1000, 1000) + '</p:spPr></p:pic>' +
      '<p:grpSp><p:grpSpPr><a:xfrm><a:off x="1000" y="1000"/><a:ext cx="2000" cy="2000"/><a:chOff x="0" y="0"/><a:chExt cx="1000" cy="1000"/></a:xfrm></p:grpSpPr>' +
      '<p:sp><p:nvSpPr><p:cNvPr id="8" name="r"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr>' + xfrm(500, 0, 500, 500) + '<a:prstGeom prst="ellipse"/><a:solidFill><a:srgbClr val="00FF00"/></a:solidFill></p:spPr></p:sp></p:grpSp>' +
      '<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="9" name="g"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="0" y="0"/><a:ext cx="100" cy="100"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblGrid><a:gridCol w="50"/><a:gridCol w="50"/></a:tblGrid><a:tr h="50"><a:tc><a:txBody><a:bodyPr/>' + para('Case') + '</a:txBody></a:tc><a:tc hMerge="1"><a:txBody><a:bodyPr/><a:p/></a:txBody></a:tc></a:tr></a:tbl></a:graphicData></a:graphic></p:graphicFrame>' +
      '<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="10" name="c"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="0" y="0"/><a:ext cx="100" cy="100"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"/></a:graphic></p:graphicFrame>' +
      '</p:spTree></p:cSld></p:sld>',
    'ppt/slides/_rels/slide1.xml.rels': rels([['rId1', 'slideLayout', '../slideLayouts/slideLayout1.xml'], ['rId7', 'image', '../media/image1.png']]),
    'ppt/slides/slide2.xml': '<p:sld show="0"><p:cSld><p:spTree/></p:cSld></p:sld>',
    'ppt/slides/_rels/slide2.xml.rels': rels([['rId1', 'slideLayout', '../slideLayouts/slideLayout1.xml']]),
    'ppt/slideLayouts/slideLayout1.xml': '<p:sldLayout><p:cSld><p:spTree>' + sp('<p:ph type="title"/>', xfrm(10, 20, 30, 40)) + sp('<p:ph idx="1"/>', xfrm(50, 60, 70, 80)) + '</p:spTree></p:cSld></p:sldLayout>',
    'ppt/slideLayouts/_rels/slideLayout1.xml.rels': rels([['rId1', 'slideMaster', '../slideMasters/slideMaster1.xml']]),
    'ppt/slideMasters/slideMaster1.xml':
      '<p:sldMaster><p:cSld><p:spTree>' + sp('<p:ph type="title"/>', xfrm(1, 1, 1, 1)) + sp('<p:ph type="body" idx="1"/>', xfrm(2, 2, 2, 2)) +
      '</p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1"/><p:txStyles><p:titleStyle><a:lvl1pPr algn="ctr"><a:defRPr sz="4400"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill></a:defRPr></a:lvl1pPr></p:titleStyle>' +
      '<p:bodyStyle><a:lvl1pPr marL="228600"><a:buChar char="•"/><a:defRPr sz="2800"/></a:lvl1pPr><a:lvl2pPr marL="685800"><a:buChar char="–"/><a:defRPr sz="2400"/></a:lvl2pPr></p:bodyStyle><p:otherStyle/></p:txStyles></p:sldMaster>',
    'ppt/slideMasters/_rels/slideMaster1.xml.rels': rels([['rId1', 'theme', '../theme/theme1.xml']]),
    'ppt/theme/theme1.xml': '<a:theme><a:themeElements><a:fontScheme><a:majorFont><a:latin typeface="Space Grotesk"/></a:majorFont><a:minorFont><a:latin typeface="Inter"/></a:minorFont></a:fontScheme><a:clrScheme name="x"><a:dk1><a:sysClr val="windowText" lastClr="111111"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1><a:accent1><a:srgbClr val="4472C4"/></a:accent1></a:clrScheme></a:themeElements></a:theme>',
    'ppt/media/image1.png': PNG,
  });
  const { w, h, slides } = await readPptx(openZip(pptx));
  assert.equal(w, 9144000);
  assert.equal(h, 5143500);
  assert.equal(slides.length, 1, 'diapositive masquée absente');
  const [s] = slides;
  assert.deepEqual(s.bg, { color: '#4472c4', img: null });
  const [title, body, box, pic, circle, table, chart] = s.items;
  assert.deepEqual([title.x, title.y, title.w, title.h], [10, 20, 30, 40], 'position du titre prise dans la disposition');
  assert.equal(title.text.paras[0].align, 'center');
  assert.equal(title.text.paras[0].runs[0].size, 44);
  assert.equal(title.text.paras[0].runs[0].color, '#111111', 'couleur du texte : thème');
  assert.deepEqual([body.x, body.y], [50, 60]);
  assert.deepEqual(body.text.paras.map((p) => [p.bullet, p.runs[0].size]), [['•', 28], ['–', 24], [null, 12]]);
  assert.equal(box.text.anchor, 'ctr');
  assert.deepEqual(box.text.paras[0].runs[0], { text: 'Rouge', size: 24, font: 'Inter', b: true, i: undefined, u: undefined, color: '#ff0000' });
  assert.equal(title.text.paras[0].runs[0].font, 'Space Grotesk', 'titre : police « titres » du thème');
  assert.equal(pic.kind, 'img');
  assert.equal(pic.img, 'ppt/media/image1.png');
  assert.deepEqual(pic.crop, [0.1, 0, 0.1, 0]);
  assert.deepEqual([circle.geom, circle.fill, circle.x, circle.y, circle.w], ['ellipse', '#00ff00', 2000, 1000, 1000], 'forme d’un groupe, à l’échelle du groupe');
  assert.equal(table.kind, 'table');
  assert.equal(table.rows[0].cells[1].skip, true);
  assert.equal(table.rows[0].cells[0].text.paras[0].runs[0].text, 'Case');
  assert.deepEqual([chart.kind, chart.label], ['chart', 'Graphique']);
});

// ------------------------------------------------------------------ texte et reconnaissance

test('Carnet Jupyter : cellules, sorties, erreurs sans couleurs, images', () => {
  const nb = readNotebook(
    JSON.stringify({
      cells: [
        { cell_type: 'markdown', source: ['# Titre\n', 'Texte'] },
        { cell_type: 'code', execution_count: 3, source: 'print(1)', outputs: [{ output_type: 'stream', text: ['1\n'] }, { output_type: 'display_data', data: { 'image/png': 'iVBORw0KGgo=\n', 'text/plain': '<Figure>' } }] },
        { cell_type: 'code', execution_count: 4, source: '1/0', outputs: [{ output_type: 'error', ename: 'ZeroDivisionError', evalue: 'division by zero', traceback: ['\u001b[0;31mZeroDivisionError\u001b[0m'] }] },
      ],
    }),
  );
  assert.equal(nb.cells[0].source, '# Titre\nTexte');
  assert.equal(nb.cells[1].count, 3);
  assert.deepEqual(nb.cells[1].outputs, [{ text: '1\n' }, { img: 'png', data: 'iVBORw0KGgo=' }]);
  assert.equal(nb.cells[2].outputs[0].error, 'ZeroDivisionError: division by zero\nZeroDivisionError');
  assert.throws(() => readNotebook('{"pas": "un carnet"}'), /illisible/);
});

test('Reconnaissance : d’après le contenu, et seulement ce qui se montre sans risque', () => {
  const docx = makeZip({ 'word/document.xml': '<w:document/>' });
  assert.equal(previewKind('rapport.docx', docx), 'docx');
  assert.equal(previewKind('sans-extension', docx), 'docx', 'reconnu à son contenu');
  assert.equal(previewKind('x.zip', makeZip({ 'xl/workbook.xml': '<workbook/>' })), 'xlsx');
  assert.equal(previewKind('x.pptx', makeZip({ 'ppt/presentation.xml': '<p/>' })), 'pptx');
  assert.equal(previewKind('projet.zip', makeZip({ 'src/main.py': 'print(1)' })), null, 'une archive ordinaire se télécharge');
  assert.equal(previewKind('tp.py', enc.encode('print("é")')), 'text');
  assert.equal(previewKind('page.html', enc.encode('<script>alert(1)</script>')), 'text', 'HTML montré en code source');
  assert.equal(previewKind('data.csv', enc.encode('a;b')), 'csv');
  assert.equal(previewKind('tp.ipynb', enc.encode('{}')), 'ipynb');
  assert.equal(previewKind('binaire.py', new Uint8Array([0x70, 0, 0x71])), null, 'octet nul : pas du texte');
  assert.equal(previewKind('image.svg', enc.encode('<svg/>')), null, 'SVG jamais affiché');
  assert.equal(previewKind('vieux.doc', new Uint8Array([0xd0, 0xcf, 0x11, 0xe0])), null, 'ancien format Office : téléchargé');
  assert.equal(previewKind('x.pdf', enc.encode('%PDF-1.7')), 'application/pdf');
  assert.ok(looksText(enc.encode('abc')));
  assert.equal(extOf('Cours.PPTX'), 'pptx');
  assert.ok(PREVIEW_EXT.has('xlsx') && PREVIEW_EXT.has('py') && !PREVIEW_EXT.has('doc') && !PREVIEW_EXT.has('svg'));
  assert.ok(viewable({ name: 'TD.docx' }));
  assert.ok(viewable({ name: 'sans-nom', mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  assert.ok(!viewable({ name: 'vieux.xls', mime: 'application/vnd.ms-excel' }));
});
