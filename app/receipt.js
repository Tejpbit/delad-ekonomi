// Turns the receipt lines Gemini transcribed into items. Amounts are in öre.

export const ore = (v) => Math.round(v * 100);

// The part of an item the pot pays, in öre. 'percent' is only set on an item that is
// partly shared; a shared item without it is paid in full by the pot.
export const potPart = (it) => (!it.shared ? 0 : it.percent ? Math.round((it.price * it.percent) / 100) : it.price);

// Gemini sometimes misreads the year. A date in the future or more than 90 days back
// is not trusted: today is used and the date that was read is returned as 'doubt'.
export function receiptDate(raw, today) {
  const t = /^\d{4}-\d{2}-\d{2}$/.test(raw || '') ? Date.parse(raw) : NaN;
  if (Number.isNaN(t)) return { date: today, doubt: '' };
  const age = (Date.parse(today) - t) / 86400000;
  return age >= 0 && age <= 90 ? { date: raw, doubt: '' } : { date: today, doubt: raw };
}

// Gemini returns the receipt's lines as printed and only classifies them.
// An item is its 'vara' line plus the 'detalj' lines under it; its price is the first
// amount in that group (later amounts are subtotals after discount). Discount and
// deposit lines belong to the nearest item above. Nothing after the first total is
// part of the purchase (VAT, payment, repeated discount info).
export function itemsFromLines(lines) {
  const items = [];
  let current = null;
  let total = null;
  const own = (l, price) => items.push({ name: l.text, price, discount: 0, pant: 0, uncertain: !!l.uncertain, shared: true });
  for (const l of lines) {
    const amount = l.amount == null ? null : ore(l.amount);
    if (l.type === 'total') {
      if (amount !== null) { total = amount; break; }
      continue;
    }
    switch (l.type) {
      case 'vara':
        current = { name: l.text, details: [], price: amount ?? 0, discount: 0, pant: 0, uncertain: !!l.uncertain, needsAmount: amount === null, shared: true };
        items.push(current);
        break;
      case 'detalj':
        if (!current) break;
        current.details.push(l.text);
        if (amount !== null && current.needsAmount) {
          current.price = amount;
          current.needsAmount = false;
          current.uncertain ||= !!l.uncertain;
        }
        break;
      case 'rabatt':
        if (amount === null) break;
        if (current) { current.price -= Math.abs(amount); current.discount += Math.abs(amount); }
        else own(l, -Math.abs(amount));
        break;
      case 'kvittorabatt':
        if (amount !== null) own(l, -Math.abs(amount));
        break;
      case 'pant':
        if (amount === null) break;
        if (current) { current.price += amount; current.pant += amount; }
        else own(l, amount);
        break;
      case 'avrundning':
        if (amount !== null) own(l, amount);
        break;
    }
  }
  for (const it of items) if (it.needsAmount) it.uncertain = true;
  return { items, total };
}
