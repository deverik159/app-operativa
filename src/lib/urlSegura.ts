// ============================================================
// src/lib/urlSegura.ts
// ¿Se puede pintar esta URL como enlace o imagen? (3-dic-2026)
//
// Varias columnas con URL de fotos las escribe el cliente
// (`reasignaciones.evidencia`, `chat_adjuntos.url`, `evidencias.url`…). Si
// alguien guarda a mano un `javascript:…`, al pintarlo en un <a href> se
// vuelve un enlace que ejecuta código al tocar la foto. Por eso solo se
// pintan las http(s); las previsualizaciones locales (blob: y data:image)
// solo donde se usan.
// ============================================================

function protocolo(u: string): string | null {
  try {
    return new URL(u).protocol;
  } catch {
    return null;
  }
}

/** Solo URL http(s) absolutas: lo que viene de la base. */
export function urlSegura(u: string | null | undefined): u is string {
  if (!u) return false;
  const p = protocolo(u);
  return p === 'https:' || p === 'http:';
}

/**
 * Además de http(s), una previsualización local: `blob:` (objectURL de un
 * archivo elegido) o `data:image/…` de mapa de bits. SVG no: puede llevar
 * código si se abre como documento.
 */
export function urlSeguraOLocal(u: string | null | undefined): u is string {
  if (!u) return false;
  if (urlSegura(u)) return true;
  const p = protocolo(u);
  if (p === 'blob:') return true;
  return p === 'data:' && /^data:image\/(png|jpe?g|gif|webp|avif|bmp|heic|heif)[;,]/i.test(u);
}
