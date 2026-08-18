/** Simulated document rendering integration (PDF / Excel / PowerPoint). */

export class RenderError extends Error {
  readonly status = 502;
}

export interface RenderedDocument {
  format: 'pdf' | 'xlsx' | 'pptx';
  bytes: number;
  header: string;
}

function render(format: RenderedDocument['format'], title: string, body: string): RenderedDocument {
  if (!body.trim()) {
    // A truncated or empty render must surface as an explicit failure, never as a
    // successful empty download (M3-07, M6-04).
    throw new RenderError(`Refusing to render empty content for '${title}'`);
  }
  return { format, bytes: Buffer.byteLength(body, 'utf8'), header: title };
}

export function renderPdf(title: string, body: string): RenderedDocument {
  return render('pdf', title, body);
}

export function renderExcel(title: string, body: string): RenderedDocument {
  return render('xlsx', title, body);
}

export function renderPowerpoint(title: string, body: string): RenderedDocument {
  return render('pptx', title, body);
}
