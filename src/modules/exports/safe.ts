/**
 * Neutralización de inyección de fórmulas (CSV/Excel injection, OWASP).
 *
 * Una celda de TEXTO que empieza con = + - @, tabulación o retorno (también tras espacios, incluidos los
 * Unicode, y en sus variantes de ancho completo) puede ser interpretada como fórmula por Excel, LibreOffice
 * o Google Sheets. Se antepone un apóstrofo: la hoja la trata como texto.
 *
 * Los VALORES NUMÉRICOS legítimos no pasan por acá: se escriben como números (celda numérica en Excel,
 * campo sin comillas en CSV), así que un importe negativo (-1500,00) nunca se altera.
 * Los teléfonos con formato (+54 9 11 5555-1234) son datos, no fórmulas: se conservan tal cual.
 */
const SPACES = "\\u0000-\\u0020\\u007F-\\u009F\\s\\u00A0\\u1680\\u180E\\u2000-\\u200F\\u2028\\u2029\\u202F\\u205F\\u2060\\u3000\\uFEFF";
const TRIGGERS = "=+\\-@\\uFF1D\\uFF0B\\uFF0D\\uFF20\\u2212";
const FORMULA_RE = new RegExp(`^[${SPACES}]*[${TRIGGERS}]`);
const CONTROL_START_RE = /^[\t\r\n]/;
/** Teléfono: dígitos y separadores comunes, "+" solo al comienzo. Nunca contiene letras ni = @. */
const PHONE_RE = /^\+?\d[\d ().-]{3,28}$/;

export function neutralizeFormula(value: string, opts: { phone?: boolean } = {}): string {
  if (opts.phone && PHONE_RE.test(value)) return value;
  return CONTROL_START_RE.test(value) || FORMULA_RE.test(value) ? `'${value}` : value;
}

/** Caracteres inválidos en XML 1.0 (Excel no abre el archivo si quedan) y sustitutos sueltos. */
const XML_INVALID = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;
export function stripInvalidXml(s: string): string {
  return s.replace(XML_INVALID, "");
}

/** Límite de una celda de Excel. Si se supera, se corta y se avisa en la propia celda (nunca en silencio). */
export const EXCEL_CELL_MAX = 32_767;
export function clampCell(s: string): string {
  const mark = " […texto truncado]";
  return s.length > EXCEL_CELL_MAX ? s.slice(0, EXCEL_CELL_MAX - mark.length) + mark : s;
}
