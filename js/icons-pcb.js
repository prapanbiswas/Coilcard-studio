// Original line/fill art in a 24x24 viewBox. stroke > 0 means the path is stroked.
const ring = (cx, cy, r) => `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z`;
export const PCB_ICONS = {
  vianode: { name: 'Via node', parts: [
    { d: 'M12 12L12 2.4M12 12L20.3 7.2M12 12L20.3 16.8M12 12L12 21.6M12 12L3.7 16.8M12 12L3.7 7.2', stroke: 1.3 },
    { d: ring(12, 12, 3.2) }] },
  nfc: { name: 'NFC waves', parts: [
    { d: 'M7 9.5a4 4 0 0 1 0 5M10.5 6.8a9 9 0 0 1 0 10.4M14 4a14 14 0 0 1 0 16M17.5 1.8a18 18 0 0 1 0 20.4', stroke: 1.5 }] },
  chip: { name: 'IC package', parts: [
    { d: 'M6 6H18V18H6Z' + ring(8.5, 8.5, 1) },
    { d: 'M9 2V5M12 2V5M15 2V5M9 19V22M12 19V22M15 19V22M2 9H5M2 12H5M2 15H5M19 9H22M19 12H22M19 15H22', stroke: 1.3 }] },
  resistor: { name: 'Resistor', parts: [{ d: 'M1 12H5L6.5 7L9.5 17L12.5 7L15.5 17L17.5 12H23', stroke: 1.6 }] },
  bolt: { name: 'Bolt', parts: [{ d: 'M13 1L4 14H11L10 23L20 9H13Z' }] },
  mail: { name: 'Mail', parts: [{ d: 'M2 5H22V19H2ZM2 5L12 13L22 5', stroke: 1.5 }] },
  globe: { name: 'Globe', parts: [{ d: ring(12, 12, 10) + 'M2 12H22M12 2C6 8 6 16 12 22C18 16 18 8 12 2', stroke: 1.4 }] },
  terminal: { name: 'Terminal', parts: [{ d: 'M3 5L10 12L3 19M12 20H21', stroke: 2 }] },
  disc: { name: 'Disc', parts: [{ d: ring(12, 12, 12) }] },
  square: { name: 'Square', parts: [{ d: 'M0 0H24V24H0Z' }] },
};
