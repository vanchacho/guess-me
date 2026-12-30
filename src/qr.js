import qrcode from 'qrcode-generator';

/** The payment link as a QR code, in SVG. */
export function qrSvg(text) {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  return qr.createSvgTag({ cellSize: 8, margin: 32, scalable: true });
}
