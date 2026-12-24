/**
 * Score pages to a PDF file or the print dialog, in the browser and without a server.
 *
 * shortcut: each PDF page is a 300 dpi lossless picture, because the browser shapes Thai marks correctly and a
 * hand-written PDF cannot. Text is not selectable; embed shaped fonts if users ask to search or copy it.
 */
export type PdfPage = { data: Uint8Array; width: number; height: number };

const PX = { width: 2480, height: 3508 }; // A4 at 300 dpi
const PT = '595.28 841.89';

/** A PDF of full-page A4 pictures; `data` is zlib-compressed RGB. */
export function buildPdf(pages: PdfPage[], title: string): Uint8Array<ArrayBuffer> {
  const encoder = new TextEncoder();
  const parts: Uint8Array[] = [];
  const offsets: number[] = [];
  let size = 0;
  const add = (part: string | Uint8Array) => {
    const bytes = typeof part === 'string' ? encoder.encode(part) : part;
    parts.push(bytes);
    size += bytes.length;
  };
  const object = (body: string, stream?: Uint8Array) => {
    offsets.push(size);
    add(`${offsets.length} 0 obj\n`);
    if (stream) {
      add(`<<${body}/Length ${stream.length}>>\nstream\n`);
      add(stream);
      add('\nendstream');
    } else add(`<<${body}>>`);
    add('\nendobj\n');
  };
  const utf16 = Array.from({ length: title.length }, (_, i) => title.charCodeAt(i).toString(16).padStart(4, '0')).join('');

  add('%PDF-1.4\n');
  add(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a])); // marks the file as binary
  object('/Type/Catalog/Pages 2 0 R/ViewerPreferences<</DisplayDocTitle true>>');
  object(`/Type/Pages/Count ${pages.length}/Kids[${pages.map((_, i) => `${4 + i * 3} 0 R`).join(' ')}]`);
  object(`/Title<feff${utf16}>/Creator(Melodify)`);
  pages.forEach((page, i) => {
    const id = 4 + i * 3;
    object(`/Type/Page/Parent 2 0 R/MediaBox[0 0 ${PT}]/Resources<</XObject<</P ${id + 2} 0 R>>>>/Contents ${id + 1} 0 R`);
    object('', encoder.encode(`${PT.replace(' ', ' 0 0 ')} 0 0 cm /P Do`));
    object(`/Type/XObject/Subtype/Image/Width ${page.width}/Height ${page.height}/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/FlateDecode`, page.data);
  });
  const xref = size;
  add(`xref\n0 ${offsets.length + 1}\n0000000000 65535 f \n${offsets.map((at) => `${String(at).padStart(10, '0')} 00000 n \n`).join('')}`);
  add(`trailer\n<</Size ${offsets.length + 1}/Root 1 0 R/Info 3 0 R>>\nstartxref\n${xref}\n%%EOF\n`);

  const file = new Uint8Array(size);
  let at = 0;
  for (const part of parts) {
    file.set(part, at);
    at += part.length;
  }
  return file;
}

/** The app's Thai fonts as inline @font-face rules: a picture or a frame of its own cannot reach the page's fonts. */
async function inlineFonts(): Promise<string> {
  const style = document.getElementById('expo-generated-fonts');
  if (!(style instanceof HTMLStyleElement)) return '';
  const rules = Array.from(style.sheet?.cssRules ?? [], (rule) => rule.cssText).filter((rule) => /IBMPlexSansThai_(400|700)/.test(rule));
  const inlined = await Promise.all(rules.map(async (rule) => {
    const url = /url\("?([^")]+)"?\)/.exec(rule)?.[1];
    if (!url) return rule;
    const blob = await (await fetch(url)).blob();
    const data = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error ?? new Error('font'));
      reader.readAsDataURL(blob);
    });
    return rule.replace(url, data);
  }));
  return inlined.join('\n');
}

async function rasterize(svg: string, canvas: HTMLCanvasElement): Promise<PdfPage> {
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  try {
    const image = new Image(PX.width, PX.height);
    image.src = url;
    await image.decode();
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('canvas');
    const draw = () => {
      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, PX.width, PX.height);
      context.drawImage(image, 0, 0, PX.width, PX.height);
    };
    draw();
    // Safari decodes an SVG's own fonts only after its first drawing, so draw again once they are in.
    await new Promise((resolve) => setTimeout(resolve, 60));
    draw();
    const { data: rgba } = context.getImageData(0, 0, PX.width, PX.height);
    const rgb = new Uint8Array(PX.width * PX.height * 3);
    for (let from = 0, to = 0; from < rgba.length; from += 4) {
      rgb[to++] = rgba[from];
      rgb[to++] = rgba[from + 1];
      rgb[to++] = rgba[from + 2];
    }
    const zlib = new Blob([rgb]).stream().pipeThrough(new CompressionStream('deflate'));
    return { data: new Uint8Array(await new Response(zlib).arrayBuffer()), ...PX };
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function scorePagesToPdf(pages: string[], title: string): Promise<Uint8Array<ArrayBuffer>> {
  const fonts = `<style>${await inlineFonts()}</style>`;
  const canvas = Object.assign(document.createElement('canvas'), PX);
  const done: PdfPage[] = [];
  for (const page of pages) done.push(await rasterize(page.replace('>', `>${fonts}`), canvas));
  canvas.width = 0; // frees the bitmap now; Safari keeps it otherwise
  return buildPdf(done, title);
}

/** Open the browser's print dialog for a document of its own, without leaving the page. */
export async function printHtml(html: string): Promise<void> {
  const id = 'melodify-print';
  document.getElementById(id)?.remove();
  const frame = document.createElement('iframe');
  frame.id = id;
  frame.setAttribute('aria-hidden', 'true');
  frame.tabIndex = -1;
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
  frame.srcdoc = html.replace('</head>', `<style>${await inlineFonts()}</style></head>`);
  const loaded = new Promise((resolve) => { frame.onload = resolve; });
  document.body.append(frame);
  await loaded;
  const view = frame.contentWindow;
  if (!view) throw new Error('print');
  await Promise.all(Array.from(view.document.fonts, (face) => face.load())).catch(() => undefined);
  view.onafterprint = () => setTimeout(() => frame.remove());
  view.focus();
  view.print();
}
