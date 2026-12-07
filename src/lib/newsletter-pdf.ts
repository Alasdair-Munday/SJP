import { PDFDocument, PDFString, PDFName, PDFArray, PDFDict, rgb, pushGraphicsState, popGraphicsState, rectangle, clip, endPath, type PDFFont, type PDFPage, type PDFImage } from 'pdf-lib';
import QRCode from 'qrcode';
import fontkit from '@pdf-lib/fontkit';
import * as fonts from '../assets/pdf-fonts/fonts';
import * as brand from '../assets/pdf-fonts/brand';
import type { NewsletterData } from './newsletter';
import { compactSchedule } from './calendar/compact.mjs';
import { pdfTimetable, isMorningPrayer } from './calendar/pdf-timetable.mjs';
import { addDays, dateKey, timeLabel } from './calendar/dates.mjs';

export type NewsletterPdfEdition = 'print' | 'print-full-page' | 'print-booklet' | 'digital';
export const givingCopy = 'We have a vision to see Eden life spring up in our community through the love of Jesus.\n\nThis requires financial resources. Your regular gift will make a huge difference to us in seeing our kingdom dreams come to life. A regular gift through the Parish Giving Scheme is the best way to give.\n\nScan the QR code to sign up.';

export async function renderNewsletterPdf(newsletter: NewsletterData, edition: NewsletterPdfEdition = 'print'): Promise<Uint8Array> {
  const portrait = edition === 'print-full-page' || (edition === 'print' && newsletter.posts.length <= 8);
  return renderLayout(newsletter, edition, portrait);
}

