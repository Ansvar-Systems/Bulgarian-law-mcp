/**
 * Unit + end-to-end tests for the parliament.bg act segmenter.
 *
 * Regression target: the chapter/section heading-bleed defect. JavaScript `\b`
 * is ASCII-only even under the `/u` flag, so `/Раздел\b/u.test('Раздел І')` is
 * false — meaning real Bulgarian heading lines (`Раздел І`, `Глава четвърта`,
 * bare `Раздел`, …) were never recognised as chapter metadata and instead bled
 * into the previous article's body. The fix swaps the ASCII `\b` for the
 * Unicode-correct right boundary `(?![\p{L}\p{N}])`.
 *
 * Sample sequence is the live deployed corpus's act-10005, чл. 65 → чл. 66
 * transition (the documented bleed).
 */

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect } from 'vitest';
import {
  isLikelyChapterHeading,
  isLikelyChapterSubtitle,
  extractProvisions,
  parseActToDocument,
} from './parser.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

describe('isLikelyChapterHeading — Unicode boundary', () => {
  // Real Bulgarian heading forms that MUST be recognised. Under the old
  // ASCII-`\b` regex every one of these returned false (the bug).
  it.each([
    'Раздел І', // U+0406 Cyrillic numeral
    'Раздел ІІ',
    'Глава четвърта',
    'Отдел II', // Latin numeral
    'РАЗДЕЛ ІІ',
    'Раздел', // bare keyword, end-of-string boundary
    'ГЛАВА ПЪРВА',
    'ДОПЪЛНИТЕЛНИ РАЗПОРЕДБИ',
    'ПРЕХОДНИ И ЗАКЛЮЧИТЕЛНИ РАЗПОРЕДБИ',
  ])('recognises heading: %s', (line) => {
    expect(isLikelyChapterHeading(line)).toBe(true);
  });

  // Over-deletion guard: inflected body words that merely START with the stem
  // are followed by another Cyrillic letter, so the boundary does NOT fire and
  // the line is correctly left as body text.
  it.each([
    'Разделът на имуществото се извършва по реда на този закон.',
    'Разделение на властите е основен принцип.',
    'Главата урежда отношенията между страните.',
    'Раздели се на две части.',
  ])('does NOT treat inflected body word as a heading: %s', (line) => {
    expect(isLikelyChapterHeading(line)).toBe(false);
  });

  // Real amendment-style body lines (the practical risk surface) are NOT eaten:
  // they start with `В глава` / `Досегашният` / lowercase keywords, none of
  // which are `^`-anchored to a bare capitalized keyword.
  it.each([
    'В глава трета се създава нов чл. 5а.',
    'Досегашният раздел II става раздел III.',
    'се отменя глава четвърта',
    'в раздел първи се правят следните изменения',
  ])('does NOT eat real amendment body line: %s', (line) => {
    expect(isLikelyChapterHeading(line)).toBe(false);
  });
});

describe('isLikelyChapterSubtitle (unchanged — ALL-CAPS only)', () => {
  it('matches an all-caps subtitle', () => {
    expect(isLikelyChapterSubtitle('ИЗБОРНИ РАЙОНИ')).toBe(true);
  });
  // Documented SECONDARY residue (separate follow-up): mixed-case section
  // titles are NOT absorbed, so they still bleed after the primary fix.
  it('does not match a mixed-case section title (known residue)', () => {
    expect(isLikelyChapterSubtitle('Общи положения')).toBe(false);
  });
});

describe('extractProvisions — heading no longer bleeds into the prior body', () => {
  // Exact line sequence from the deployed act-10005, чл. 65 → чл. 66.
  const lines = [
    'Чл. 65. Право да избират имат гражданите, които до изборния ден включително, в периода между двата тура са придобили избирателно право.',
    'Глава четвърта',
    'ИЗБОРНИ РАЙОНИ',
    'Раздел І',
    'Общи положения',
    'Видове изборни райони',
    'Чл. 66. Изборните райони се определят съгласно закона.',
  ];

  const provisions = extractProvisions(lines);
  const art65 = provisions.find((p) => p.provision_ref === '65');
  const art66 = provisions.find((p) => p.provision_ref === '66');

  it('parses both articles', () => {
    expect(art65).toBeDefined();
    expect(art66).toBeDefined();
  });

  it('чл. 65 body does NOT contain the bled heading literals', () => {
    expect(art65!.content).not.toContain('Глава четвърта');
    expect(art65!.content).not.toContain('ИЗБОРНИ РАЙОНИ');
    expect(art65!.content).not.toContain('Раздел І');
  });

  it('чл. 65 body keeps its own statutory text', () => {
    expect(art65!.content).toContain('избирателно право.');
  });

  it('the heading is attached as чл. 66 chapter metadata (last-wins → "Раздел І")', () => {
    // `chapter = line` overwrites on each heading match, so the section heading
    // (Раздел І) wins over the chapter heading (Глава четвърта — …).
    expect(art66!.chapter).toBe('Раздел І');
  });

  it('mixed-case section titles remain (documented secondary residue)', () => {
    // NOT fixed by the primary boundary change; tracked as a separate follow-up.
    expect(art65!.content).toContain('Общи положения');
    expect(art65!.content).toContain('Видове изборни райони');
  });
});

describe('parseActToDocument — real recorded source fixture (act 15565)', () => {
  // data/source/15565.json is a committed raw parliament.bg act payload
  // ("Закон за електронната идентификация"). Under the old ASCII-`\b` regex its
  // чл. 5 body ended with the bled "Глава втора\nСУБЕКТИ НА ЕЛЕКТРОННА
  // ИДЕНТИЧНОСТ" chapter heading that belongs to чл. 6 (one of 1 781 such bleeds
  // across the recorded seeds). End-to-end through the full HTML pipeline.
  const act = JSON.parse(
    readFileSync(join(__dirname, '../../data/source/15565.json'), 'utf8'),
  );
  const doc = parseActToDocument(act, {
    actId: act.L_Act_id,
    title: act.L_ActL_final ?? '',
    sourceUrl: `https://www.parliament.bg/bg/laws/ID/${act.L_Act_id}`,
  });

  const art5 = doc.provisions.find((p) => p.provision_ref === '5');
  const art6 = doc.provisions.find((p) => p.provision_ref === '6');

  it('parses the expected articles from the real fixture', () => {
    expect(art5).toBeDefined();
    expect(art6).toBeDefined();
  });

  it('чл. 5 body no longer carries the next chapter heading', () => {
    expect(art5!.content).not.toContain('Глава втора');
    expect(art5!.content).not.toContain('СУБЕКТИ НА ЕЛЕКТРОННА ИДЕНТИЧНОСТ');
  });

  it('чл. 5 keeps its own statutory text intact (no body loss)', () => {
    expect(art5!.content).toContain('приет от Министерския съвет.');
  });

  it('the chapter heading is correctly attached as чл. 6 metadata', () => {
    expect(art6!.chapter).toBe('Глава втора — СУБЕКТИ НА ЕЛЕКТРОННА ИДЕНТИЧНОСТ');
  });
});
