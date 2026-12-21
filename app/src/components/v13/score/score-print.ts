import { scorePaperId } from './score-paper';

export async function printScorePaper(printWindow: Window): Promise<boolean> {
  const paper = document.getElementById(scorePaperId);
  if (!paper || printWindow.closed) return false;

  const target = printWindow.document;
  const base = target.createElement('base');
  base.href = document.baseURI;
  target.head.append(base);
  target.title = paper.querySelector('input')?.value || document.title;

  const sheet = target.createElement('style');
  const appStyles = Array.from(document.styleSheets, (style) => {
    try {
      return Array.from(style.cssRules, (rule) => rule.cssText).join('\n');
    } catch {
      return '';
    }
  });
  sheet.textContent = `${appStyles.join('\n')}
    @page { size: A4; margin: 12mm; }
    body { margin: 0; background: white; overflow: visible; }
    #${scorePaperId} { max-width: none; padding: 0; border: 0; background: white; overflow: visible; }
    [id^="score-section-"]:not(#score-section-engraving):not(#score-section-thai-table) { break-inside: avoid; }
    #score-section-staff svg, #score-section-engraving svg { width: 100%; height: auto; display: block; break-inside: avoid; }
    [id^="score-staff-row-"], [id^="score-tab-row-"] { width: 100% !important; height: auto !important; }
    #score-section-engraving div, #score-section-thai-table div { overflow: visible; }
    #score-thai-bars, #score-meta { flex-direction: row; }
    #score-thai-bars > div, #score-meta > div { flex: 1; }
    #score-meta > div:first-child { flex: 1.4; }
    .score-print-field { white-space: pre-wrap; overflow-wrap: anywhere; }
  `;
  target.head.append(sheet);

  const copy = target.importNode(paper, true);
  const fields = paper.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input, textarea');
  copy.querySelectorAll('input, textarea').forEach((field, index) => {
    const value = target.createElement('div');
    value.className = `${field.className} score-print-field`;
    value.setAttribute('style', field.getAttribute('style') ?? '');
    value.textContent = fields[index].value;
    field.replaceWith(value);
  });
  target.body.replaceChildren(copy);
  await Promise.race([target.fonts.ready, new Promise((resolve) => setTimeout(resolve, 2000))]);
  if (printWindow.closed) return false;
  printWindow.focus();
  printWindow.print();
  return true;
}