async function renderLayout(newsletter: NewsletterData, edition: NewsletterPdfEdition, portrait: boolean): Promise<Uint8Array> {
  const digital = edition === 'digital';
  const pdf = await PDFDocument.create();
  pdf.setTitle(`${newsletter.shortTitle} - ${newsletter.formattedDate}`);
  pdf.setAuthor(newsletter.shortTitle);
  pdf.setSubject('Weekly news and Monday–Sunday timetable');
  pdf.registerFontkit(fontkit);
  const body = await pdf.embedFont(Buffer.from(fonts.body, 'base64'), { subset: true });
  const bold = await pdf.embedFont(Buffer.from(fonts.bold, 'base64'), { subset: true });
  const headline = await pdf.embedFont(Buffer.from(fonts.headline, 'base64'), { subset: true });
  const art = Object.fromEntries(await Promise.all(Object.entries(brand).map(async ([key, data]) => [key, await pdf.embedPng(Buffer.from(data, 'base64'))])));
  const hex = (value: string) => rgb(parseInt(value.slice(1, 3), 16) / 255, parseInt(value.slice(3, 5), 16) / 255, parseInt(value.slice(5, 7), 16) / 255);
  const green = hex('#1b8257'), ink = hex('#04321b'), muted = hex('#52665a');
  const paper = digital ? hex('#eae1cf') : rgb(1, 1, 1);
  const panelText = digital ? rgb(1, 1, 1) : ink;
  const panelHeading = digital ? rgb(1, 1, 1) : green;
  // The reading pages are A5. The print edition later places two of these pages
  // on each side of an A4 landscape sheet in booklet order.
  const width = portrait ? 595.28 : 420.94, height = portrait ? 841.89 : 595.28, margin = digital ? 22 : 16, gap = portrait ? 10 : 14, bottom = 38;
  const fullWidth = width - margin * 2, columnWidth = (fullWidth - gap) / 2;
  let page!: PDFPage, column = 0, y = 0, top = 0, activeCard = false, fullRowMode = false;
  const pageBottoms = new Map<PDFPage, number>();
  const px = () => fullRowMode ? margin : margin + column * (columnWidth + gap);
  const activeWidth = () => fullRowMode ? fullWidth : columnWidth;
  const sets = new Map([body, bold, headline].map((font) => [font, new Set(font.getCharacterSet())]));
  const clean = (value: string, font = body) => [...value.normalize('NFC')].map((char) => /\s/.test(char) ? ' ' : sets.get(font)!.has(char.codePointAt(0)!) ? char : '').join('');
  function lines(value: string, font = body, size = 10, available: number | ((row: number) => number) = columnWidth) {
    const words = clean(value, font).trim().split(/\s+/).filter(Boolean), result: string[] = [];
    const rowWidth = () => typeof available === 'number' ? available : available(result.length);
    let current = '';
    for (let word of words) {
      if (current && font.widthOfTextAtSize(`${current} ${word}`, size) > rowWidth()) { result.push(current); current = ''; }
      while (font.widthOfTextAtSize(word, size) > rowWidth()) {
        let cut = 1;
        while (cut < word.length && font.widthOfTextAtSize(word.slice(0, cut + 1), size) <= rowWidth()) cut++;
        result.push(word.slice(0, cut)); word = word.slice(cut);
      }
      current = current ? `${current} ${word}` : word;
    }
    if (current) result.push(current);
    return result;
  }
  type Row = { href?: string; value: string; font: PDFFont; size: number; leading: number; color: ReturnType<typeof rgb> };
  function rows(value: string, available: number | ((offset: number) => number), font = body, size = 10, leading = size * 1.35, color = ink): Row[] {
    const result: Row[] = [];
    let offset = 0;
    for (const [index, paragraph] of value.split(/\n\s*\n/).entries()) {
      if (index) { result.push({ value: '', font, size, leading: 6, color }); offset += 6; }
      const paragraphOffset = offset;
      const paragraphRows = lines(paragraph, font, size, typeof available === 'number' ? available : (row) => available(paragraphOffset + row * leading));
      result.push(...paragraphRows.map((value) => ({ value, font, size, leading, color })));
      offset += paragraphRows.length * leading;
    }
    return result;
  }
  function drawRows(items: Row[], x: number, from: number, floor: number) {
    let position = from, consumed = 0;
    for (const item of items) {
      if (position - item.leading < floor) break;
      if (item.value) page.drawText(item.value, { x, y: position - item.size, font: item.font, size: item.size, color: item.color });
      if (item.href && item.value) {
        const link = pdf.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [x, position - item.leading, x + item.font.widthOfTextAtSize(item.value, item.size), position], Border: [0, 0, 0], A: { Type: 'Action', S: 'URI', URI: PDFString.of(item.href) } });
        page.node.addAnnot(pdf.context.register(link));
      }
      position -= item.leading; consumed++;
    }
    return { position, remaining: items.slice(consumed) };
  }
  function picture(image: PDFImage, x: number, y: number, maxWidth: number, maxHeight: number) {
    page.drawImage(image, { x, y, ...image.scaleToFit(maxWidth, maxHeight) });
  }
  function cropped(image: PDFImage, x: number, y: number, w: number, h: number) {
    const scale = Math.max(w / image.width, h / image.height);
    page.pushOperators(pushGraphicsState(), rectangle(x, y, w, h), clip(), endPath());
    page.drawImage(image, { x: x + (w - image.width * scale) / 2, y: y + (h - image.height * scale) / 2, width: image.width * scale, height: image.height * scale });
    page.pushOperators(popGraphicsState());
  }
  // Only request the site's own image URLs; cap reads and timeouts. Missing photos are optional.
  async function photo(source?: string, cover = false) {
    if (!source) return undefined;
    try {
      const url = new URL(source, newsletter.onlineUrl);
      if (url.origin !== new URL(newsletter.onlineUrl).origin) return undefined;
      if (url.pathname === '/.netlify/images') {
        url.searchParams.set('w', '720');
        if (cover) { url.searchParams.delete('h'); url.searchParams.delete('fit'); }
        else url.searchParams.set('h', '720');
      }
      const response = await fetch(url, { signal: AbortSignal.timeout(10000), redirect: 'error' });
      if (!response.ok || !response.body) return undefined;
      const reader = response.body.getReader(), chunks: Uint8Array[] = [];
      let length = 0;
      try {
        while (true) {
          const { done, value } = await reader.read(); if (done) break;
          length += value.length;
          if (length > 3_000_000) { await reader.cancel(); return undefined; }
          chunks.push(value);
        }
      } finally { reader.releaseLock(); }
      const bytes = Buffer.concat(chunks);
      return bytes[0] === 0x89 ? await pdf.embedPng(bytes) : await pdf.embedJpg(bytes);
    } catch { return undefined; }
  }
  const photos = await Promise.all([photo(newsletter.coverImageSrc, true), ...newsletter.posts.map((post) => photo(post.imageSrc))]);
  function newPage() {
    page = pdf.addPage([width, height]); column = 0;
    page.drawRectangle({ x: 0, y: 0, width, height, color: paper });
    const first = pdf.getPageCount() === 1;
    page.drawLine({ start: { x: margin, y: height - 8 }, end: { x: width - margin, y: height - 8 }, thickness: digital ? 7 : 1.5, color: green });
    picture(art.logo, margin, height - 46, 92, 28);
    const title = 'Weekly News', titleSize = 17;
    const titleX = (width - headline.widthOfTextAtSize(title, titleSize)) / 2 + 5;
    page.drawText(title, { x: titleX, y: height - 32, font: headline, size: titleSize, color: green });
    const date = clean(newsletter.formattedDate);
    page.drawText(date, { x: (width - body.widthOfTextAtSize(date, 9)) / 2 + 5, y: height - 47, font: body, size: 9, color: ink });
    picture(art.eden, width - margin - 42, height - 55, 42, 41);
    top = height - (first ? 72 : 70); y = top;
  }
  function blankPage() {
    page = pdf.addPage([width, height]); column = 0; top = height - 70; y = top;
    page.drawRectangle({ x: 0, y: 0, width, height, color: paper });
  }
  function cardPanel(cardHeight: number) {
    if (digital) page.drawRectangle({ x: px(), y: Math.max(bottom, y - cardHeight), width: activeWidth(), height: Math.min(cardHeight, y - bottom), color: green });
  }
  function ensure(space: number) {
    const required = Math.min(space, height - 96 - bottom);
    while (y - required < bottom) {
      pageBottoms.set(page, Math.min(pageBottoms.get(page) ?? height, y));
      if (fullRowMode) newPage();
      else if (column === 0) { column = 1; y = top; }
      else newPage();
      if (activeCard) cardPanel(y - bottom);
    }
  }
  function text(value: string, font = body, size = 10, color = ink, leading = size * 1.35) {
    for (const item of rows(value, activeWidth() - 16, font, size, leading, color)) {
      ensure(item.leading);
      if (item.value) page.drawText(item.value, { x: px() + 8, y: y - size, font, size, color });
      y -= item.leading;
    }
  }
  newPage();
  const frontTop = y;
  const sunday: Row[] = [], week: Row[] = [];
  let current = sunday;
  const timetable = pdfTimetable(newsletter.schedule);
  const monthDay = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short' });
  const asDate = (key: string) => new Date(`${key}T12:00:00Z`);
  const start = dateKey(newsletter.schedule.start);
  const lastWeekday = addDays(dateKey(newsletter.schedule.end), -2);
  const sundayTitle = timetable.sunday?.label ?? 'Sunday';
  const weekTitle = monthDay.formatRange(asDate(start), asDate(lastWeekday)).replace(/\s*–\s*/g, '–');
  const section = (title: string) => current.push(...rows(title, columnWidth - 24, bold, 11, 15, panelHeading));
  const timetableHeading = (continued: boolean) => rows(continued ? 'Coming up (continued)' : 'Coming up', fullWidth - 20, headline, 13, 20, panelHeading);
  const rowHeight = (items: Row[]) => items.reduce((sum, row) => sum + row.leading, 0);
  const small = (value: string, strong = false) => current.push(...rows(value, columnWidth - 24, strong ? bold : body, 9, 12, panelText));
  section(sundayTitle);
  if (newsletter.schedule.message) small(newsletter.schedule.message);
  if (newsletter.schedule.status !== 'unavailable') {
    const sundayEvents = timetable.sunday?.events.filter((event) => !isMorningPrayer(event)) ?? [];
    if (sundayEvents.length) {
      for (const event of sundayEvents) { small(timeLabel(event), true); small(event.title.replace(/^10:45 Service · /, '')); }
    } else small('No Sunday events listed.');
    current = week;
    section(weekTitle);
    if (timetable.prayers.length) {
      small('Morning prayer', true);
      for (const entry of compactSchedule(timetable.prayers)) small(`${entry.dayLabel} · ${entry.timeLabel}`);
      small('online.stjohnspark.org');
      week[week.length - 1].href = 'https://online.stjohnspark.org';
    }
    for (const day of timetable.days) {
      week.push({ value: '', font: body, size: 9, leading: 6, color: ink });
      small(day.label, true);
      for (const event of day.events) small(`${timeLabel(event)} · ${event.title}`);
    }
    if (!timetable.prayers.length && !timetable.days.length) small('No weekday events listed.');
  } else {
    current = week;
    section(weekTitle);
  }

  const scheduleHeight = rowHeight(timetableHeading(false)) + Math.max(rowHeight(sunday), rowHeight(week)) + 20;
  const leadTitle = newsletter.thought?.title ?? (newsletter.introduction ? 'Life at St John’s Park' : '');
  const leadText = newsletter.thought?.body ?? newsletter.introduction ?? '';
  const image = photos[0];
  const imageSize = image?.scaleToFit(130, 130);
  const imageHeight = imageSize?.height ?? 0;
  if (image && imageSize) page.drawImage(image, { x: width - margin - imageSize.width, y: frontTop - imageSize.height, ...imageSize });
  const available = (offset: number) => offset < imageHeight + 6 ? fullWidth - (imageSize?.width ?? 0) - (image ? 12 : 0) : fullWidth;
  const leadItems = rows(leadTitle.toUpperCase(), available, headline, 13, 18, green);
  let leadOffset = leadItems.reduce((sum, row) => sum + row.leading, 0);
  if (leadTitle && leadText) { leadItems.push({ value: '', font: body, size: 10, leading: 6, color: ink }); leadOffset += 6; }
  const bodyRows = rows(leadText, (offset) => available(leadOffset + offset), body, 10, 13.5);
  leadItems.push(...bodyRows);
  leadOffset += bodyRows.reduce((sum, row) => sum + row.leading, 0);
  if (newsletter.thought?.author) leadItems.push(...rows(`— ${newsletter.thought.author}`, (offset) => available(leadOffset + offset), bold, 9, 13));
  const leadHeight = leadItems.reduce((sum, row) => sum + row.leading, 0);
  const fitsTogether = frontTop - Math.max(leadHeight, imageHeight) - 18 - scheduleHeight >= bottom + 8;
  // A rule introduces the thought without boxing in its wrapped photograph.
  if (leadItems.length || image) page.drawLine({ start: { x: margin, y: frontTop + 5 }, end: { x: width - margin, y: frontTop + 5 }, thickness: 1.2, color: green });
  const leadResult = drawRows(leadItems, margin, frontTop, bottom + 8);
  const scheduleTop = Math.min(leadResult.position, frontTop - imageHeight) - 18;
  pageBottoms.set(page, leadResult.position);

  if (leadResult.remaining.length) {
    newPage();
    fullRowMode = true;
    text(`${leadTitle} (continued)`, headline, 12, green, 18);
    let pending = leadResult.remaining;
    while (pending.length) {
      const result = drawRows(pending, margin + 8, y, bottom + 8);
      y = result.position;
      pending = result.remaining;
      if (pending.length) newPage();
    }
  }

  // Move both columns as one unit if they cannot fit below the entire thought.
  // Only a timetable taller than a fresh page may continue onto another page.
  if (!fitsTogether) newPage();
  let timetableTop = fitsTogether ? scheduleTop : y;
  let sundayPending = sunday, weekPending = week;
  let continued = false;
  do {
    const continuationLabel = (title: string): Row[] => rows(title, columnWidth - 24, bold, 11, 15, panelHeading);
    const sundayRows = continued && sundayPending.length ? [...continuationLabel(sundayTitle), ...sundayPending] : sundayPending;
    const weekRows = continued && weekPending.length ? [...continuationLabel(weekTitle), ...weekPending] : weekPending;
    const heading = timetableHeading(continued);
    const panelHeight = Math.min(timetableTop - bottom, rowHeight(heading) + Math.max(rowHeight(sundayRows), rowHeight(weekRows)) + 20);
    if (digital) page.drawRectangle({ x: margin, y: timetableTop - panelHeight, width: fullWidth, height: panelHeight, color: green });
    const columnsTop = drawRows(heading, margin + 10, timetableTop - 10, bottom + 8).position;
    const sundayResult = drawRows(sundayRows, margin + 10, columnsTop, bottom + 8);
    const weekResult = drawRows(weekRows, margin + columnWidth + gap + 10, columnsTop, bottom + 8);
    sundayPending = sundayResult.remaining;
    weekPending = weekResult.remaining;
    const panelBottom = Math.max(bottom, Math.min(sundayResult.position, weekResult.position) - 8);
    const ruleColor = digital ? rgb(1, 1, 1) : green;
    page.drawRectangle({ x: margin, y: panelBottom, width: fullWidth, height: timetableTop - panelBottom, borderColor: ruleColor, borderWidth: 0.8 });
    page.drawLine({ start: { x: margin + columnWidth + gap / 2, y: columnsTop }, end: { x: margin + columnWidth + gap / 2, y: panelBottom }, thickness: 0.6, color: ruleColor });
    pageBottoms.set(page, panelBottom);
    if (sundayPending.length || weekPending.length) { newPage(); timetableTop = y; continued = true; }
  } while (sundayPending.length || weekPending.length);
  // Articles use a single full-width column. Each post is one horizontal row,
  // stacked from the top in reading order in both digital and booklet editions.
  fullRowMode = true;
  const standardCardHeight = (height - 70 - bottom) / 3;
  let cardHeight = standardCardHeight;
  async function drawPost(index: number, cardX = margin, cardWidth = fullWidth) {
    const post = newsletter.posts[index];
    const expanded = !portrait && !digital && cardHeight > standardCardHeight + 1;
    const scale = expanded ? Math.min(1.3, Math.sqrt(cardHeight / standardCardHeight)) : 1;
    const cardTop = y, photoSize = photos[index + 1] ? (portrait ? 65 : expanded ? Math.min(190, Math.floor(cardHeight * .54)) : 100) : 0, photoGap = portrait ? 8 : 12;
    const qrSize = digital ? 64 : (portrait ? 44 : expanded ? 64 : 52), labelGap = 4;
    const captionRows = rows(digital ? 'Tap or scan for the full story' : 'Scan for the full story', qrSize, body, 8, 10, digital ? panelText : muted);
    const captionHeight = captionRows.reduce((sum, row) => sum + row.leading, 0);
    const qrHeight = qrSize + labelGap + captionHeight;
    const cardFloor = cardTop - cardHeight;
    const contentTop = cardTop - 7, contentFloor = cardFloor + 7;
    const qrX = cardX + cardWidth - 6 - qrSize, qrY = contentFloor + captionHeight + labelGap;
    if (digital) page.drawRectangle({ x: cardX, y: cardFloor, width: cardWidth, height: cardHeight, color: green });
    page.drawLine({ start: { x: cardX, y: cardTop }, end: { x: cardX + cardWidth, y: cardTop }, thickness: 1.5, color: green });
    if (photoSize) cropped(photos[index + 1]!, cardX + 6, contentTop - photoSize, photoSize, photoSize);
    let cursor = contentTop;
    const inset = () => photoSize && cursor > contentTop - photoSize - 6 ? photoSize + photoGap : 0;
    // Wrap each line around both the photo and QR code. Stop at the card edge;
    // the QR gives readers access to the complete story.
    const drawWrapped = (value: string, font: PDFFont, size: number, leading: number, color: ReturnType<typeof rgb>) => {
      const words = clean(value, font).trim().split(/\s+/).filter(Boolean);
      while (words.length && cursor - leading >= contentFloor) {
        const x = cardX + 6 + inset();
        const right = cursor - leading < contentFloor + qrHeight ? qrX - 10 : cardX + cardWidth - 6;
        const available = right - x;
        let line = '';
        while (words.length) {
          const candidate = line ? `${line} ${words[0]}` : words[0];
          if (font.widthOfTextAtSize(candidate, size) > available) {
            if (line) break;
            let cut = 1;
            while (cut < words[0].length && font.widthOfTextAtSize(words[0].slice(0, cut + 1), size) <= available) cut++;
            line = words[0].slice(0, cut); words[0] = words[0].slice(cut);
            if (!words[0]) words.shift();
            break;
          }
          line = candidate; words.shift();
        }
        if (line) page.drawText(line, { x, y: cursor - size, font, size, color });
        cursor -= leading;
      }
    };
    drawWrapped(post.title.toUpperCase(), headline, 12 * scale, 16 * scale, panelHeading);
    cursor -= 3;
    if (post.eventDetails) { drawWrapped(post.eventDetails, bold, 9 * scale, 12 * scale, panelText); cursor -= 3; }
    drawWrapped(post.summary, body, 10 * scale, 13.5 * scale, panelText);
    const qr = await pdf.embedPng(await QRCode.toDataURL(post.url, { errorCorrectionLevel: 'M', margin: 4, width: 384, color: { dark: digital ? '#1b8257' : '#000000', light: '#ffffff' } }));
    page.drawImage(qr, { x: qrX, y: qrY, width: qrSize, height: qrSize });
    let captionY = contentFloor + captionHeight;
    for (const item of captionRows) {
      page.drawText(item.value, { x: qrX + (qrSize - body.widthOfTextAtSize(item.value, item.size)) / 2, y: captionY - item.size, font: body, size: item.size, color: item.color });
      captionY -= item.leading;
    }
    const link = pdf.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [qrX, contentFloor, qrX + qrSize, contentFloor + qrHeight], Border: [0, 0, 0], A: { Type: 'Action', S: 'URI', URI: PDFString.of(post.url) } });
    page.node.addAnnot(pdf.context.register(link));
    y = cardFloor;
  }

  let index = 0;
  if (portrait) {
    // Fill the space below the timetable first, without splitting it. Keep a
    // useful minimum height for every article and give the remaining rows the
    // available space on the reverse, above the giving invitation.
    const cardWidth = (fullWidth - gap) / 2;
    const frontBottom = pageBottoms.get(page) ?? bottom;
    const frontTop = frontBottom - 10;
    const availableFront = frontTop - bottom;
    const frontRows = pdf.getPageCount() === 1
      ? Math.min(2, Math.floor(availableFront / 160), Math.ceil(newsletter.posts.length / 2)) : 0;
    async function drawPortraitRows(limit: number) {
      while (index < limit) {
        const rowTop = y;
        await drawPost(index++, margin, cardWidth);
        if (index < limit) {
          y = rowTop;
          await drawPost(index++, margin + cardWidth + gap, cardWidth);
        }
      }
    }
    if (frontRows) {
      y = frontTop;
      cardHeight = Math.min(220, availableFront / frontRows);
      await drawPortraitRows(Math.min(newsletter.posts.length, frontRows * 2));
    }
    newPage();
    let remainingRows = Math.ceil((newsletter.posts.length - index) / 2);
    while (remainingRows > 4) {
      cardHeight = (height - 70 - bottom) / 5;
      await drawPortraitRows(index + 10);
      newPage();
      remainingRows = Math.ceil((newsletter.posts.length - index) / 2);
    }
    if (remainingRows) {
      cardHeight = Math.min(220, (height - 70 - bottom - 160) / remainingRows);
      await drawPortraitRows(newsletter.posts.length);
    }
  } else if (!digital) {
    // Round the compact layout up to a whole number of folded sheets, then
    // distribute stories over those pages rather than padding with empty leaves.
    const count = newsletter.posts.length;
    const compactInterior = Math.max(0, Math.ceil((count - 2) / 3));
    const compactPages = pdf.getPageCount() + compactInterior + 1;
    const totalPages = Math.ceil(compactPages / 4) * 4;
    const interiorPages = totalPages - pdf.getPageCount() - 1;
    const occupied = Math.min(interiorPages, count);
    // Keep the back cover exclusively for giving until every interior page
    // needs all three standard-size story rows.
    const backCount = Math.max(0, count - 3 * interiorPages);
    const interiorCount = count - backCount;
    for (let p = 0; p < occupied; p++) {
      const onPage = Math.ceil((interiorCount - index) / (occupied - p));
      newPage();
      cardHeight = (y - bottom) / onPage;
      for (let i = 0; i < onPage; i++) await drawPost(index++);
    }
    // Only a deliberately sparse booklet (fewer stories than interior pages)
    // needs unavoidable blank leaves; never duplicate or invent content.
    for (let p = occupied; p < interiorPages; p++) blankPage();
    newPage();
    if (backCount) {
      const givingHeight = 43 + Math.max(68, rows(givingCopy, fullWidth - 84, body, 9, 12, ink).reduce((sum, row) => sum + row.leading, 0));
      cardHeight = (y - bottom - givingHeight - 10) / backCount;
      while (index < count) await drawPost(index++);
    }
  } else {
    // Leave one or two stories for the back cover alongside giving.
    while (newsletter.posts.length - index > 2) {
      newPage();
      for (let count = 0; count < 3; count++) await drawPost(index++);
    }
    newPage();
    while (index < newsletter.posts.length) await drawPost(index++);
  }
  activeCard = false;
  fullRowMode = false;
  column = 0;
  const backTop = y;
  const givingHeading = 'Will You Partner With Us?';
  const givingRows = rows(givingCopy, fullWidth - 84, body, 9, 12, ink);
  const givingPanelHeight = 43 + Math.max(68, givingRows.reduce((sum, row) => sum + row.leading, 0));
  page.drawLine({ start: { x: margin, y }, end: { x: width - margin, y }, thickness: 1.2, color: green });
  y -= 11;
  page.drawText(givingHeading, { x: margin, y: y - 15, font: headline, size: 15, color: green });
  y -= 29;
  drawRows(givingRows, margin, y, y - givingPanelHeight);
  if (newsletter.givingUrl) {
    const qrSize = digital ? 68 : 56;
    const qrX = width - margin - qrSize, qrY = backTop - givingPanelHeight + 6;
    const qr = await pdf.embedPng(await QRCode.toDataURL(newsletter.givingUrl, { margin: 4, width: 320, color: { dark: digital ? '#1b8257' : '#000000', light: '#ffffff' } }));
    page.drawImage(qr, { x: qrX, y: qrY, width: qrSize, height: qrSize });
    const action = pdf.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [qrX, qrY, qrX + qrSize, qrY + qrSize], Border: [0, 0, 0], A: { Type: 'Action', S: 'URI', URI: PDFString.of(newsletter.givingUrl) } });
    page.node.addAnnot(pdf.context.register(action));
  }

  const pages = pdf.getPages();
  pages.forEach((footer, index) => {
    footer.drawLine({ start: { x: margin, y: 28 }, end: { x: width - margin, y: 28 }, thickness: .6, color: green });
    const contact = [newsletter.contactEmail, new URL(newsletter.onlineUrl).hostname].filter(Boolean).join('   ·   ');
    footer.drawText(clean(contact), { x: margin, y: 16, size: 7, font: body, color: muted });
    footer.drawText(`${index + 1} / ${pages.length}`, { x: width - margin - 25, y: 16, size: 7, font: body, color: muted });
  });

  if (portrait) return pdf.save();
  if (digital) return pdf.save();

  // Booklet imposition: outside is [back | front], then [page 2 | penultimate],
  // continuing inward. Printing double-sided and folding at the centre restores
  // normal reading order.
  const logicalBytes = await pdf.save();
  const booklet = await PDFDocument.create();
  booklet.setTitle(`${newsletter.shortTitle} - ${newsletter.formattedDate} - folded booklet`);
  booklet.setAuthor(newsletter.shortTitle);
  booklet.setSubject('A4 folded weekly-news booklet');
  function copyLinks(source: PDFPage, target: PDFPage, xOffset: number) {
    const annotations = source.node.lookupMaybe(PDFName.of('Annots'), PDFArray);
    for (const ref of annotations?.asArray() ?? []) {
      const annotation = pdf.context.lookup(ref, PDFDict);
      const values = annotation.lookup(PDFName.of('Rect'), PDFArray).asArray().map((value: any) => value.asNumber());
      const action = annotation.lookup(PDFName.of('A'), PDFDict);
      const uri = action.lookup(PDFName.of('URI'), PDFString).decodeText();
      const link = booklet.context.obj({
        Type: 'Annot', Subtype: 'Link',
        Rect: [values[0] + xOffset, values[1], values[2] + xOffset, values[3]],
        Border: [0, 0, 0],
        A: { Type: 'Action', S: 'URI', URI: PDFString.of(uri) },
      });
      target.node.addAnnot(booklet.context.register(link));
    }
  }
  const pairings: Array<[number, number]> = [];
  for (let sheet = 0; sheet < pages.length / 4; sheet++) {
    pairings.push([pages.length - 1 - sheet * 2, sheet * 2]);
    pairings.push([sheet * 2 + 1, pages.length - 2 - sheet * 2]);
  }
  for (const [leftIndex, rightIndex] of pairings) {
    const sheet = booklet.addPage([width * 2, height]);
    const [left, right] = await booklet.embedPdf(logicalBytes, [leftIndex, rightIndex]);
    sheet.drawPage(left, { x: 0, y: 0, width, height });
    sheet.drawPage(right, { x: width, y: 0, width, height });
    sheet.drawLine({ start: { x: width, y: 0 }, end: { x: width, y: 10 }, thickness: .35, color: green });
    sheet.drawLine({ start: { x: width, y: height - 10 }, end: { x: width, y: height }, thickness: .35, color: green });
    copyLinks(pages[leftIndex], sheet, 0);
    copyLinks(pages[rightIndex], sheet, width);
  }
  return booklet.save();
}
