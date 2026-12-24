import { PDFDocument, StandardFonts, rgb, type PDFFont } from "pdf-lib";
import type { GenerateDocumentRequest } from "@alexa-control/shared";

const width = 612;
const height = 792;
const margin = 54;
const ink = rgb(0.08, 0.14, 0.22);
const accent = rgb(0.07, 0.34, 0.45);

function wrap(text: string, font: PDFFont, size: number, maxWidth: number) {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/)) {
    const next = line ? `${line} ${word}` : word;
    if (font.widthOfTextAtSize(next, size) <= maxWidth) {
      line = next;
      continue;
    }
    if (line) lines.push(line);
    line = "";
    for (const character of word) {
      if (font.widthOfTextAtSize(line + character, size) > maxWidth) {
        lines.push(line);
        line = "";
      }
      line += character;
    }
  }
  if (line) lines.push(line);
  return lines;
}

export async function renderGeneratedPdf({ title, body }: GenerateDocumentRequest) {
  const pdf = await PDFDocument.create();
  pdf.setTitle(title);
  pdf.setCreator("Athena");
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const characters = new Set(regular.getCharacterSet());
  for (const character of `${title}${body}`) {
    if (!/\s/u.test(character) && !characters.has(character.codePointAt(0)!)) {
      throw Object.assign(Error("The PDF contains unsupported characters."), {
        code: "DOCUMENT_UNSUPPORTED_CHARACTERS",
        statusCode: 422,
      });
    }
  }

  let page = pdf.addPage([width, height]);
  let y = height - margin;
  page.drawRectangle({ x: margin, y, width: 32, height: 4, color: accent });
  y -= 36;
  function write(text: string, font: PDFFont, size: number, indent = 0) {
    for (const line of wrap(text, font, size, width - 2 * margin - indent)) {
      if (y < margin) {
        if (pdf.getPageCount() === 12)
          throw Object.assign(Error("The PDF exceeds the page limit."), {
            code: "DOCUMENT_PAGE_LIMIT",
            statusCode: 422,
          });
        page = pdf.addPage([width, height]);
        y = height - margin;
      }
      page.drawText(line, { x: margin + indent, y, size, font, color: ink });
      y -= size * 1.4;
    }
  }

  write(title, bold, 30);
  y -= 16;
  for (const line of body.split(/\r\n|\r|\n/).map((line) => line.trim())) {
    if (line.startsWith("# ")) {
      y -= 12;
      write(line.slice(2), bold, 16);
    } else if (line.startsWith("- ")) {
      write(`• ${line.slice(2)}`, regular, 12, 14);
    } else {
      write(line, regular, 12);
    }
    y -= 8;
  }
  const pages = pdf.getPages();
  pages.forEach((item, i) => {
    item.drawText(`${i + 1} / ${pages.length}`, {
      x: width - margin - 34,
      y: 30,
      size: 9,
      font: regular,
      color: accent,
    });
  });
  const bytes = Buffer.from(await pdf.save());
  if ((await PDFDocument.load(bytes)).getPageCount() !== pages.length)
    throw Error("DOCUMENT_PDF_VERIFICATION_FAILED");
  return bytes;
}
