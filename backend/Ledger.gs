// Pure calculations over the ledger. Amounts are integers in öre.
//
// Model: each person owes the shared pot a fixed percentage of every confirmed income.
// Shared purchases are paid with private cards and come out of the pot. The cost of
// what the pot paid for is split in proportion to what each person put into the pot,
// so both pay the same share of their income. A Swish between the two settles the
// difference.
var Ledger = (function () {
  function monthOf(date) {
    return String(date || '').slice(0, 7);
  }

  function addMonths(month, k) {
    var y = Number(month.slice(0, 4));
    var m = Number(month.slice(5, 7)) - 1 + k;
    y += Math.floor(m / 12);
    m = ((m % 12) + 12) % 12;
    return y + '-' + (m < 9 ? '0' : '') + (m + 1);
  }

  function monthsBetween(from, to) {
    var out = [];
    for (var m = from; m <= to && out.length < 600; m = addMonths(m, 1)) out.push(m);
    return out;
  }

  // Splits total over weights so the parts are whole öre and add up to total exactly.
  function splitByWeight(total, weights) {
    var sum = weights.reduce(function (a, b) { return a + b; }, 0);
    if (sum <= 0) weights = weights.map(function () { return 1; });
    sum = weights.reduce(function (a, b) { return a + b; }, 0);
    var parts = weights.map(function (w) { return Math.floor((total * w) / sum); });
    var rest = total - parts.reduce(function (a, b) { return a + b; }, 0);
    for (var i = 0; rest > 0; i = (i + 1) % parts.length, rest--) parts[i] += 1;
    return parts;
  }

  // opts.payday: day of the month incomes are paid (default 25). A month's income is
  // only asked for once its payday has passed; forecasts are never asked for.
  function compute(entries, people, today, opts) {
    var payday = Math.min(31, Math.max(1, Number((opts && opts.payday) || 25)));
    var thisMonth = monthOf(today);
    var lastDue = Number(String(today).slice(8, 10)) >= payday ? thisMonth : addMonths(thisMonth, -1);
    var live = entries.filter(function (e) { return !e.deleted; });

    var pcts = live
      .filter(function (e) { return e.type === 'procent' && e.month && e.amount !== null; })
      .sort(function (a, b) { return a.month < b.month ? -1 : a.month > b.month ? 1 : a.id - b.id; });
    function pctFor(month) {
      var p = null;
      pcts.forEach(function (e) { if (e.month <= month) p = e.amount / 100; });
      return p;
    }

    var per = {};
    people.forEach(function (p) {
      per[p] = { owed: 0, paid: 0, swishOut: 0, swishIn: 0, income: 0, confirmed: {}, forecast: {} };
    });
    var problems = [];
    var noPercent = {};
    var forecastByMonth = {};

    // A fixed monthly income counts as confirmed for every month whose payday has passed,
    // unless that month has its own confirmed amount; later months get it as a
    // forecast. Overlapping rules: the one starting latest wins.
    var rules = live
      .filter(function (e) { return e.type === 'aterkommande' && per[e.person] && e.month && e.amount !== null; })
      .sort(function (a, b) { return a.month < b.month ? -1 : a.month > b.month ? 1 : a.id - b.id; });
    var explicit = {};
    live.forEach(function (e) {
      if (e.type === 'inkomst') explicit[e.person + '|' + e.month] = e;
    });
    var fixedFor = {};
    var fixedMonths = [];
    var horizon = addMonths(thisMonth, 12);
    rules.forEach(function (r) {
      var end = r.endMonth && r.endMonth < horizon ? r.endMonth : horizon;
      monthsBetween(r.month, end).forEach(function (m) { fixedFor[r.person + '|' + m] = r; });
    });
    Object.keys(fixedFor).forEach(function (key) {
      var r = fixedFor[key];
      var m = key.slice(key.indexOf('|') + 1);
      var e = explicit[key];
      if (e && e.amount !== null) return;
      var virtual = null;
      if (m <= lastDue) virtual = { type: 'inkomst', person: r.person, month: m, amount: r.amount, forecast: null, fixed: r.id };
      else if (!e || e.forecast === null) virtual = { type: 'inkomst', person: r.person, month: m, amount: null, forecast: r.amount, fixed: r.id };
      if (virtual) {
        live.push(virtual);
        fixedMonths.push({ person: r.person, month: m, rule: r.id, amount: r.amount, confirmed: m <= lastDue });
      }
    });

    live.forEach(function (e) {
      if (e.type === 'inkomst' && per[e.person]) {
        var pct = pctFor(e.month);
        if (e.amount !== null) {
          per[e.person].confirmed[e.month] = true;
          per[e.person].income += e.amount;
          if (pct === null) noPercent[e.month] = true;
          else per[e.person].owed += Math.round((e.amount * pct) / 100);
        } else if (e.forecast !== null) {
          per[e.person].forecast[e.month] = true;
          if (e.fixed && e.month > addMonths(thisMonth, 6)) return;
          if (pct !== null && e.month >= thisMonth) {
            forecastByMonth[e.month] = (forecastByMonth[e.month] || 0) + Math.round((e.forecast * pct) / 100);
          }
        }
      } else if (e.type === 'utlagg' && per[e.person] && e.amount !== null) {
        per[e.person].paid += e.amount;
      } else if (e.type === 'aterbetalning' && per[e.person] && e.amount !== null) {
        per[e.person].paid -= e.amount;
      } else if (e.type === 'swish' && per[e.from] && per[e.to] && e.amount !== null) {
        per[e.from].swishOut += e.amount;
        per[e.to].swishIn += e.amount;
      }
    });

    Object.keys(noPercent).sort().forEach(function (m) {
      problems.push({ kind: 'procent', month: m, text: 'Ingen procentsats gäller för ' + m });
    });

    var owedTotal = people.reduce(function (s, p) { return s + per[p].owed; }, 0);
    var spentTotal = people.reduce(function (s, p) { return s + per[p].paid; }, 0);
    var shares = splitByWeight(spentTotal, people.map(function (p) { return per[p].owed; }));

    var persons = people.map(function (p, i) {
      var x = per[p];
      return {
        key: p,
        income: x.income,
        owed: x.owed,
        paid: x.paid,
        share: shares[i],
        swishOut: x.swishOut,
        swishIn: x.swishIn,
        balance: x.paid + x.swishOut - x.swishIn - shares[i],
        potHeld: x.owed - x.paid - x.swishOut + x.swishIn,
        potShare: x.owed - shares[i],
      };
    });

    var settlement = null;
    if (persons.length === 2) {
      var debtor = persons[0].balance < persons[1].balance ? persons[0] : persons[1];
      var creditor = debtor === persons[0] ? persons[1] : persons[0];
      var amount = Math.round((creditor.balance - debtor.balance) / 2);
      if (amount > 0) settlement = { from: debtor.key, to: creditor.key, amount: amount };
    }

    var starts = live.filter(function (e) { return !e.fixed && e.type !== 'aterkommande' && e.type !== 'procent'; })
      .map(function (e) { return e.month || monthOf(e.date); }).filter(Boolean).sort();
    var start = starts.length ? starts[0] : thisMonth;
    var missing = [];
    people.forEach(function (p) {
      monthsBetween(start, lastDue).forEach(function (m) {
        if (!per[p].confirmed[m]) missing.push({ person: p, month: m, kind: 'bekräfta' });
      });
    });

    var ids = entries.map(function (e) { return e.id; });
    var maxId = ids.length ? Math.max.apply(null, ids) : 0;
    var seen = {};
    ids.forEach(function (id) { seen[id] = true; });
    var gaps = [];
    for (var id = 1; id <= maxId; id++) if (!seen[id]) gaps.push(id);

    return {
      month: thisMonth,
      payday: payday,
      lastDue: lastDue,
      percent: pctFor(thisMonth),
      pot: { in: owedTotal, spent: spentTotal, left: owedTotal - spentTotal },
      persons: persons,
      settlement: settlement,
      forecast: Object.keys(forecastByMonth).sort().map(function (m) { return { month: m, amount: forecastByMonth[m] }; }),
      missing: missing,
      gaps: gaps,
      problems: problems,
      fixed: fixedMonths,
    };
  }

  return { compute: compute, addMonths: addMonths, monthOf: monthOf, splitByWeight: splitByWeight };
})();
