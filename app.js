/* Banco de horas — controle diário, mensal e anual com relatório.
   Sem dependências; os dados ficam no localStorage do navegador. */
(() => {
  'use strict';

  const KEY = 'banco-horas:v1';
  const MONTHS = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
  const WD_SHORT = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
  const WD_LONG = ['Domingo', 'Segunda-feira', 'Terça-feira', 'Quarta-feira', 'Quinta-feira', 'Sexta-feira', 'Sábado'];
  const SLOTS = ['Entrada', 'Saída para almoço', 'Volta do almoço', 'Saída'];
  const TYPES = {
    work: { label: 'Trabalho', credit: false },
    holiday: { label: 'Feriado', credit: true },
    vacation: { label: 'Férias', credit: true },
    medical: { label: 'Atestado', credit: true },
    off: { label: 'Folga compensatória', credit: false },
  };

  // ---------- Time helpers ----------

  const pad = (n) => String(n).padStart(2, '0');

  function fmt(min, { plus = false } = {}) {
    if (min == null || Number.isNaN(min)) return '';
    const sign = min < 0 ? '-' : (plus && min > 0 ? '+' : '');
    const a = Math.abs(Math.round(min));
    return `${sign}${Math.floor(a / 60)}h${pad(a % 60)}`;
  }

  /** Aceita "153h30", "153:30", "-6h30", "8h", "7,5", "160". Devolve minutos ou null. */
  function parseDur(str) {
    if (str == null) return null;
    const s = String(str).trim().toLowerCase().replace(/\s+/g, '');
    if (!s) return null;
    let m = s.match(/^([+-])?(\d+)(?:h|:)(\d{1,2})?(?:m|min)?$/);
    if (m) {
      const v = Number(m[2]) * 60 + Number(m[3] || 0);
      return m[1] === '-' ? -v : v;
    }
    m = s.match(/^([+-])?(\d+(?:[.,]\d+)?)h?$/);
    if (m) {
      const v = Math.round(parseFloat(m[2].replace(',', '.')) * 60);
      return m[1] === '-' ? -v : v;
    }
    return NaN;
  }

  const toMin = (t) => {
    if (!t) return null;
    const [h, m] = t.split(':').map(Number);
    return h * 60 + m;
  };

  const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const parseISO = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
  const ymKey = (y, m) => `${y}-${pad(m)}`;
  const todayISO = () => iso(new Date());
  const daysIn = (y, m) => new Date(y, m, 0).getDate();
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const cls = (min) => (min > 0 ? 'pos' : min < 0 ? 'neg' : '');

  // ---------- State ----------

  const STD = ['08:00', '12:00', '13:00', '17:00'];
  const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];

  /** Horário padrão por dia da semana (0 = domingo). null = folga. */
  function defaultSchedule() {
    return { 0: null, 1: [...STD], 2: [...STD], 3: [...STD], 4: [...STD], 5: [...STD], 6: null };
  }

  function seed() {
    // Valores da planilha de 2026 (janeiro a novembro) e saldo trazido de 2025.
    const worked = ['153h30', '154h00', '185h00', '170h30', '170h00', '161h30', '85h00', '177h00', '177h30', '178h00', '168h30'];
    const months = {};
    worked.forEach((w, i) => { months[ymKey(2026, i + 1)] = { manual: parseDur(w) }; });
    return {
      settings: { name: '', company: '', daily: 480, contract: 9600, schedule: defaultSchedule(), alarms: { enabled: false, slots: [true, true, true, true] } },
      opening: { 2026: parseDur('15h30') },
      months,
      days: {},
    };
  }

  function load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) {
        const s = JSON.parse(raw);
        return { settings: { ...seed().settings, ...s.settings }, opening: s.opening || {}, months: s.months || {}, days: s.days || {} };
      }
    } catch (e) { /* dados corrompidos: começa do zero */ }
    return seed();
  }

  let state = load();
  const save = () => { localStorage.setItem(KEY, JSON.stringify(state)); schedulePush(); };

  const now = new Date();
  const ui = {
    tab: sessionStorage.getItem('bh:tab') || 'day',
    date: todayISO(),
    y: now.getFullYear(),
    m: now.getMonth() + 1,
    year: now.getFullYear(),
    report: { scope: 'year', detail: true },
    sel: null, // Set de dias selecionados na tela Mês (null = fora do modo seleção)
    bulk: { mode: 'standard', t: [...(state.settings.schedule?.[1] || STD)], type: 'keep' },
  };

  // ---------- Calculations ----------

  function blankDay() { return { t: ['', '', '', ''], x: [], a: [], type: 'work', note: '' }; }

  /** Listas de períodos do dia: x = horas extras (somam), a = ausências (descontam). */
  const PERIODS = {
    x: { title: 'Horas extras', one: 'Adicionar horas extras', label: 'horas extras', tag: 'extra' },
    a: { title: 'Ausências', one: 'Adicionar ausência', label: 'ausência', tag: 'ausência' },
  };
  const hasPeriods = (list) => (list || []).some((p) => p[0] || p[1]);

  /** Copia um dia para edição (inclui as listas de horas extras e ausências). */
  const cloneDay = (e) => (e ? { ...e, t: [...e.t], x: (e.x || []).map((p) => [...p]), a: (e.a || []).map((p) => [...p]) } : blankDay());
  // Um período recém-adicionado (ainda vazio) mantém o dia, para que o campo continue na tela.
  const isEmptyDay = (e) => !e.t.some(Boolean) && !(e.x || []).length && !(e.a || []).length && e.type === 'work' && !e.note.trim();

  /** Minutos de uma lista de períodos: soma de cada início–fim completo. */
  function extraMinutes(x) {
    let total = 0;
    for (const [a, b] of x || []) {
      const s = toMin(a), f = toMin(b);
      if (s == null || f == null) continue;
      let d = f - s;
      if (d < 0) d += 1440;
      total += d;
    }
    return total;
  }
  const extraText = (x) => (x || []).filter((p) => p[0] || p[1]).map((p) => `${p[0] || '--:--'}–${p[1] || '--:--'}`).join(', ');

  /** Minutos somando os pares entrada/saída de uma lista de 4 horários. */
  function pairsMinutes(arr) {
    const t = arr.map(toMin);
    let total = 0;
    for (let i = 0; i < 4; i += 2) {
      if (t[i] != null && t[i + 1] != null) {
        let d = t[i + 1] - t[i];
        if (d < 0) d += 1440;
        total += d;
      }
    }
    return total;
  }

  const schedFor = (date) => state.settings.schedule?.[date.getDay()] || null;
  const expectedFor = (date) => { const s = schedFor(date); return s ? pairsMinutes(s) : 0; };
  const schedText = (sch) => {
    if (!sch) return 'Folga';
    const parts = [];
    if (sch[0] || sch[1]) parts.push(`${sch[0] || '--:--'}–${sch[1] || '--:--'}`);
    if (sch[2] || sch[3]) parts.push(`${sch[2] || '--:--'}–${sch[3] || '--:--'}`);
    return parts.join(', ') || 'Sem horários';
  };
  const weeklyMinutes = () => WEEK_ORDER.reduce((a, d) => a + (state.settings.schedule?.[d] ? pairsMinutes(state.settings.schedule[d]) : 0), 0);

  function dayCalc(entry, date) {
    const expected = expectedFor(date);
    if (!entry) return { worked: 0, extra: 0, absence: 0, credit: 0, total: 0, expected, diff: null, has: false };
    const extra = extraMinutes(entry.x);
    const absence = extraMinutes(entry.a);
    const worked = Math.max(0, pairsMinutes(entry.t) + extra - absence);
    const credit = TYPES[entry.type]?.credit ? expected : 0;
    const total = worked + credit;
    const has = entry.t.some(Boolean) || hasPeriods(entry.x) || hasPeriods(entry.a) || entry.type !== 'work';
    return { worked, extra, absence, credit, total, expected, diff: has ? total - expected : null, has };
  }

  function monthDays(y, m) {
    const out = [];
    for (let d = 1; d <= daysIn(y, m); d++) {
      const date = new Date(y, m - 1, d);
      const k = iso(date);
      out.push({ key: k, date, entry: state.days[k], calc: dayCalc(state.days[k], date) });
    }
    return out;
  }

  /**
   * source:
   *  manual    – total do mês digitado (como na planilha)
   *  days      – mês encerrado, soma das marcações
   *  partial   – mês corrente, compara com o esperado até hoje
   *  projected – mês futuro sem dados (considera o contrato cumprido)
   *  empty     – mês passado sem nenhum registro
   */
  function monthStats(y, m) {
    const mo = state.months[ymKey(y, m)] || {};
    const contract = mo.contract ?? state.settings.contract;
    const days = monthDays(y, m);
    const logged = days.filter((d) => d.calc.has);
    const sum = logged.reduce((a, d) => a + d.calc.total, 0);
    const base = { y, m, contract, sum, loggedDays: logged.length, manual: mo.manual ?? null };

    if (mo.manual != null) return { ...base, worked: mo.manual, diff: mo.manual - contract, source: 'manual', counts: true };

    const t = new Date();
    const cur = t.getFullYear() * 12 + t.getMonth();
    const idx = y * 12 + (m - 1);
    if (idx > cur) return { ...base, worked: contract, diff: 0, source: 'projected', counts: false };
    if (idx < cur) {
      if (!logged.length) return { ...base, worked: 0, diff: 0, source: 'empty', counts: false };
      return { ...base, worked: sum, diff: sum - contract, source: 'days', counts: true };
    }
    // Mês corrente: esperado = dias úteis até ontem, mais hoje se já houver marcação.
    const todayK = iso(t);
    let expected = 0;
    for (const d of days) {
      if (d.key > todayK) break;
      if (d.key === todayK && !d.calc.has) break;
      expected += d.calc.expected;
    }
    expected = Math.min(expected, contract);
    return { ...base, worked: sum, expected, diff: sum - expected, source: 'partial', counts: true };
  }

  function yearHasData(y) {
    const p = `${y}-`;
    return Object.keys(state.months).some((k) => k.startsWith(p) && state.months[k].manual != null)
      || Object.keys(state.days).some((k) => k.startsWith(p));
  }

  function opening(y, depth = 0) {
    if (state.opening[y] != null) return state.opening[y];
    if (depth < 20 && yearHasData(y - 1)) return yearStats(y - 1, depth + 1).final;
    return 0;
  }

  function yearStats(y, depth = 0) {
    const open = opening(y, depth);
    let acc = open;
    let lastActual = -1;
    const rows = [];
    for (let m = 1; m <= 12; m++) {
      const s = monthStats(y, m);
      const prev = acc;
      acc += s.diff;
      if (s.counts) lastActual = m - 1;
      rows.push({ ...s, prev, total: acc });
    }
    const actualTotal = lastActual >= 0 ? rows[lastActual].total : open;
    return {
      y, open, rows, final: acc, lastActual, actualTotal,
      worked: rows.reduce((a, r) => a + (r.counts ? r.worked : 0), 0),
      contract: rows.reduce((a, r) => a + (r.counts ? (r.source === 'partial' ? r.expected : r.contract) : 0), 0),
    };
  }

  // ---------- Rendering helpers ----------

  const $ = (sel, root = document) => root.querySelector(sel);
  const view = $('#view');

  const chevL = '<svg width="10" height="16" viewBox="0 0 10 16" aria-hidden="true"><path d="M8.5 1.5 2 8l6.5 6.5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const chevR = '<svg width="10" height="16" viewBox="0 0 10 16" aria-hidden="true"><path d="M1.5 1.5 8 8l-6.5 6.5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';

  function stepper(prevAction, nextAction, todayAction, labels) {
    return `<div class="stepper">
      <button data-action="${prevAction}" aria-label="${labels[0]}">${chevL}</button>
      ${todayAction ? `<button data-action="${todayAction}">${labels[2]}</button>` : ''}
      <button data-action="${nextAction}" aria-label="${labels[1]}">${chevR}</button>
    </div>`;
  }

  function sourceBadge(s) {
    if (s.source === 'manual') return '<span class="badge">total manual</span>';
    if (s.source === 'partial') return '<span class="badge orange">em andamento</span>';
    if (s.source === 'projected') return '<span class="badge">previsto</span>';
    if (s.source === 'empty') return '<span class="badge">sem registros</span>';
    return '';
  }

  let toastTimer;
  function toast(msg) {
    const el = $('#toast');
    el.textContent = msg;
    el.classList.add('on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('on'), 1800);
  }

  // ---------- Day view ----------

  function viewDay() {
    const date = parseISO(ui.date);
    const entry = state.days[ui.date] || blankDay();
    const isToday = ui.date === todayISO();
    const mk = ymKey(date.getFullYear(), date.getMonth() + 1);
    const manual = state.months[mk]?.manual;

    const slots = SLOTS.map((label, i) => `
      <label class="row slot-row">
        <span>${label}</span>
        <input type="time" data-slot="${i}" value="${esc(entry.t[i])}" aria-label="${label}">
      </label>`).join('');

    const typeOpts = Object.entries(TYPES).map(([k, v]) => `<option value="${k}" ${entry.type === k ? 'selected' : ''}>${v.label}</option>`).join('');
    const offDay = !schedFor(date); // sábado, domingo ou outro dia de folga no horário padrão

    return `
      <div class="nav-row">
        <h2>${WD_LONG[date.getDay()]}<span class="sub">${date.getDate()} de ${MONTHS[date.getMonth()].toLowerCase()} de ${date.getFullYear()}</span></h2>
        ${stepper('day-prev', 'day-next', isToday ? null : 'day-today', ['Dia anterior', 'Próximo dia', 'Hoje'])}
      </div>
      <div class="week" id="week">${weekStrip()}</div>
      <div id="day-summary">${daySummary()}</div>

      ${manual != null ? `<div class="notice">${MONTHS[date.getMonth()]} está com total manual de <b>${fmt(manual)}</b>, então as marcações diárias não entram no saldo.
        <br><button class="text-btn" data-action="clear-manual" data-ym="${mk}">Usar as marcações diárias</button></div>` : ''}

      ${offDay ? periodsBlock('x', entry, date) : ''}

      <p class="group-title">Marcações</p>
      <div class="group">${slots}</div>
      <div id="punch">${punchButton()}</div>

      ${!offDay || hasPeriods(entry.a) ? periodsBlock('a', entry, date) : ''}
      ${offDay ? '' : periodsBlock('x', entry, date)}

      <p class="group-title">Tipo do dia</p>
      <div class="group">
        <label class="row chev"><span>Tipo</span><select data-field="type">${typeOpts}</select></label>
      </div>
      <p class="group-foot">Feriado, férias e atestado contam a jornada do dia como cumprida${expectedFor(date) ? ` (${fmt(expectedFor(date))})` : ''}.</p>

      <p class="group-title">Observação</p>
      <div class="group"><textarea class="note" data-field="note" placeholder="Ex.: reunião até mais tarde, consulta médica…">${esc(entry.note)}</textarea></div>

      ${state.days[ui.date] ? '<div class="group" style="margin-top:26px"><button class="row link danger" data-action="clear-day">Apagar marcações deste dia</button></div>' : ''}
    `;
  }

  function periodsBlock(kind, entry, date) {
    return `<p class="group-title">${PERIODS[kind].title}</p>
      <div class="group" id="periods-${kind}">${periodsEditor(kind, entry)}</div>
      <p class="group-foot" id="periods-foot-${kind}">${periodsFoot(kind, entry, date)}</p>`;
  }

  function periodsEditor(kind, entry) {
    const list = entry[kind] || [];
    const name = PERIODS[kind].label;
    const rows = list.map((p, i) => {
      const n = list.length > 1 ? ` ${i + 1}` : '';
      return `
      <div class="row period-head">
        <span>Período${n}${p[0] && p[1] ? ` <small class="period-dur">${fmt(extraMinutes([p]))}</small>` : ''}</span>
        <button type="button" class="extra-del" data-action="period-del" data-kind="${kind}" data-i="${i}" aria-label="Remover período${n} de ${name}">
          <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><circle cx="12" cy="12" r="10" fill="currentColor"/><path d="M7.5 12h9" stroke="#fff" stroke-width="2.2" stroke-linecap="round"/></svg>
        </button>
      </div>
      <label class="row period-sub"><span>Início</span><input type="time" data-period="${kind}" data-i="${i}" data-part="0" value="${esc(p[0])}" aria-label="Início da ${name}, período${n}"></label>
      <label class="row period-sub"><span>Fim</span><input type="time" data-period="${kind}" data-i="${i}" data-part="1" value="${esc(p[1])}" aria-label="Fim da ${name}, período${n}"></label>`;
    }).join('');
    return `${rows}<button type="button" class="row link" data-action="period-add" data-kind="${kind}">${list.length ? 'Adicionar outro período' : PERIODS[kind].one}</button>`;
  }

  function periodsFoot(kind, entry, date) {
    const m = extraMinutes(entry[kind]);
    if (kind === 'a') {
      return m ? `Total de ausências no dia: <b>${fmt(m)}</b>. Elas descontam do trabalhado.` : 'Saídas durante o expediente (ex.: 14:00 até 15:00). Elas descontam do trabalhado do dia.';
    }
    if (!schedFor(date)) {
      return m ? `Total de horas extras no dia: <b>${fmt(m)}</b>. Dia de folga: tudo o que você trabalhar entra no banco.` : 'Dia de folga no horário padrão: informe o início e o fim de cada período trabalhado.';
    }
    return m ? `Total de horas extras no dia: <b>${fmt(m)}</b>. Elas somam ao trabalhado.` : 'Informe o início e o fim de cada período. Elas somam ao trabalhado do dia.';
  }

  function punchButton() {
    const e = state.days[ui.date] || blankDay();
    const sch = schedFor(parseISO(ui.date));
    let html = '';
    if (ui.date === todayISO()) {
      const i = e.t.findIndex((v) => !v);
      if (i >= 0) html += `<button class="btn" style="margin-top:12px" data-action="punch">Registrar ${SLOTS[i].toLowerCase()} agora</button>`;
    }
    if (sch && sch.join() !== e.t.join()) {
      html += `<button class="btn secondary" style="margin-top:10px" data-action="fill-standard">Preencher com o horário padrão<small class="btn-sub">${schedText(sch)}</small></button>`;
    }
    return html;
  }

  function weekStrip() {
    const sel = parseISO(ui.date);
    const start = new Date(sel);
    start.setDate(sel.getDate() - ((sel.getDay() + 6) % 7)); // segunda-feira
    const tk = todayISO();
    let html = '';
    for (let i = 0; i < 7; i++) {
      const d = new Date(start);
      d.setDate(start.getDate() + i);
      const k = iso(d);
      const c = dayCalc(state.days[k], d);
      const h = Math.min(1, c.total / ((c.expected || 480) * 1.25));
      const tone = !c.has ? '' : c.diff > 0 ? 'over' : c.diff < 0 ? 'under' : '';
      html += `<button data-goto="${k}" class="${k === tk ? 'is-today' : ''} ${k === ui.date ? 'is-selected' : ''}" aria-label="${WD_LONG[d.getDay()]}, ${d.getDate()}${c.has ? `, ${fmt(c.total)}` : ''}" ${k === ui.date ? 'aria-current="date"' : ''}>
        <span class="wd">${WD_SHORT[d.getDay()].charAt(0)}</span>
        <span class="dn">${d.getDate()}</span>
        <span class="meter"><i class="${tone}" style="height:${(h * 100).toFixed(0)}%"></i></span>
        <span class="h">${c.has ? fmt(c.total) : ''}</span>
      </button>`;
    }
    return html;
  }

  function daySummary() {
    const date = parseISO(ui.date);
    const c = dayCalc(state.days[ui.date], date);
    const diff = c.has ? c.diff : -c.expected;
    return `<div class="day-total">
      <div><div class="k">Trabalhado</div><div class="v">${fmt(c.total)}</div></div>
      <div><div class="k">Saldo do dia${c.expected ? ` (jornada ${fmt(c.expected)})` : ''}</div><div class="v ${c.has || c.expected ? cls(diff) : ''}">${c.has || c.expected ? fmt(diff, { plus: true }) : '0h00'}</div></div>
    </div>`;
  }

  function refreshDayParts() {
    const w = $('#week'); if (w) w.innerHTML = weekStrip();
    const s = $('#day-summary'); if (s) s.innerHTML = daySummary();
    const p = $('#punch'); if (p) p.innerHTML = punchButton();
    const e = state.days[ui.date] || blankDay();
    for (const k of Object.keys(PERIODS)) { const f = $(`#periods-foot-${k}`); if (f) f.innerHTML = periodsFoot(k, e, parseISO(ui.date)); }
  }

  function updateEntry(fn) {
    const e = cloneDay(state.days[ui.date]);
    fn(e);
    if (isEmptyDay(e)) delete state.days[ui.date];
    else state.days[ui.date] = e;
    save();
  }

  // ---------- Month view ----------

  /** Soma das horas extras e ausências lançadas nos dias do mês. */
  function periodTotals(days) {
    const t = { extra: 0, absence: 0, extraDays: 0, absenceDays: 0 };
    for (const d of days) {
      if (d.calc.extra) { t.extra += d.calc.extra; t.extraDays++; }
      if (d.calc.absence) { t.absence += d.calc.absence; t.absenceDays++; }
    }
    return t;
  }
  const countLabel = (n) => (n ? `em ${n} ${n === 1 ? 'dia' : 'dias'}` : 'nenhuma no mês');

  function viewMonth() {
    const { y, m } = ui;
    const ys = yearStats(y);
    const s = ys.rows[m - 1];
    const days = monthDays(y, m);
    const tk = todayISO();
    const mo = state.months[ymKey(y, m)] || {};
    const xa = periodTotals(days);

    const rows = days.map((d) => {
      const c = d.calc;
      const e = d.entry;
      let times = '';
      if (e) {
        const pairs = [];
        if (e.t[0] || e.t[1]) pairs.push(`${e.t[0] || '--:--'}–${e.t[1] || '--:--'}`);
        if (e.t[2] || e.t[3]) pairs.push(`${e.t[2] || '--:--'}–${e.t[3] || '--:--'}`);
        const at = extraText(e.a);
        if (at) pairs.push(`<span class="absence-tag">ausência ${at}</span>`);
        const xt = extraText(e.x);
        if (xt) pairs.push(`<span class="extra-tag">extra ${xt}</span>`);
        times = pairs.join(', ');
        if (e.type !== 'work') times = `<em>${TYPES[e.type].label}</em>${times ? ', ' + times : ''}`;
        if (!times && e.note) times = esc(e.note);
      }
      const weekend = !c.expected;
      const on = ui.sel?.has(d.key);
      const attrs = ui.sel ? `data-toggle-day="${d.key}" role="checkbox" aria-checked="${on ? 'true' : 'false'}"` : `data-goto-day="${d.key}"`;
      return `<button class="day-row ${weekend ? 'weekend' : ''} ${d.key === tk ? 'is-today' : ''} ${on ? 'is-on' : ''}" ${attrs}>
        ${ui.sel ? '<span class="check" aria-hidden="true"></span>' : ''}
        <span class="dd"><b>${d.date.getDate()}</b><small>${WD_SHORT[d.date.getDay()]}</small></span>
        <span class="times">${times || (weekend ? '' : '<span class="muted">sem marcações</span>')}</span>
        <span class="tot">${c.has ? fmt(c.total) : ''}</span>
        <span class="df ${c.has ? cls(c.diff) : ''}">${c.has ? fmt(c.diff, { plus: true }) : ''}</span>
      </button>`;
    }).join('');

    const diffLabel = s.source === 'partial' ? 'Diferença até hoje' : 'Diferença no mês';
    const contractShown = s.source === 'partial' ? `${fmt(s.expected)}<small class="of"> de ${fmt(s.contract)}</small>` : fmt(s.contract);

    return `
      <div class="nav-row">
        <h2>${MONTHS[m - 1]}<span class="sub">${y} ${sourceBadge(s)}</span></h2>
        ${stepper('month-prev', 'month-next', null, ['Mês anterior', 'Próximo mês'])}
      </div>
      <div class="stats">
        <div><div class="k">Horas trabalhadas</div><div class="v">${fmt(s.worked)}</div></div>
        <div><div class="k">${s.source === 'partial' ? 'Esperado até hoje' : 'Horas contratadas'}</div><div class="v">${contractShown}</div></div>
        <div><div class="k">${diffLabel}</div><div class="v ${cls(s.diff)}">${fmt(s.diff, { plus: true })}</div></div>
        <div><div class="k">Banco acumulado</div><div class="v ${cls(s.total)}">${fmt(s.total)}</div></div>
        <div><div class="k">Horas extras</div><div class="v ${xa.extra ? 'pos' : ''}">${xa.extra ? fmt(xa.extra, { plus: true }) : '0h00'}</div><div class="k sub-k">${countLabel(xa.extraDays)}</div></div>
        <div><div class="k">Ausências</div><div class="v ${xa.absence ? 'neg' : ''}">${xa.absence ? fmt(-xa.absence) : '0h00'}</div><div class="k sub-k">${countLabel(xa.absenceDays)}</div></div>
      </div>
      <p class="group-foot">Saldo vindo de ${m === 1 ? `${y - 1}` : MONTHS[m - 2].toLowerCase()}: ${fmt(s.prev)}.</p>
      ${s.source === 'manual' && s.loggedDays && !ui.sel ? `<div class="notice">O saldo usa o total manual de <b>${fmt(s.manual)}</b>. As marcações deste mês somam ${fmt(s.sum)} em ${s.loggedDays} ${s.loggedDays === 1 ? 'dia' : 'dias'}.
        <br><button class="text-btn" data-action="clear-manual" data-ym="${ymKey(y, m)}">Usar as marcações diárias</button></div>` : ''}

      <p class="group-title">Ajustes do mês</p>
      <div class="group">
        <label class="row"><span>Horas contratadas</span><input type="text" data-month-field="contract" value="${mo.contract != null ? fmt(mo.contract) : ''}" placeholder="${fmt(state.settings.contract)}"></label>
        <label class="row"><span>Total trabalhado manual</span><input type="text" data-month-field="manual" value="${mo.manual != null ? fmt(mo.manual) : ''}" placeholder="Usar marcações"></label>
      </div>
      <p class="group-foot">Use o total manual para meses que você controlava fora do app. Deixe em branco para somar as marcações diárias.</p>

      <div class="list-head">
        <p class="group-title">Dias</p>
        <button class="text-btn strong" data-action="${ui.sel ? 'sel-done' : 'sel-start'}">${ui.sel ? 'Concluir' : 'Selecionar'}</button>
      </div>
      ${ui.sel ? `<div class="chips">
        <button data-action="sel-weekdays">Dias de trabalho</button>
        <button data-action="sel-all">Todos</button>
        <button data-action="sel-empty">Sem marcações</button>
        <button data-action="sel-none">Nenhum</button>
      </div>` : ''}
      ${ui.sel ? bulkPanel(mo) : ''}
      <div class="group ${ui.sel ? 'selecting' : ''}">${rows}</div>
      ${ui.sel ? bulkBar() : ''}
    `;
  }

  function bulkPanel(mo) {
    const typeOpts = [['keep', 'Manter o tipo de cada dia'], ...Object.entries(TYPES).map(([k, v]) => [k, v.label])]
      .map(([k, l]) => `<option value="${k}" ${ui.bulk.type === k ? 'selected' : ''}>${l}</option>`).join('');
    const custom = ui.bulk.mode === 'custom';
    const slots = custom ? SLOTS.map((label, i) => `
      <label class="row"><span>${label}</span><input type="time" data-bulk-slot="${i}" value="${esc(ui.bulk.t[i])}" aria-label="${label} para os dias selecionados"></label>`).join('') : '';
    return `
      <div class="bulk" id="bulk">
        <p class="group-title">Novos horários</p>
        <div class="group">
          <label class="row chev"><span>Horários</span><select data-bulk-mode>
            <option value="standard" ${custom ? '' : 'selected'}>Horário padrão de cada dia</option>
            <option value="custom" ${custom ? 'selected' : ''}>Personalizados</option>
          </select></label>
          ${slots}
          <label class="row chev"><span>Tipo</span><select data-bulk-type>${typeOpts}</select></label>
        </div>
        <p class="group-foot">${custom
          ? 'Os horários preenchidos substituem os dos dias selecionados. Campo vazio mantém o horário que o dia já tem.'
          : 'Cada dia recebe o horário padrão do seu dia da semana, definido em Ajustes. Dias de folga mantêm o que já têm.'}</p>
        ${mo.manual != null ? `<div class="notice">${MONTHS[ui.m - 1]} está com total manual, então as marcações não entram no saldo.<br><button class="text-btn" data-action="clear-manual" data-ym="${ymKey(ui.y, ui.m)}">Usar as marcações diárias</button></div>` : ''}
        <p class="group-title">Toque nos dias para marcar</p>
      </div>`;
  }

  function bulkBar() {
    const n = ui.sel.size;
    return `<div class="bulk-bar">
      <button class="btn secondary danger-text" data-action="bulk-clear" ${n ? '' : 'disabled'}>Apagar</button>
      <button class="btn" data-action="bulk-apply" ${n ? '' : 'disabled'}>${n ? `Aplicar a ${n} ${n === 1 ? 'dia' : 'dias'}` : 'Selecione os dias'}</button>
    </div>`;
  }

  function applyBulk() {
    const keys = [...ui.sel];
    for (const k of keys) {
      const cur = cloneDay(state.days[k]);
      if (ui.bulk.mode === 'custom') ui.bulk.t.forEach((v, i) => { if (v) cur.t[i] = v; });
      else { const sch = schedFor(parseISO(k)); if (sch) cur.t = [...sch]; }
      if (ui.bulk.type !== 'keep') cur.type = ui.bulk.type;
      if (isEmptyDay(cur)) delete state.days[k];
      else state.days[k] = cur;
    }
    save();
    return keys.length;
  }

  // ---------- Year view & chart ----------

  function chartSVG(ys, { interactive = false, height = 230 } = {}) {
    const W = 720, H = height, padL = 44, padR = 16, padT = 16, padB = 28;
    const colW = (W - padL - padR) / 12;
    const vals = [0, ys.open, ...ys.rows.map((r) => r.total), ...ys.rows.map((r) => r.diff)];
    let min = Math.min(...vals), max = Math.max(...vals);
    const span = Math.max(max - min, 600);
    const step = [60, 120, 300, 600, 1200, 1800, 3000, 6000].find((s) => span / s <= 5) || 12000;
    min = Math.floor(min / step) * step;
    max = Math.ceil(max / step) * step;
    if (max === min) max = min + step;
    const y = (v) => padT + (max - v) / (max - min) * (H - padT - padB);
    const x = (i) => padL + (i + 0.5) * colW;
    const x0 = padL;
    const y0 = y(0);

    let grid = '';
    for (let v = min; v <= max; v += step) {
      grid += `<line class="grid" x1="${padL}" x2="${W - padR}" y1="${y(v)}" y2="${y(v)}"/>`;
      grid += `<text class="ylabel" x="${padL - 8}" y="${y(v) + 4}" text-anchor="end">${fmt(v).replace('h00', 'h')}</text>`;
    }

    const bw = colW * 0.34;
    const bars = ys.rows.map((r, i) => (r.source === 'projected' || r.source === 'empty' || r.diff === 0) ? '' :
      `<rect class="${r.diff > 0 ? 'bar-pos' : 'bar-neg'}" x="${x(i) - bw / 2}" y="${Math.min(y(r.diff), y0)}" width="${bw}" height="${Math.max(1, Math.abs(y(r.diff) - y0))}" rx="3"/>`).join('');

    const pts = [[x0, y(ys.open)], ...ys.rows.map((r, i) => [x(i), y(r.total)])];
    const last = ys.lastActual + 1; // índice em pts
    const path = (arr) => arr.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join('');
    const actual = pts.slice(0, last + 1);
    const proj = pts.slice(last);
    const area = actual.length > 1 ? `${path(actual)}L${actual[actual.length - 1][0].toFixed(1)},${y0}L${x0},${y0}Z` : '';

    const cur = new Date();
    const labels = ys.rows.map((r, i) => `<text class="mlabel ${ys.y === cur.getFullYear() && i === cur.getMonth() ? 'cur' : ''}" x="${x(i)}" y="${H - 8}">${MONTHS[i].charAt(0)}</text>`).join('');
    const dots = ys.rows.map((r, i) => i <= ys.lastActual ? `<circle class="dot ${i === ys.lastActual ? 'end' : ''}" cx="${x(i)}" cy="${y(r.total)}" r="${i === ys.lastActual ? 6 : 3.5}"/>` : '').join('');

    const hits = interactive ? ys.rows.map((r, i) => `<rect class="hit" data-m="${i}" x="${padL + i * colW}" y="0" width="${colW}" height="${H}"><title>${MONTHS[i]}: ${fmt(r.total)}</title></rect>`).join('') : '';
    const cursor = interactive ? `<line class="cursor" id="cursor" x1="0" x2="0" y1="${padT}" y2="${H - padB}"/><circle class="dot end hl" id="hl" r="6" cx="0" cy="0"/>` : '';

    return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Saldo acumulado do banco de horas em ${ys.y}, mês a mês">
      <defs>
        <linearGradient id="gPos" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="var(--green)" stop-opacity=".35"/><stop offset="1" stop-color="var(--green)" stop-opacity=".02"/></linearGradient>
        <linearGradient id="gNeg" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="var(--red)" stop-opacity=".02"/><stop offset="1" stop-color="var(--red)" stop-opacity=".35"/></linearGradient>
        <clipPath id="cAbove"><rect x="0" y="0" width="${W}" height="${y0}"/></clipPath>
        <clipPath id="cBelow"><rect x="0" y="${y0}" width="${W}" height="${H}"/></clipPath>
      </defs>
      ${grid}
      <line class="zero" x1="${padL}" x2="${W - padR}" y1="${y0}" y2="${y0}"/>
      ${bars}
      ${area ? `<path class="area-pos" d="${area}" clip-path="url(#cAbove)"/><path class="area-neg" d="${area}" clip-path="url(#cBelow)"/>` : ''}
      ${proj.length > 1 ? `<path class="line proj" d="${path(proj)}"/>` : ''}
      ${actual.length > 1 ? `<path class="line" d="${path(actual)}"/>` : ''}
      <circle class="dot" cx="${x0}" cy="${y(ys.open)}" r="3.5"/>
      ${dots}
      ${labels}
      ${cursor}
      ${hits}
    </svg>`;
  }

  function heroDefault(ys) {
    const t = new Date();
    const last = ys.lastActual >= 0 ? ys.rows[ys.lastActual] : null;
    let sub;
    if (!last) sub = `Saldo inicial vindo de ${ys.y - 1}`;
    else if (last.source === 'partial') sub = `Saldo em ${t.getDate()} de ${MONTHS[t.getMonth()].toLowerCase()}`;
    else sub = `Saldo ao fim de ${MONTHS[ys.lastActual].toLowerCase()}`;
    return { label: `Banco de horas ${ys.y}`, value: fmt(ys.actualTotal), sub, subCls: '' };
  }

  function setHero(h) {
    $('#hero-label').textContent = h.label;
    $('#hero-value').textContent = h.value;
    const sub = $('#hero-sub');
    sub.textContent = h.sub;
    sub.className = `hero-sub ${h.subCls || ''}`;
  }

  function viewYear() {
    const ys = yearStats(ui.year);
    const h = heroDefault(ys);
    const cur = new Date();
    const rows = ys.rows.map((r, i) => {
      const dim = r.source === 'projected' || r.source === 'empty';
      const isCur = ys.y === cur.getFullYear() && i === cur.getMonth();
      return `<tr class="${dim ? 'projected' : ''} ${isCur ? 'current' : ''}" data-goto-month="${i + 1}" tabindex="0">
        <td>${MONTHS[i]}</td>
        <td>${fmt(r.worked)}</td>
        <td class="hide-sm">${fmt(r.contract)}</td>
        <td class="${dim ? '' : cls(r.diff)}">${fmt(r.diff)}</td>
        <td class="hide-sm ${dim ? '' : (r.prev < 0 ? 'neg' : '')}">${fmt(r.prev)}</td>
        <td class="strong ${dim ? '' : (r.total < 0 ? 'neg' : '')}">${fmt(r.total)}</td>
      </tr>`;
    }).join('');

    return `
      <div class="nav-row">
        <h2>${ui.year}</h2>
        ${stepper('year-prev', 'year-next', null, ['Ano anterior', 'Próximo ano'])}
      </div>
      <section class="hero" aria-live="polite">
        <p class="hero-label" id="hero-label">${esc(h.label)}</p>
        <p class="hero-value ${ys.actualTotal < 0 ? 'neg' : ''}" id="hero-value">${h.value}</p>
        <p class="hero-sub" id="hero-sub">${esc(h.sub)}</p>
      </section>
      <div id="chart-wrap">${chartSVG(ys, { interactive: true })}</div>

      <p class="group-title">Mês a mês</p>
      <div class="table-wrap">
        <table class="months">
          <thead><tr><th>Mês</th><th>Trabalhadas</th><th class="hide-sm">Contratadas</th><th>Diferença</th><th class="hide-sm">Acum. anterior</th><th>Total</th></tr></thead>
          <tbody>${rows}</tbody>
          <tfoot><tr><td colspan="3" class="sm-colspan">Banco de horas ${ys.y}</td><td class="hide-sm"></td><td class="hide-sm"></td><td class="${cls(ys.final)}">${fmt(ys.final)}</td></tr></tfoot>
        </table>
      </div>
      <p class="group-foot">Meses em cinza ainda não aconteceram e entram como contrato cumprido.</p>

      <p class="group-title">Saldo inicial</p>
      <div class="group">
        <label class="row"><span>Vindo de ${ui.year - 1}</span><input type="text" data-opening value="${state.opening[ui.year] != null ? fmt(state.opening[ui.year]) : ''}" placeholder="${fmt(opening(ui.year))} (automático)"></label>
      </div>
      <p class="group-foot">Deixe em branco para usar o saldo final de ${ui.year - 1} calculado pelo app.</p>
    `;
  }

  function bindChart() {
    const svg = $('#chart-wrap .chart');
    if (!svg) return;
    const ys = yearStats(ui.year);
    const cursor = $('#cursor', svg), hl = $('#hl', svg);
    const reset = () => { setHero(heroDefault(ys)); cursor.classList.remove('on'); hl.classList.remove('on'); $('#hero-value').classList.toggle('neg', ys.actualTotal < 0); };
    const show = (i) => {
      const r = ys.rows[i];
      const rect = svg.querySelector(`.hit[data-m="${i}"]`);
      const cx = +rect.getAttribute('x') + +rect.getAttribute('width') / 2;
      const dot = svg.querySelectorAll('.dot')[i + 1];
      const dim = r.source === 'projected' || r.source === 'empty';
      setHero({
        label: dim ? `${MONTHS[i]} (previsto)` : `Até ${MONTHS[i].toLowerCase()}`,
        value: fmt(r.total),
        sub: dim ? 'Sem lançamentos ainda' : `${fmt(r.diff, { plus: true })} no mês, ${fmt(r.worked)} trabalhadas`,
        subCls: dim ? '' : cls(r.diff),
      });
      $('#hero-value').classList.toggle('neg', r.total < 0);
      cursor.setAttribute('x1', cx); cursor.setAttribute('x2', cx); cursor.classList.add('on');
      if (dot && !dim) { hl.setAttribute('cx', dot.getAttribute('cx')); hl.setAttribute('cy', dot.getAttribute('cy')); hl.classList.add('on'); }
      else hl.classList.remove('on');
    };
    svg.addEventListener('pointerover', (e) => { const m = e.target.dataset?.m; if (m != null) show(+m); });
    svg.addEventListener('pointerleave', reset);
    svg.addEventListener('click', (e) => { const m = e.target.dataset?.m; if (m != null) show(+m); });
  }

  // ---------- Report ----------

  function reportDaysTable(y, m) {
    const days = monthDays(y, m);
    const manual = state.months[ymKey(y, m)]?.manual != null;
    const rows = days.map((d) => {
      const e = d.entry, c = d.calc;
      const weekend = !c.expected;
      if (!c.has && (weekend || manual)) return '';
      return `<tr class="${weekend ? 'weekend' : ''}">
        <td>${pad(d.date.getDate())}/${pad(m)} ${WD_SHORT[d.date.getDay()]}</td>
        <td>${e?.t[0] || ''}</td><td>${e?.t[1] || ''}</td><td>${e?.t[2] || ''}</td><td>${e?.t[3] || ''}</td>
        <td class="extra-cell">${e ? extraText(e.a) : ''}${c.absence ? `<br><small>-${fmt(c.absence)}</small>` : ''}</td>
        <td class="extra-cell">${e ? extraText(e.x) : ''}${c.extra ? `<br><small>${fmt(c.extra)}</small>` : ''}</td>
        <td class="left">${e && e.type !== 'work' ? TYPES[e.type].label : ''}</td>
        <td>${c.has ? fmt(c.total) : ''}</td>
        <td class="${c.has ? cls(c.diff) : 'muted'}">${c.has ? fmt(c.diff, { plus: true }) : (c.expected && d.key < todayISO() ? 'sem registro' : '')}</td>
        <td class="note left">${esc(e?.note || '')}</td>
      </tr>`;
    }).join('');
    const logged = days.filter((d) => d.calc.has);
    return `<div class="scroll"><table>
      <thead><tr><th>Dia</th><th>Entrada</th><th>Almoço</th><th>Volta</th><th>Saída</th><th>Ausências</th><th>Horas extras</th><th class="left">Tipo</th><th>Total</th><th>Saldo</th><th class="left">Observação</th></tr></thead>
      <tbody>${rows}</tbody>
      <tfoot><tr><td colspan="8">${logged.length} ${logged.length === 1 ? 'dia registrado' : 'dias registrados'}</td><td>${fmt(logged.reduce((a, d) => a + d.calc.total, 0))}</td><td>${fmt(logged.reduce((a, d) => a + d.calc.diff, 0), { plus: true })}</td><td></td></tr></tfoot>
    </table></div>`;
  }

  function reportHTML() {
    const { scope, detail } = ui.report;
    const ys = yearStats(ui.year);
    const st = state.settings;
    const issued = new Date().toLocaleDateString('pt-BR', { day: '2-digit', month: 'long', year: 'numeric' });
    const who = `<div class="who">
      <div><span>Colaborador</span><b>${esc(st.name) || '—'}</b></div>
      ${st.company ? `<div><span>Empresa</span><b>${esc(st.company)}</b></div>` : ''}
      <div><span>Jornada</span><b>${fmt(weeklyMinutes())} por semana, ${fmt(st.contract)} por mês</b></div>
    </div>`;

    if (scope === 'month') {
      const s = ys.rows[ui.m - 1];
      const xa = periodTotals(monthDays(ui.year, ui.m));
      return `<article class="paper" id="paper">
        <h1>Relatório de banco de horas</h1>
        <p class="meta">${MONTHS[ui.m - 1]} de ${ui.year}. Emitido em ${issued}.</p>
        ${who}
        <div class="summary">
          <div><div class="k">Saldo anterior</div><div class="v">${fmt(s.prev)}</div></div>
          <div><div class="k">Trabalhadas</div><div class="v">${fmt(s.worked)}</div></div>
          <div><div class="k">${s.source === 'partial' ? 'Esperado até hoje' : 'Contratadas'}</div><div class="v">${fmt(s.source === 'partial' ? s.expected : s.contract)}</div></div>
          <div><div class="k">Saldo final</div><div class="v big ${cls(s.total)}">${fmt(s.total)}</div></div>
        </div>
        <p class="footnote">Diferença no mês: <b class="${cls(s.diff)}">${fmt(s.diff, { plus: true })}</b>. Horas extras: <b>${fmt(xa.extra)}</b>. Ausências: <b>${fmt(xa.absence)}</b>.${s.source === 'manual' ? ' O total do mês foi lançado manualmente; as marcações abaixo são informativas.' : ''}${s.source === 'partial' ? ' Mês em andamento: o esperado considera os dias úteis até hoje.' : ''}</p>
        <h2>Marcações diárias</h2>
        ${reportDaysTable(ui.year, ui.m)}
        <div class="signs"><div>Assinatura do colaborador</div><div>Assinatura do gestor</div></div>
      </article>`;
    }

    const rows = ys.rows.map((r, i) => {
      const dim = r.source === 'projected' || r.source === 'empty';
      return `<tr class="${dim ? 'projected' : ''}"><td>${MONTHS[i]}</td><td>${fmt(r.worked)}</td><td>${fmt(r.contract)}</td><td class="${dim ? '' : cls(r.diff)}">${fmt(r.diff)}</td><td>${fmt(r.prev)}</td><td><b>${fmt(r.total)}</b></td></tr>`;
    }).join('');

    const detailBlocks = detail ? ys.rows.map((r, i) => (r.loggedDays ? `<div class="month-block"><h2>${MONTHS[i]}</h2>${reportDaysTable(ui.year, i + 1)}</div>` : '')).join('') : '';

    return `<article class="paper" id="paper">
      <h1>Relatório de banco de horas</h1>
      <p class="meta">Ano de ${ui.year}. Emitido em ${issued}.</p>
      ${who}
      <div class="summary">
        <div><div class="k">Saldo de ${ui.year - 1}</div><div class="v">${fmt(ys.open)}</div></div>
        <div><div class="k">Trabalhadas no ano</div><div class="v">${fmt(ys.worked)}</div></div>
        <div><div class="k">Contratadas no período</div><div class="v">${fmt(ys.contract)}</div></div>
        <div><div class="k">Banco de horas ${ui.year}</div><div class="v big ${cls(ys.final)}">${fmt(ys.final)}</div></div>
      </div>
      <h2>Evolução do saldo</h2>
      ${chartSVG(ys, { height: 200 })}
      <h2>Resumo mensal</h2>
      <div class="scroll"><table>
        <thead><tr><th>Mês</th><th>Trabalhadas</th><th>Contratadas</th><th>Diferença</th><th>Acum. anterior</th><th>Total acumulado</th></tr></thead>
        <tbody>${rows}</tbody>
        <tfoot><tr><td colspan="5">Banco de horas ${ui.year}</td><td class="${cls(ys.final)}">${fmt(ys.final)}</td></tr></tfoot>
      </table></div>
      <p class="footnote">Meses em cinza ainda não aconteceram e foram considerados com o contrato cumprido.</p>
      ${detailBlocks}
      <div class="signs"><div>Assinatura do colaborador</div><div>Assinatura do gestor</div></div>
    </article>`;
  }

  function viewReport() {
    const { scope, detail } = ui.report;
    const monthOpts = MONTHS.map((n, i) => `<option value="${i + 1}" ${ui.m === i + 1 ? 'selected' : ''}>${n}</option>`).join('');
    return `
      <div class="no-print">
        <div class="nav-row">
          <h2>Relatório<span class="sub">${scope === 'year' ? `Ano de ${ui.year}` : `${MONTHS[ui.m - 1]} de ${ui.year}`}</span></h2>
          ${stepper('year-prev', 'year-next', null, ['Ano anterior', 'Próximo ano'])}
        </div>
        <p class="group-title">Período</p>
        <div class="group">
          <label class="row chev"><span>Abrangência</span><select data-report="scope"><option value="year" ${scope === 'year' ? 'selected' : ''}>Ano inteiro</option><option value="month" ${scope === 'month' ? 'selected' : ''}>Um mês</option></select></label>
          ${scope === 'month' ? `<label class="row chev"><span>Mês</span><select data-report="month">${monthOpts}</select></label>` : `<label class="row"><span>Incluir marcações diárias</span><input type="checkbox" class="switch" data-report="detail" ${detail ? 'checked' : ''}></label>`}
        </div>
        ${!state.settings.name ? '<p class="group-foot">Adicione seu nome em Ajustes para ele aparecer no relatório.</p>' : ''}
        <div class="btn-row">
          <button class="btn" data-action="print">Imprimir ou salvar PDF</button>
          <button class="btn secondary" data-action="export-csv">Exportar planilha (.csv)</button>
        </div>
      </div>
      ${reportHTML()}
    `;
  }

  // ---------- Exports ----------

  function download(name, content, type) {
    const blob = new Blob([content], { type });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }

  function exportCSV() {
    const ys = yearStats(ui.year);
    const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = [];
    if (ui.report.scope === 'month') {
      lines.push(['Dia', 'Dia da semana', 'Entrada', 'Saída almoço', 'Volta almoço', 'Saída', 'Ausências (períodos)', 'Ausências (total)', 'Horas extras (períodos)', 'Horas extras (total)', 'Tipo', 'Total', 'Saldo do dia', 'Observação'].map(q).join(';'));
      monthDays(ui.year, ui.m).forEach((d) => {
        const e = d.entry, c = d.calc;
        lines.push([`${pad(d.date.getDate())}/${pad(ui.m)}/${ui.year}`, WD_SHORT[d.date.getDay()], e?.t[0], e?.t[1], e?.t[2], e?.t[3], e ? extraText(e.a) : '', c.absence ? fmt(c.absence) : '', e ? extraText(e.x) : '', c.extra ? fmt(c.extra) : '', e ? TYPES[e.type].label : '', c.has ? fmt(c.total) : '', c.has ? fmt(c.diff) : '', e?.note].map(q).join(';'));
      });
    } else {
      lines.push(['Mês', 'Horas trabalhadas', 'Horas contratadas', 'Diferença', 'Acumulado do mês anterior', 'Total acumulado', 'Origem'].map(q).join(';'));
      const src = { manual: 'Total manual', days: 'Marcações', partial: 'Em andamento', projected: 'Previsto', empty: 'Sem registros' };
      ys.rows.forEach((r, i) => lines.push([MONTHS[i], fmt(r.worked), fmt(r.contract), fmt(r.diff), fmt(r.prev), fmt(r.total), src[r.source]].map(q).join(';')));
      lines.push('');
      lines.push([`Banco de horas ${ui.year}`, '', '', '', '', fmt(ys.final), ''].map(q).join(';'));
    }
    const name = ui.report.scope === 'month' ? `banco-de-horas-${ymKey(ui.year, ui.m)}.csv` : `banco-de-horas-${ui.year}.csv`;
    download(name, '﻿' + lines.join('\r\n'), 'text/csv;charset=utf-8');
    toast('Planilha exportada');
  }

  // ---------- Nuvem (Supabase) ----------
  // O app continua salvando no navegador e envia cada alteração ao Supabase.
  // Um "retrato" do que já está na nuvem (SNAP_KEY) permite mandar só o que mudou
  // e guardar alterações feitas sem conexão para enviar depois.

  const CFG = window.BH_CONFIG || {};
  const sb = window.supabase && CFG.supabaseUrl && CFG.supabaseKey
    ? window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseKey)
    : null;
  const SNAP_KEY = 'banco-horas:synced';
  const cloud = {
    user: null,
    checking: !!sb,
    status: 'local',
    busy: false,
    again: false,
    timer: null,
    localOnly: localStorage.getItem('bh:local-only') === '1',
  };

  function emptyState() {
    return { settings: { ...seed().settings }, opening: {}, months: {}, days: {} };
  }

  function toRows(st) {
    const days = {}, months = {}, openings = {};
    Object.keys(st.days).sort().forEach((k) => {
      const e = st.days[k];
      days[k] = { day: k, t1: e.t[0] || '', t2: e.t[1] || '', t3: e.t[2] || '', t4: e.t[3] || '', extra: (e.x || []).map((p) => [p[0] || '', p[1] || '']), absence: (e.a || []).map((p) => [p[0] || '', p[1] || '']), type: e.type, note: e.note || '' };
    });
    Object.keys(st.months).sort().forEach((k) => {
      const m = st.months[k];
      if (m.manual != null || m.contract != null) months[k] = { ym: k, manual_minutes: m.manual ?? null, contract_minutes: m.contract ?? null };
    });
    Object.keys(st.opening).sort().forEach((y) => {
      if (st.opening[y] != null) openings[y] = { year: Number(y), minutes: st.opening[y] };
    });
    const sc = {};
    for (let d = 0; d < 7; d++) sc[d] = st.settings.schedule?.[d] || null;
    return {
      settings: {
        name: st.settings.name || '', company: st.settings.company || '', contract_minutes: st.settings.contract, schedule: sc,
        alarms: { enabled: !!st.settings.alarms?.enabled, slots: [0, 1, 2, 3].map((i) => st.settings.alarms?.slots?.[i] !== false) },
        timezone: localTimeZone(),
      },
      days, months, openings,
    };
  }

  function fromRemote(r) {
    const st = emptyState();
    if (r.settings) {
      st.settings = { ...st.settings, name: r.settings.name, company: r.settings.company, contract: r.settings.contract_minutes, schedule: r.settings.schedule, alarms: r.settings.alarms || st.settings.alarms };
    }
    r.days.forEach((d) => { st.days[d.day] = { t: [d.t1, d.t2, d.t3, d.t4], x: Array.isArray(d.extra) ? d.extra : [], a: Array.isArray(d.absence) ? d.absence : [], type: d.type, note: d.note }; });
    r.months.forEach((m) => { st.months[m.ym] = { manual: m.manual_minutes, contract: m.contract_minutes }; });
    r.openings.forEach((o) => { st.opening[o.year] = o.minutes; });
    return st;
  }

  function localTimeZone() {
    try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/Sao_Paulo'; } catch (e) { return 'America/Sao_Paulo'; }
  }

  const readSnap = () => { try { return JSON.parse(localStorage.getItem(SNAP_KEY)); } catch (e) { return null; } };
  const writeSnap = (owner, data) => localStorage.setItem(SNAP_KEY, JSON.stringify({ owner, data }));
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

  function setStatus(st) {
    cloud.status = st;
    const el = $('#sync');
    if (!el) return;
    const text = { synced: 'Salvo na nuvem', syncing: 'Salvando…', offline: 'Sem conexão', error: 'Não foi possível salvar', local: '' }[st] || '';
    el.textContent = text;
    el.dataset.state = st;
    el.hidden = !text;
  }

  function schedulePush() {
    if (!sb || !cloud.user) return;
    setStatus('syncing');
    clearTimeout(cloud.timer);
    cloud.timer = setTimeout(pushChanges, 600);
  }

  async function pushChanges() {
    if (!sb || !cloud.user) return;
    if (cloud.busy) { cloud.again = true; return; }
    cloud.busy = true;
    setStatus('syncing');
    const uid = cloud.user.id;
    try {
      const snap = readSnap();
      const prev = snap && snap.owner === uid ? snap.data : { settings: null, days: {}, months: {}, openings: {} };
      const cur = toRows(state);
      const ops = [];
      if (!same(prev.settings, cur.settings)) ops.push(sb.from('bh_settings').upsert({ user_id: uid, ...cur.settings }));
      for (const [table, col, part] of [['bh_days', 'day', 'days'], ['bh_months', 'ym', 'months'], ['bh_openings', 'year', 'openings']]) {
        const up = Object.keys(cur[part]).filter((k) => !same(cur[part][k], prev[part][k])).map((k) => ({ user_id: uid, ...cur[part][k] }));
        const del = Object.keys(prev[part]).filter((k) => !(k in cur[part])).map((k) => (part === 'openings' ? Number(k) : k));
        for (let i = 0; i < up.length; i += 500) ops.push(sb.from(table).upsert(up.slice(i, i + 500)));
        if (del.length) ops.push(sb.from(table).delete().eq('user_id', uid).in(col, del));
      }
      const res = await Promise.all(ops);
      const failed = res.find((r) => r.error);
      if (failed) throw failed.error;
      writeSnap(uid, cur);
      setStatus('synced');
    } catch (err) {
      console.warn('Falha ao salvar na nuvem', err);
      setStatus(navigator.onLine ? 'error' : 'offline');
    } finally {
      cloud.busy = false;
      if (cloud.again) { cloud.again = false; pushChanges(); }
    }
  }

  async function fetchAll(table) {
    const out = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await sb.from(table).select('*').range(from, from + 999);
      if (error) throw error;
      out.push(...data);
      if (data.length < 1000) return out;
    }
  }

  async function pullRemote() {
    const [settings, days, months, openings] = await Promise.all([
      sb.from('bh_settings').select('*').maybeSingle().then((r) => { if (r.error) throw r.error; return r.data; }),
      fetchAll('bh_days'), fetchAll('bh_months'), fetchAll('bh_openings'),
    ]);
    return { settings, days, months, openings };
  }

  /** Ao entrar: envia o que ficou pendente, depois traz a versão da nuvem. */
  async function syncOnSignIn(user) {
    cloud.user = user;
    cloud.localOnly = false;
    localStorage.removeItem('bh:local-only');
    setStatus('syncing');
    try {
      const snap = readSnap();
      if (snap && snap.owner === user.id) await pushChanges();
      const remote = await pullRemote();
      const empty = !remote.settings && !remote.days.length && !remote.months.length && !remote.openings.length;
      if (empty) {
        // Primeira vez nesta conta: os dados deste aparelho vão para a nuvem.
        localStorage.removeItem(SNAP_KEY);
        await pushChanges();
        if (cloud.status === 'synced') toast('Seus dados foram enviados para a nuvem');
      } else {
        state = fromRemote(remote);
        localStorage.setItem(KEY, JSON.stringify(state));
        writeSnap(user.id, toRows(state));
        setStatus('synced');
      }
    } catch (err) {
      console.warn('Falha ao carregar da nuvem', err);
      setStatus(navigator.onLine ? 'error' : 'offline');
    }
    render();
  }

  /** Ao voltar para o app: envia pendências e atualiza com o que mudou em outros aparelhos. */
  async function refreshFromCloud() {
    if (!sb || !cloud.user || cloud.busy || dlg.open) return;
    await pushChanges();
    if (cloud.status !== 'synced') return;
    try {
      const remote = await pullRemote();
      const next = fromRemote(remote);
      if (!same(toRows(next), toRows(state))) {
        state = next;
        localStorage.setItem(KEY, JSON.stringify(state));
        writeSnap(cloud.user.id, toRows(state));
        if (!document.activeElement?.matches('input, textarea, select')) render();
      }
    } catch (err) { console.warn(err); }
  }

  const AUTH_ERRORS = {
    invalid_credentials: 'E-mail ou senha incorretos.',
    email_not_confirmed: 'Confirme seu e-mail pelo link que enviamos antes de entrar.',
    user_already_exists: 'Já existe uma conta com esse e-mail. Use Entrar.',
    weak_password: 'A senha precisa ter pelo menos 6 caracteres.',
    over_email_send_rate_limit: 'Muitos e-mails enviados. Aguarde alguns minutos e tente de novo.',
    over_request_rate_limit: 'Muitas tentativas. Aguarde alguns minutos e tente de novo.',
    validation_failed: 'Confira o e-mail digitado.',
    email_address_invalid: 'Confira o e-mail digitado.',
    signup_disabled: 'A criação de contas está desativada neste projeto.',
  };
  const authError = (err) => AUTH_ERRORS[err?.code] || (navigator.onLine ? `Não foi possível concluir: ${err?.message || 'erro desconhecido'}.` : 'Sem conexão com a internet.');
  const redirectURL = () => (location.protocol.startsWith('http') ? location.href.split('#')[0] : undefined);

  function viewAuth() {
    return `
      <form class="auth" id="auth-form" novalidate>
        <h2>Entre para salvar suas horas</h2>
        <p class="auth-lead">Com uma conta, seus registros ficam guardados na nuvem e aparecem em qualquer aparelho.</p>
        <div class="group">
          <label class="row"><span>E-mail</span><input type="email" id="auth-email" autocomplete="email" placeholder="voce@exemplo.com" required></label>
          <label class="row"><span>Senha</span><input type="password" id="auth-pass" autocomplete="current-password" placeholder="Mínimo de 6 caracteres" minlength="6" required></label>
        </div>
        <p class="group-foot" id="auth-msg" role="alert"></p>
        <button class="btn" type="submit" data-auth="signin">Entrar</button>
      </form>`;
  }

  async function handleAuth(kind) {
    const email = $('#auth-email')?.value.trim();
    const password = $('#auth-pass')?.value || '';
    const msg = $('#auth-msg');
    const say = (t, ok = false) => { msg.textContent = t; msg.classList.toggle('neg', !ok); };
    if (kind === 'local') {
      cloud.localOnly = true;
      localStorage.setItem('bh:local-only', '1');
      render();
      return;
    }
    if (!email) { say('Digite seu e-mail.'); $('#auth-email').focus(); return; }
    if (kind === 'reset') {
      const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: redirectURL() });
      say(error ? authError(error) : `Enviamos um link para ${email} criar uma nova senha.`, !error);
      return;
    }
    if (password.length < 6) { say('A senha precisa ter pelo menos 6 caracteres.'); $('#auth-pass').focus(); return; }
    const buttons = document.querySelectorAll('#auth-form button');
    buttons.forEach((b) => { b.disabled = true; });
    say(kind === 'signup' ? 'Criando conta…' : 'Entrando…', true);
    try {
      if (kind === 'signup') {
        const { data, error } = await sb.auth.signUp({ email, password, options: { emailRedirectTo: redirectURL() } });
        if (error) return say(authError(error));
        if (!data.session) return say(`Enviamos um link de confirmação para ${email}. Depois de confirmar, volte aqui e entre.`, true);
      } else {
        const { error } = await sb.auth.signInWithPassword({ email, password });
        if (error) return say(authError(error));
      }
    } finally {
      buttons.forEach((b) => { b.disabled = false; });
    }
  }

  async function signOut() {
    if (cloud.status !== 'synced' && cloud.user) {
      await pushChanges();
      if (cloud.status !== 'synced' && !confirm('Algumas alterações ainda não foram salvas na nuvem e serão perdidas. Sair mesmo assim?')) return;
    }
    await removePushSubscription();
    await sb.auth.signOut();
  }

  function resetLocalAfterSignOut() {
    cloud.user = null;
    state = emptyState();
    localStorage.removeItem(KEY);
    localStorage.removeItem(SNAP_KEY);
    setStatus('local');
  }

  function accountBox() {
    if (!sb) return '<div class="group"><div class="row"><span>Nuvem não configurada</span></div></div><p class="group-foot">Preencha config.js com a URL e a chave do Supabase.</p>';
    if (cloud.user) {
      return `<div class="group">
          <div class="row"><span>Conta</span><span class="value">${esc(cloud.user.email)}</span></div>
          <button type="button" class="row link danger" data-action="sign-out">Sair</button>
        </div>
        <p class="group-foot">Seus dados são salvos no Supabase e sincronizados entre aparelhos.</p>`;
    }
    return `<div class="group"><button type="button" class="row link" data-action="sign-in">Entrar</button></div>
      <p class="group-foot">Sem conta, os dados ficam só neste navegador.</p>`;
  }

  // ---------- Render & events ----------

  function render() {
    const gate = sb && !cloud.user && !cloud.localOnly;
    document.body.classList.toggle('signed-out', !!gate);
    if (gate) {
      view.innerHTML = cloud.checking ? '<p class="loading">Carregando…</p>' : viewAuth();
      return;
    }
    document.querySelectorAll('.segmented [data-tab]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === ui.tab)));
    const views = { day: viewDay, month: viewMonth, year: viewYear, report: viewReport };
    view.innerHTML = (views[ui.tab] || viewDay)();
    if (ui.tab === 'year') bindChart();
    if (pendingLink) { const l = pendingLink; pendingLink = null; setTimeout(() => handleLink(l), 0); }
  }

  function setTab(tab) {
    ui.tab = tab;
    ui.sel = null;
    sessionStorage.setItem('bh:tab', tab);
    render();
    window.scrollTo({ top: 0 });
  }

  function shiftDay(n) {
    const d = parseISO(ui.date);
    d.setDate(d.getDate() + n);
    ui.date = iso(d);
    render();
  }

  function refreshBulkButton() {
    const bar = $('.bulk-bar');
    if (!bar) return;
    const n = ui.sel.size;
    const [clear, apply] = bar.querySelectorAll('button');
    clear.disabled = apply.disabled = !n;
    apply.textContent = n ? `Aplicar a ${n} ${n === 1 ? 'dia' : 'dias'}` : 'Selecione os dias';
  }

  function shiftMonth(n) {
    ui.sel = null;
    let m = ui.m + n, y = ui.y;
    while (m < 1) { m += 12; y--; }
    while (m > 12) { m -= 12; y++; }
    ui.m = m; ui.y = y; ui.year = y;
    render();
  }

  document.querySelector('.segmented').addEventListener('click', (e) => {
    const b = e.target.closest('[data-tab]');
    if (b) setTab(b.dataset.tab);
  });

  view.addEventListener('click', (e) => {
    const t = e.target.closest('[data-action],[data-goto],[data-goto-day],[data-goto-month],[data-toggle-day]');
    if (!t) return;
    if (t.dataset.toggleDay) {
      const k = t.dataset.toggleDay;
      if (ui.sel.has(k)) ui.sel.delete(k); else ui.sel.add(k);
      t.classList.toggle('is-on');
      t.setAttribute('aria-checked', String(ui.sel.has(k)));
      refreshBulkButton();
      return;
    }
    if (t.dataset.goto) { ui.date = t.dataset.goto; render(); return; }
    if (t.dataset.gotoDay) { ui.date = t.dataset.gotoDay; setTab('day'); return; }
    if (t.dataset.gotoMonth) { ui.m = +t.dataset.gotoMonth; ui.y = ui.year; setTab('month'); return; }

    switch (t.dataset.action) {
      case 'day-prev': shiftDay(-1); break;
      case 'day-next': shiftDay(1); break;
      case 'day-today': ui.date = todayISO(); render(); break;
      case 'month-prev': shiftMonth(-1); break;
      case 'month-next': shiftMonth(1); break;
      case 'year-prev': ui.year--; ui.y = ui.year; render(); break;
      case 'year-next': ui.year++; ui.y = ui.year; render(); break;
      case 'punch': {
        const d = new Date();
        updateEntry((en) => { const i = en.t.findIndex((v) => !v); if (i >= 0) en.t[i] = `${pad(d.getHours())}:${pad(d.getMinutes())}`; });
        render();
        toast('Horário registrado');
        break;
      }
      case 'fill-standard': {
        const sch = schedFor(parseISO(ui.date));
        if (sch) { updateEntry((en) => { en.t = [...sch]; }); render(); toast('Horário padrão aplicado'); }
        break;
      }
      case 'period-add': {
        const k = t.dataset.kind;
        updateEntry((en) => { en[k].push(['', '']); });
        render();
        const ins = document.querySelectorAll(`[data-period="${k}"][data-part="0"]`);
        ins[ins.length - 1]?.focus();
        break;
      }
      case 'period-del': {
        const k = t.dataset.kind, i = +t.dataset.i;
        updateEntry((en) => { en[k].splice(i, 1); });
        render();
        break;
      }
      case 'clear-day':
        if (confirm('Apagar as marcações deste dia?')) { delete state.days[ui.date]; save(); render(); toast('Dia apagado'); }
        break;
      case 'clear-manual': {
        const mo = state.months[t.dataset.ym];
        if (mo) { mo.manual = null; save(); render(); toast('Usando as marcações diárias'); }
        break;
      }
      case 'sel-start': ui.sel = new Set(); render(); $('.list-head')?.scrollIntoView({ block: 'start', behavior: 'smooth' }); break;
      case 'sel-done': ui.sel = null; render(); break;
      case 'sel-all': ui.sel = new Set(monthDays(ui.y, ui.m).map((d) => d.key)); render(); break;
      case 'sel-weekdays': ui.sel = new Set(monthDays(ui.y, ui.m).filter((d) => d.calc.expected > 0).map((d) => d.key)); render(); break;
      case 'sel-empty': ui.sel = new Set(monthDays(ui.y, ui.m).filter((d) => d.calc.expected > 0 && !d.calc.has).map((d) => d.key)); render(); break;
      case 'sel-none': ui.sel = new Set(); render(); break;
      case 'bulk-apply': {
        const n = applyBulk();
        ui.sel = null;
        render();
        toast(`Horários aplicados a ${n} ${n === 1 ? 'dia' : 'dias'}`);
        break;
      }
      case 'bulk-clear': {
        const n = ui.sel.size;
        if (!confirm(`Apagar as marcações de ${n} ${n === 1 ? 'dia' : 'dias'}?`)) break;
        ui.sel.forEach((k) => delete state.days[k]);
        save(); ui.sel = null; render();
        toast(`Marcações apagadas de ${n} ${n === 1 ? 'dia' : 'dias'}`);
        break;
      }
      case 'print': window.print(); break;
      case 'export-csv': exportCSV(); break;
      default: break;
    }
  });

  view.addEventListener('change', (e) => {
    const el = e.target;
    if (el.dataset.slot != null) {
      updateEntry((en) => { en.t[+el.dataset.slot] = el.value; });
      refreshDayParts();
      return;
    }
    if (el.dataset.period) {
      updateEntry((en) => { const p = en[el.dataset.period][+el.dataset.i]; if (p) p[+el.dataset.part] = el.value; });
      refreshDayParts();
      return;
    }
    if (el.dataset.field === 'type') {
      updateEntry((en) => { en.type = el.value; });
      refreshDayParts();
      return;
    }
    if (el.dataset.bulkSlot != null) { ui.bulk.t[+el.dataset.bulkSlot] = el.value; return; }
    if (el.hasAttribute('data-bulk-type')) { ui.bulk.type = el.value; return; }
    if (el.hasAttribute('data-bulk-mode')) { ui.bulk.mode = el.value; render(); return; }
    if (el.dataset.monthField) {
      const k = ymKey(ui.y, ui.m);
      const v = parseDur(el.value);
      if (Number.isNaN(v)) { toast('Use o formato 160h00'); el.value = ''; return; }
      state.months[k] = { ...(state.months[k] || {}), [el.dataset.monthField]: v };
      if (state.months[k].manual == null && state.months[k].contract == null) delete state.months[k];
      save(); render();
      return;
    }
    if (el.hasAttribute('data-opening')) {
      const v = parseDur(el.value);
      if (Number.isNaN(v)) { toast('Use o formato 15h30'); el.value = ''; return; }
      if (v == null) delete state.opening[ui.year]; else state.opening[ui.year] = v;
      save(); render();
      return;
    }
    if (el.dataset.report) {
      if (el.dataset.report === 'scope') ui.report.scope = el.value;
      if (el.dataset.report === 'month') ui.m = +el.value;
      if (el.dataset.report === 'detail') ui.report.detail = el.checked;
      render();
    }
  });

  let noteTimer;
  view.addEventListener('input', (e) => {
    if (e.target.dataset.field !== 'note') return;
    const v = e.target.value;
    clearTimeout(noteTimer);
    noteTimer = setTimeout(() => updateEntry((en) => { en.note = v; }), 300);
  });

  view.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.matches('tr[data-goto-month]')) e.target.click();
  });

  // Atalhos de teclado: ← → navegam no período atual.
  document.addEventListener('keydown', (e) => {
    if (e.target.matches('input, textarea, select') || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    const n = e.key === 'ArrowLeft' ? -1 : 1;
    if (ui.tab === 'day') shiftDay(n);
    else if (ui.tab === 'month') shiftMonth(n);
    else { ui.year += n; ui.y = ui.year; render(); }
  });

  // ---------- Alarmes ----------
  // Com o app aberto: verifica a cada 15 s e abre a janela de alarme.
  // Com o app fechado: o Supabase (função alarm-push + pg_cron) envia uma notificação push.

  const SLOT_NAMES = ['a entrada', 'a saída para o almoço', 'a volta do almoço', 'a saída'];
  const ALARM_WINDOW = 30; // minutos depois do horário em que o alarme ainda aparece
  const swSupported = 'serviceWorker' in navigator && location.protocol.startsWith('http');
  const pushSupported = swSupported && 'PushManager' in window && 'Notification' in window;
  let swReg = null;
  let alarmOpen = null; // { date, slot, time }
  let pendingLink = null;
  let beepTimer = null;

  const nowHM = () => { const d = new Date(); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
  const alarmKey = (date, slot) => `bh:alarm:${date}:${slot}`;

  function slotDue(date, slot) {
    const al = state.settings.alarms;
    if (!al?.enabled || al.slots?.[slot] === false) return false;
    const d = parseISO(date);
    const sch = schedFor(d);
    if (!sch || !sch[slot]) return false;
    const e = state.days[date];
    if (e && (e.t[slot] || TYPES[e.type]?.credit || e.type === 'off')) return false;
    const mark = localStorage.getItem(alarmKey(date, slot));
    if (mark === 'done') return false;
    if (mark && mark.startsWith('snooze:') && Date.now() < Number(mark.slice(7))) return false;
    return true;
  }

  function checkAlarms() {
    if (alarmOpen || !state.settings.alarms?.enabled) return;
    if (sb && !cloud.user && !cloud.localOnly) return;
    const today = todayISO();
    const sch = schedFor(new Date());
    if (!sch) return;
    const now = toMin(nowHM());
    for (let i = 0; i < 4; i++) {
      if (!sch[i] || !slotDue(today, i)) continue;
      const diff = now - toMin(sch[i]);
      const mark = localStorage.getItem(alarmKey(today, i)) || '';
      const snoozedOver = mark.startsWith('snooze:');
      if ((diff >= 0 && diff < ALARM_WINDOW) || (snoozedOver && diff >= 0 && diff < 180)) {
        if (document.visibilityState === 'visible') showAlarm(today, i);
        else localNotify(today, i, sch[i]);
        return;
      }
    }
  }

  async function localNotify(date, slot, time) {
    // Com push ativo, o servidor já avisa; evita notificação duplicada.
    if (!swReg || Notification.permission !== 'granted' || pushState.subscribed) return;
    const tag = `bh-${date}-${slot}`;
    if (localStorage.getItem(`bh:notified:${tag}`)) return;
    localStorage.setItem(`bh:notified:${tag}`, '1');
    swReg.showNotification(`Hora de registrar ${SLOT_NAMES[slot]}`, {
      body: `Horário padrão: ${time}. Toque para registrar.`,
      tag, renotify: true, requireInteraction: true,
      icon: 'icons/icon-192.png', badge: 'icons/favicon-32.png',
      data: { url: `/?alarm=${slot}&date=${date}`, slot, date, time },
      actions: [{ action: 'now', title: 'Registrar agora' }, { action: 'open', title: 'Abrir' }],
    });
  }

  function showAlarm(date, slot) {
    const sch = schedFor(parseISO(date));
    const time = sch?.[slot] || '';
    alarmOpen = { date, slot, time };
    const d = parseISO(date);
    const isToday = date === todayISO();
    $('#alarm-kicker').textContent = isToday ? 'Alarme' : `Alarme de ${d.getDate()}/${pad(d.getMonth() + 1)}`;
    $('#alarm-time').textContent = time;
    $('#alarm-title').textContent = `Hora de registrar ${SLOT_NAMES[slot]}`;
    $('#alarm-sub').textContent = `${WD_LONG[d.getDay()]}, ${d.getDate()} de ${MONTHS[d.getMonth()].toLowerCase()}`;
    const nowBtn = $('[data-alarm="now"]');
    nowBtn.textContent = isToday ? `Registrar agora (${nowHM()})` : 'Abrir o dia';
    const stdBtn = $('[data-alarm="standard"]');
    stdBtn.textContent = `Registrar ${time} (horário padrão)`;
    stdBtn.hidden = !time;
    const dlgA = $('#alarm');
    if (!dlgA.open) dlgA.showModal();
    nowBtn.focus();
    startRinging();
  }

  function startRinging() {
    stopRinging();
    let n = 0;
    const ring = () => {
      if (n++ >= 20) return stopRinging();
      beep();
      if (navigator.vibrate) navigator.vibrate([300, 150, 300]);
    };
    ring();
    beepTimer = setInterval(ring, 2500);
  }

  function stopRinging() {
    clearInterval(beepTimer);
    beepTimer = null;
    if (navigator.vibrate) navigator.vibrate(0);
  }

  let audioCtx;
  function beep() {
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      if (audioCtx.state === 'suspended') audioCtx.resume();
      const t0 = audioCtx.currentTime;
      [0, 0.22].forEach((offset) => {
        const o = audioCtx.createOscillator();
        const g = audioCtx.createGain();
        o.type = 'sine';
        o.frequency.value = 880;
        g.gain.setValueAtTime(0.0001, t0 + offset);
        g.gain.exponentialRampToValueAtTime(0.25, t0 + offset + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + offset + 0.18);
        o.connect(g).connect(audioCtx.destination);
        o.start(t0 + offset);
        o.stop(t0 + offset + 0.2);
      });
    } catch (e) { /* sem áudio: segue só com vibração e visual */ }
  }
  // Navegadores só liberam som depois de um toque: aproveita o primeiro.
  document.addEventListener('pointerdown', () => {
    try { audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)(); audioCtx.resume(); } catch (e) { /* ignore */ }
  }, { once: true });

  function closeAlarm(mark) {
    if (!alarmOpen) return;
    const { date, slot } = alarmOpen;
    localStorage.setItem(alarmKey(date, slot), mark);
    alarmOpen = null;
    stopRinging();
    const dlgA = $('#alarm');
    if (dlgA.open) dlgA.close();
    if (swReg) swReg.getNotifications({ tag: `bh-${date}-${slot}` }).then((ns) => ns.forEach((n) => n.close())).catch(() => {});
  }

  function registerSlot(date, slot, time) {
    const prev = ui.date;
    ui.date = date;
    updateEntry((en) => { en.t[slot] = time; });
    ui.date = prev;
  }

  $('#alarm').addEventListener('click', (e) => {
    const b = e.target.closest('[data-alarm]');
    if (!b || !alarmOpen) return;
    const { date, slot, time } = alarmOpen;
    const act = b.dataset.alarm;
    if (act === 'now') {
      if (date === todayISO()) {
        const t = nowHM();
        registerSlot(date, slot, t);
        toast(`${SLOTS[slot]} registrada às ${t}`);
      }
      closeAlarm('done');
      ui.date = date;
      setTab('day');
    } else if (act === 'standard') {
      registerSlot(date, slot, time);
      closeAlarm('done');
      toast(`${SLOTS[slot]} registrada às ${time}`);
      ui.date = date;
      setTab('day');
    } else if (act === 'snooze') {
      closeAlarm(`snooze:${Date.now() + 5 * 60000}`);
      toast('Alarme adiado por 5 minutos');
    } else if (act === 'dismiss') {
      closeAlarm('done');
    }
  });
  $('#alarm').addEventListener('cancel', (e) => { e.preventDefault(); });

  /** Abre o app a partir de uma notificação ou atalho: ?alarm=0&date=AAAA-MM-DD[&act=now&ts=...] */
  function handleLink(href) {
    const url = new URL(href, location.href);
    const q = url.searchParams;
    if (q.get('tab')) setTab(q.get('tab'));
    if (q.get('act') === 'punch') { ui.date = todayISO(); setTab('day'); }
    if (q.get('alarm') != null) {
      const slot = Number(q.get('alarm'));
      const date = q.get('date') || todayISO();
      if (q.get('act') === 'now' && date === todayISO()) {
        const ts = Number(q.get('ts')) || Date.now();
        const d = new Date(ts);
        const t = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
        const e = state.days[date];
        if (!e || !e.t[slot]) registerSlot(date, slot, t);
        localStorage.setItem(alarmKey(date, slot), 'done');
        ui.date = date;
        setTab('day');
        toast(`${SLOTS[slot]} registrada às ${t}`);
      } else if (slot >= 0 && slot < 4) {
        const e = state.days[date];
        if (!e || !e.t[slot]) showAlarm(date, slot);
      }
    }
  }

  // ---------- Push ----------

  const pushState = { subscribed: false, endpoint: null };
  const b64ToBytes = (b64) => {
    const s = atob((b64 + '='.repeat((4 - (b64.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/'));
    return Uint8Array.from(s, (c) => c.charCodeAt(0));
  };

  async function refreshPushState() {
    if (!swReg || !pushSupported) return;
    const sub = await swReg.pushManager.getSubscription();
    pushState.subscribed = !!sub;
    pushState.endpoint = sub?.endpoint || null;
    // Mantém a assinatura registrada na conta atual (pode ter sido renovada pelo navegador).
    if (sub && cloud.user) await saveSubscription(sub).catch(() => {});
  }

  async function saveSubscription(sub) {
    const j = sub.toJSON();
    const { error } = await sb.from('bh_push_subscriptions').upsert({
      user_id: cloud.user.id, endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth, user_agent: navigator.userAgent.slice(0, 300),
    }, { onConflict: 'endpoint' });
    if (error) throw error;
  }

  async function enablePush() {
    if (!pushSupported || !swReg) throw new Error('unsupported');
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') throw new Error('denied');
    if (!sb || !cloud.user) return; // sem conta: só alarmes com o app aberto
    const res = await fetch(`${CFG.supabaseUrl}/functions/v1/alarm-push?op=public-key`, { headers: { apikey: CFG.supabaseKey } });
    const { publicKey } = await res.json();
    let sub = await swReg.pushManager.getSubscription();
    if (!sub) sub = await swReg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(publicKey) });
    await saveSubscription(sub);
    pushState.subscribed = true;
    pushState.endpoint = sub.endpoint;
  }

  async function removePushSubscription() {
    if (!swReg || !pushSupported) return;
    const sub = await swReg.pushManager.getSubscription().catch(() => null);
    if (!sub) return;
    if (sb && cloud.user) await sb.from('bh_push_subscriptions').delete().eq('endpoint', sub.endpoint);
    await sub.unsubscribe().catch(() => {});
    pushState.subscribed = false;
    pushState.endpoint = null;
  }

  function isIOS() { return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1); }
  function isStandalone() { return window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true; }

  function renderAlarmBox() {
    const al = state.settings.alarms || { enabled: false, slots: [true, true, true, true] };
    const perm = 'Notification' in window ? Notification.permission : 'unsupported';
    let permRow = '';
    if (al.enabled) {
      if (!pushSupported) {
        permRow = isIOS() && !isStandalone()
          ? '<div class="row"><span>Notificações</span><span class="perm warn">Instale o app primeiro</span></div>'
          : '<div class="row"><span>Notificações</span><span class="perm warn">Não suportadas neste navegador</span></div>';
      } else if (perm === 'denied') {
        permRow = '<div class="row"><span>Notificações</span><span class="perm warn">Bloqueadas nos ajustes do navegador</span></div>';
      } else if (perm === 'granted' && (pushState.subscribed || !cloud.user)) {
        permRow = `<div class="row"><span>Notificações</span><span class="perm ok">${cloud.user ? 'Ativadas neste aparelho' : 'Ativadas com o app aberto'}</span></div>`;
      } else {
        permRow = '<button type="button" class="row link" data-action="enable-push">Ativar notificações neste aparelho</button>';
      }
    }
    const slotRows = al.enabled ? SLOTS.map((label, i) => `
      <label class="row"><span>${label}</span><input type="checkbox" class="switch" data-alarm-slot="${i}" ${al.slots?.[i] !== false ? 'checked' : ''}></label>`).join('') : '';
    let foot = 'O alarme toca no horário padrão de cada marcação, se ela ainda não tiver sido registrada.';
    if (al.enabled) {
      foot += cloud.user
        ? ' Com as notificações ativadas, ele avisa mesmo com o app fechado.'
        : ' Sem conta, ele só avisa com o app aberto. Entre na sua conta para receber notificações com o app fechado.';
      if (isIOS() && !isStandalone()) foot += ' No iPhone, instale o app primeiro: toque em Compartilhar e depois em Adicionar à Tela de Início.';
    }
    $('#alarm-box').innerHTML = `
      <div class="group">
        <label class="row"><span>Lembrar de registrar</span><input type="checkbox" class="switch" data-alarm-enabled ${al.enabled ? 'checked' : ''}></label>
        ${slotRows}
        ${permRow}
        ${al.enabled ? '<button type="button" class="row link" data-action="test-alarm">Testar alarme</button>' : ''}
      </div>
      <p class="group-foot">${foot}</p>`;
  }

  async function testAlarm() {
    dlg.close();
    const today = todayISO();
    const e = state.days[today];
    let slot = [0, 1, 2, 3].find((i) => !(e?.t[i]));
    if (slot == null) slot = 0;
    localStorage.removeItem(alarmKey(today, slot));
    showAlarm(today, slot);
    if (cloud.user && pushState.subscribed) {
      const { error } = await sb.functions.invoke('alarm-push', { body: { op: 'test' } });
      if (error) toast('Não foi possível enviar a notificação de teste');
    }
  }

  // ---------- Settings dialog ----------

  const dlg = $('#settings');
  document.querySelector('[data-action="open-settings"]').addEventListener('click', () => {
    dlg.querySelectorAll('[data-setting]').forEach((inp) => {
      const k = inp.dataset.setting;
      inp.value = k === 'contract' ? fmt(state.settings[k]) : state.settings[k] || '';
    });
    renderSchedule();
    $('#account-box').innerHTML = accountBox();
    renderAlarmBox();
    dlg.showModal();
  });
  dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
  dlg.addEventListener('close', render);

  // Editor do horário padrão por dia da semana
  const openDays = new Set();
  function renderSchedule() {
    const box = $('#schedule-editor');
    const sc = state.settings.schedule;
    box.innerHTML = WEEK_ORDER.map((d) => {
      const sch = sc[d];
      const slots = sch ? SLOTS.map((label, i) => `
        <label class="row"><span>${label}</span><input type="time" data-sched-day="${d}" data-sched-slot="${i}" value="${esc(sch[i])}"></label>`).join('') : '';
      return `<details class="sched" data-day="${d}" ${openDays.has(d) ? 'open' : ''}>
        <summary class="row"><span>${WD_LONG[d]}</span><span class="value">${schedText(sch)}${sch ? ` <span class="dur">${fmt(pairsMinutes(sch))}</span>` : ''}</span></summary>
        <div class="sched-body">
          <label class="row"><span>Dia de trabalho</span><input type="checkbox" class="switch" data-sched-toggle="${d}" ${sch ? 'checked' : ''}></label>
          ${slots}
          ${sch && d === 1 ? '<button type="button" class="row link" data-action="copy-monday">Copiar para terça a sexta</button>' : ''}
        </div>
      </details>`;
    }).join('');
    $('#schedule-total').textContent = `Total semanal: ${fmt(weeklyMinutes())}. Esse horário preenche os dias com um toque e define a jornada esperada de cada dia.`;
  }
  $('#schedule-editor').addEventListener('toggle', (e) => {
    const d = +e.target.dataset.day;
    if (e.target.open) openDays.add(d); else openDays.delete(d);
  }, true);

  dlg.addEventListener('change', (e) => {
    const el = e.target;
    if (el.hasAttribute('data-alarm-enabled')) {
      state.settings.alarms = { slots: [true, true, true, true], ...state.settings.alarms, enabled: el.checked };
      save();
      renderAlarmBox();
      if (el.checked && pushSupported && Notification.permission === 'default') {
        enablePush().then(renderAlarmBox).catch(() => renderAlarmBox());
      }
      return;
    }
    if (el.dataset.alarmSlot != null) {
      const slots = [0, 1, 2, 3].map((i) => state.settings.alarms?.slots?.[i] !== false);
      slots[+el.dataset.alarmSlot] = el.checked;
      state.settings.alarms = { ...state.settings.alarms, slots };
      save();
      return;
    }
    if (el.dataset.schedToggle != null) {
      const d = +el.dataset.schedToggle;
      state.settings.schedule[d] = el.checked ? [...(state.settings.schedule[1] || STD)] : null;
      save(); renderSchedule();
      return;
    }
    if (el.dataset.schedDay != null) {
      const d = +el.dataset.schedDay;
      const sch = state.settings.schedule[d];
      sch[+el.dataset.schedSlot] = el.value;
      save();
      // Atualiza só o resumo, para não tirar o foco do campo que está sendo editado.
      $(`details[data-day="${d}"] summary .value`).innerHTML = `${schedText(sch)} <span class="dur">${fmt(pairsMinutes(sch))}</span>`;
      $('#schedule-total').textContent = `Total semanal: ${fmt(weeklyMinutes())}. Esse horário preenche os dias com um toque e define a jornada esperada de cada dia.`;
      return;
    }
    if (el.dataset.setting) {
      const k = el.dataset.setting;
      if (k === 'contract') {
        const v = parseDur(el.value);
        if (v == null || Number.isNaN(v) || v <= 0) { toast('Use o formato 8h00'); el.value = fmt(state.settings[k]); return; }
        state.settings[k] = v;
        el.value = fmt(v);
      } else {
        state.settings[k] = el.value.trim();
      }
      save();
      return;
    }
    if (el.dataset.action === 'import-json' && el.files[0]) {
      el.files[0].text().then((txt) => {
        const s = JSON.parse(txt);
        if (!s || typeof s !== 'object' || !s.days || !s.months) throw new Error('formato');
        state = { settings: { ...seed().settings, ...s.settings }, opening: s.opening || {}, months: s.months, days: s.days };
        save(); dlg.close(); toast('Backup restaurado');
      }).catch(() => toast('Este arquivo não é um backup do app'));
      el.value = '';
    }
  });

  dlg.addEventListener('click', (e) => {
    const a = e.target.closest('[data-action]');
    if (!a) return;
    if (a.dataset.action === 'sign-out') { dlg.close(); signOut(); return; }
    if (a.dataset.action === 'enable-push') {
      enablePush()
        .then(() => { toast('Notificações ativadas'); renderAlarmBox(); })
        .catch((err) => {
          toast(err.message === 'denied' ? 'Permissão negada. Libere as notificações nos ajustes do navegador.' : 'Não foi possível ativar as notificações');
          renderAlarmBox();
        });
      return;
    }
    if (a.dataset.action === 'test-alarm') { testAlarm(); return; }
    if (a.dataset.action === 'sign-in') {
      cloud.localOnly = false;
      localStorage.removeItem('bh:local-only');
      dlg.close();
      return;
    }
    if (a.dataset.action === 'copy-monday') {
      const mon = state.settings.schedule[1];
      [2, 3, 4, 5].forEach((d) => { state.settings.schedule[d] = [...mon]; });
      save(); renderSchedule(); toast('Horário copiado para terça a sexta');
      return;
    }
    if (a.dataset.action === 'export-json') {
      download(`banco-de-horas-backup-${todayISO()}.json`, JSON.stringify(state, null, 2), 'application/json');
      toast('Backup salvo');
    }
    if (a.dataset.action === 'reset' && confirm(cloud.user ? 'Apagar todos os lançamentos, inclusive da nuvem? Essa ação não pode ser desfeita.' : 'Apagar todos os lançamentos? Essa ação não pode ser desfeita.')) {
      state = { settings: { ...state.settings }, opening: {}, months: {}, days: {} };
      save(); dlg.close(); toast('Dados apagados');
    }
  });

  // Formulário de login
  view.addEventListener('submit', (e) => {
    if (e.target.id !== 'auth-form') return;
    e.preventDefault();
    handleAuth('signin');
  });
  view.addEventListener('click', (e) => {
    const b = e.target.closest('[data-auth]');
    if (b && b.type !== 'submit') handleAuth(b.dataset.auth);
  });

  if (location.search) {
    pendingLink = location.href;
    history.replaceState(null, '', location.pathname);
  }

  render();

  if (swSupported) {
    navigator.serviceWorker.register('sw.js').then((reg) => {
      swReg = reg;
      return navigator.serviceWorker.ready;
    }).then((reg) => { swReg = reg; return refreshPushState(); }).catch((err) => console.warn('Service worker', err));
    navigator.serviceWorker.addEventListener('message', (e) => {
      if (e.data?.type === 'alarm-open') {
        if (sb && !cloud.user && !cloud.localOnly) pendingLink = e.data.url;
        else handleLink(e.data.url);
      }
    });
  }
  setInterval(checkAlarms, 15000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkAlarms(); });
  setTimeout(checkAlarms, 1500);

  if (sb) {
    sb.auth.onAuthStateChange((event, session) => {
      // O callback não deve aguardar chamadas ao Supabase; por isso o setTimeout.
      setTimeout(async () => {
        if (event === 'PASSWORD_RECOVERY') {
          const pwd = prompt('Digite a nova senha (mínimo de 6 caracteres):');
          if (pwd && pwd.length >= 6) {
            const { error } = await sb.auth.updateUser({ password: pwd });
            toast(error ? authError(error) : 'Senha alterada');
          }
        }
        const user = session?.user || null;
        if (user && cloud.user?.id !== user.id) {
          cloud.checking = false;
          await syncOnSignIn(user);
          refreshPushState().catch(() => {});
          checkAlarms();
        } else if (!user && (cloud.user || cloud.checking)) {
          const wasSignedIn = !!cloud.user;
          cloud.checking = false;
          if (wasSignedIn) { resetLocalAfterSignOut(); toast('Você saiu da conta'); }
          render();
        }
      }, 0);
    });
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refreshFromCloud(); });
    window.addEventListener('online', () => { if (cloud.user) pushChanges(); });
    window.addEventListener('beforeunload', (e) => {
      if (cloud.user && (cloud.status === 'syncing' || cloud.busy)) { e.preventDefault(); e.returnValue = ''; }
    });
  }
})();
