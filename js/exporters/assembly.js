// BOM, placement file, programming guide and fab notes (JLCPCB column names).
import { BOARD } from '../geometry.js';
import { estimateInductance, resonanceMHz, COIL } from '../rf-macro.js';
import { MASKS, METALS } from '../state.js';

const csv = (rows) => rows.map((r) => r.map((c) => (/[",\n]/.test(String(c)) ? `"${String(c).replace(/"/g, '""')}"` : c)).join(',')).join('\r\n') + '\r\n';

export function bomCsv(board) {
  return csv([['Comment', 'Designator', 'Footprint', 'LCSC Part #'],
    ...board.macro.parts.filter((p) => !p.dnp).map((p) => [p.value, p.ref, p.footprint, p.lcsc])]);
}

export function cplCsv(board) {
  return csv([['Designator', 'Comment', 'Footprint', 'LCSC Part #', 'Mid X', 'Mid Y', 'Layer', 'Rotation'],
    ...board.macro.parts.filter((p) => !p.dnp).map((p) =>
      [p.ref, p.value, p.footprint, p.lcsc, `${p.bx.toFixed(3)}mm`, `${(BOARD.h - p.by).toFixed(3)}mm`, 'Bottom', p.rot])]);
}

export function nfcPayload(state) {
  return state.nfcPayload.trim() || state.objects.find((o) => o.type === 'qr')?.payload || '';
}
export function ndefInfo(payload) {
  const bytes = (s) => new TextEncoder().encode(s).length;
  if (/^BEGIN:VCARD/i.test(payload)) return { record: 'Contact / vCard (text/vcard)', size: bytes(payload) + 16 };
  const scheme = payload.match(/^(https:\/\/www\.|http:\/\/www\.|https:\/\/|http:\/\/|mailto:|tel:)/i)?.[0] || '';
  if (scheme || /^[a-z][\w+.-]*:/i.test(payload)) return { record: 'URL / URI', size: bytes(payload.slice(scheme.length)) + 8 };
  return { record: 'Text', size: bytes(payload) + 10 };
}
export const NTAG213_BYTES = 144;

export function programmingGuide(state) {
  const payload = nfcPayload(state), info = ndefInfo(payload);
  return `CoilCard NFC programming guide
==============================
Chip: U1, NXP NTAG213F, ${NTAG213_BYTES} bytes of user memory.

Record type: ${info.record}
Estimated size: ${info.size} of ${NTAG213_BYTES} bytes${info.size > NTAG213_BYTES ? '  <-- TOO BIG. Shorten it (a short URL works best).' : ''}

Exact content to write (between the lines):
----------------------------------------
${payload || '(empty - set "NFC tag content" in the app)'}
----------------------------------------

Steps (NFC Tools app, Android or iOS):
 1. Write > Add a record > ${info.record}.
 2. Paste the content above.
 3. Tap Write, then hold the phone over the antenna (back of the card).
 4. Read it back before handing the card out.

Warnings:
 - Do NOT enable the chip's SLEEP mode. The FD pin is tied to GND, so sleep mode would hide the tag.
 - "Lock tag" is permanent. Test several cards before locking any.
`;
}

export function fabNotes(state, drc) {
  const L = estimateInductance();
  const issues = drc.filter((d) => d.level !== 'info').map((d) => ` - [${d.level}] ${d.id}: ${d.msg}`).join('\n') || ' - none';
  return `CoilCard fabrication notes
==========================
Size ${BOARD.w} x ${BOARD.h} mm, corner radius ${BOARD.r} mm, 2 layers, 1 oz copper
Thickness ${state.spec.thickness} mm | Mask ${MASKS[state.spec.mask].name} | Finish ${METALS[state.spec.finish].name}
Upload CoilCard-Gerbers.zip to the fab. BOM.csv and CPL.csv are for assembly (bottom side).

Antenna: ${COIL.turns}-turn hex, estimated ${(L * 1e6).toFixed(2)} uH, about ${resonanceMHz(L).toFixed(1)} MHz with the 50 pF chip alone.
Stray capacitance lowers this toward 13.56 MHz. This is calculated, not measured.

BEFORE ORDERING A BATCH
 1. Order 5 boards first. Test read range with and without LED1/D1 fitted: the LED draws
    power from the same field as the chip. Fit C1 (try 4.7 to 10 pF) if tuning is high.
 2. In the fab's placement preview, check position and rotation of U1, D1 and LED1.
 3. Check the U1 HXSON4 land pattern against NXP drawing SOT1312.
 4. LCSC stock and part class change. D1 (C47546) has been listed as an Extended part.
 5. LED1 faces away from the board, so the glow through a bare FR-4 window is faint.

Open design rule messages:
${issues}
`;
}
