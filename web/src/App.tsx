import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { api, formatLarge, formatMinor } from './api';
import type { Trip, TripBundle, Member, Expense, RecognizedReceipt } from './api';
import { tg, inTelegram, tgStartParam, shareTripInvite } from './tg';

const TRIP_KEY = 'popolam.tripId';
const CURRENCIES = ['USD', 'USDT', 'RUB', 'EUR', 'IDR', 'RSD', 'TRY', 'AED', 'GBP'];
const today = () => new Date().toISOString().slice(0, 10);
const fmtRate = (r: number) => (r >= 0.01 ? Number(r.toPrecision(4)).toString() : Number(r.toPrecision(2)).toString());

export function App() {
  const [tripId, setTripId] = useState<string | null>(() => localStorage.getItem(TRIP_KEY));
  const [bundle, setBundle] = useState<TripBundle | null>(null);
  const [view, setView] = useState<'loading' | 'trips' | 'setup' | 'home' | 'add' | 'settle'>('loading');

  // Обновить данные поездки БЕЗ смены экрана (после правок — трата, перевод…).
  const reload = useCallback(async () => {
    if (!tripId) return;
    try {
      setBundle(await api.getTrip(tripId));
    } catch {
      localStorage.removeItem(TRIP_KEY);
      setBundle(null);
      setTripId(null);
    }
  }, [tripId]);

  // Старт в Telegram: сообщаем SDK, что готовы, разворачиваем окно и ловим ссылку-приглашение
  // (t.me/bot?startapp=<tripId>) — она открывает сразу нужную поездку.
  useEffect(() => {
    const w = tg();
    w?.ready();
    w?.expand();
    const sp = tgStartParam();
    if (sp) { localStorage.setItem(TRIP_KEY, sp); setTripId(sp); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Открытие поездки → (в Telegram) вступаем как свой аккаунт, затем грузим и показываем главный.
  useEffect(() => {
    if (!tripId) { setView('trips'); return; }
    let active = true;
    (async () => {
      if (inTelegram()) { try { await api.joinTrip(tripId); } catch { /* нет токена/не в Telegram — ок, добавятся именем */ } }
      try {
        const b = await api.getTrip(tripId);
        if (active) { setBundle(b); setView('home'); }
      } catch {
        localStorage.removeItem(TRIP_KEY); setBundle(null); setTripId(null);
      }
    })();
    return () => { active = false; };
  }, [tripId]);
  const openTrip = (id: string) => {
    localStorage.setItem(TRIP_KEY, id);
    setTripId(id);
  };

  let body: ReactNode = null;
  if (view === 'loading') body = <p className="muted center" style={{ marginTop: 40 }}>Загружаю…</p>;
  else if (view === 'trips') body = <TripList onOpen={openTrip} onCreate={() => setView('setup')} />;
  else if (view === 'setup') body = <Setup onCreated={openTrip} onCancel={() => setView('trips')} />;
  else if (bundle && view === 'home')
    body = <Home bundle={bundle} reload={reload} onAdd={() => setView('add')} onSettle={() => setView('settle')} onTrips={() => setView('trips')} />;
  else if (bundle && view === 'add')
    body = <AddExpense bundle={bundle} onDone={() => { reload(); setView('home'); }} onCancel={() => setView('home')} />;
  else if (bundle && view === 'settle')
    body = <Settlement bundle={bundle} reload={reload} onBack={() => setView('home')} />;

  return <div className="screen">{body}</div>;
}

// ---------- список поездок ----------
function TripList({ onOpen, onCreate }: { onOpen: (id: string) => void; onCreate: () => void }) {
  const [trips, setTrips] = useState<Trip[] | null>(null);
  useEffect(() => { api.listTrips().then(setTrips).catch(() => setTrips([])); }, []);
  return (
    <>
      <header className="top">
        <h1>Мои поездки</h1>
        <p className="sub">Хранятся на этом устройстве</p>
      </header>
      {trips === null && <p className="muted small">Загружаю…</p>}
      {trips && trips.length === 0 && <p className="muted small">Поездок пока нет — создай первую.</p>}
      <ul className="trip-list">
        {trips?.map((t) => (
          <li key={t.id}>
            <button className="trip-card" onClick={() => onOpen(t.id)}>
              <span className="trip-name">{t.name}</span>
              <span className="muted small">{t.baseCurrency}</span>
            </button>
          </li>
        ))}
      </ul>
      <div className="actions"><button className="primary" onClick={onCreate}>+ Новая поездка</button></div>
    </>
  );
}

// ---------- создание поездки ----------
function Setup({ onCreated, onCancel }: { onCreated: (id: string) => void; onCancel: () => void }) {
  const [name, setName] = useState('');
  const [cur, setCur] = useState('USD');
  const [busy, setBusy] = useState(false);
  const create = async () => {
    if (!name.trim()) return;
    setBusy(true);
    try {
      const t = await api.createTrip(name.trim(), cur);
      onCreated(t.id);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <header className="top"><h1>Новая поездка</h1><p className="sub">Создай поездку и добавь участников</p></header>
      <label className="field"><span>Название</span><input value={name} onChange={(e) => setName(e.target.value)} placeholder="Бали, ноябрь" /></label>
      <label className="field"><span>Валюта итога</span><select value={cur} onChange={(e) => setCur(e.target.value)}>{CURRENCIES.map((c) => <option key={c}>{c}</option>)}</select></label>
      <div className="actions">
        <button className="primary" disabled={busy || !name.trim()} onClick={create}>Создать поездку</button>
        <button className="link" onClick={onCancel}>Назад к поездкам</button>
      </div>
    </>
  );
}

// ---------- главный экран поездки ----------
function Home({ bundle, reload, onAdd, onSettle, onTrips }: {
  bundle: TripBundle; reload: () => void; onAdd: () => void; onSettle: () => void; onTrips: () => void;
}) {
  const { trip, members, expenses } = bundle;
  const [newName, setNewName] = useState('');
  const nameOf = (id: string) => members.find((m) => m.id === id)?.name ?? '?';
  const addMember = async () => {
    if (!newName.trim()) return;
    await api.addMember(trip.id, newName.trim());
    setNewName('');
    reload();
  };
  const expenseTotal = (e: Expense) =>
    e.kind === 'single' ? e.amount ?? 0 : (e.items ?? []).reduce((s, i) => s + i.amount, 0) + (e.serviceCharge ?? 0) + (e.tip ?? 0);

  return (
    <>
      <header className="top">
        <h1>{trip.name}</h1>
        <p className="sub">Итог в {trip.baseCurrency} · <button className="linklike" onClick={onTrips}>другая поездка</button></p>
      </header>

      <section className="block">
        <h2>Участники · {members.length}</h2>
        <div className="members">
          {members.map((m) => <span key={m.id} className="member-pill">{m.name}</span>)}
          {members.length === 0 && <span className="muted small">Добавь людей ниже</span>}
        </div>
        <div className="row-add">
          <input value={newName} placeholder="Имя участника" onChange={(e) => setNewName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && addMember()} />
          <button onClick={addMember} disabled={!newName.trim()}>Добавить</button>
        </div>
        {inTelegram() && (
          <button className="invite-btn" onClick={() => shareTripInvite(trip.id, trip.name)}>
            🔗 Пригласить из Telegram
          </button>
        )}
      </section>

      <section className="block">
        <h2>Траты · {expenses.length}</h2>
        {expenses.length === 0 && <p className="muted small">Пока пусто. Добавь первую трату.</p>}
        <ul className="exp-list">
          {expenses.map((e) => (
            <li key={e.id} className="exp-row">
              <div>
                <div className="exp-title">{e.title || (e.kind === 'single' ? 'Трата' : 'Чек по позициям')}</div>
                <div className="muted small">платил {nameOf(e.payerId)} · {e.date}</div>
              </div>
              <div className="exp-amt">{formatLarge(expenseTotal(e), e.currency)}</div>
            </li>
          ))}
        </ul>
      </section>

      <div className="actions">
        <button className="primary" onClick={onAdd} disabled={members.length < 1}>+ Добавить трату</button>
        <button className="secondary" onClick={onSettle} disabled={members.length < 2 || expenses.length === 0}>Разложить по людям</button>
      </div>
      {members.length < 2 && <p className="muted small center">Для расчёта нужно минимум 2 участника.</p>}
    </>
  );
}

// ---------- чипсы выбора участников ----------
function MemberChips({ members, selected, onToggle }: { members: Member[]; selected: Set<string>; onToggle: (id: string) => void }) {
  return (
    <div className="chips">
      {members.map((m) => (
        <button key={m.id} type="button" className={'chip' + (selected.has(m.id) ? ' on' : '')} onClick={() => onToggle(m.id)}>{m.name}</button>
      ))}
    </div>
  );
}

// ---------- авто-курс ----------
function RateControl({ currency, base, date, rate, setRate }: { currency: string; base: string; date: string; rate: number; setRate: (n: number) => void }) {
  const [status, setStatus] = useState<'idle' | 'loading' | 'auto' | 'failed'>('idle');
  const [manual, setManual] = useState(false);

  useEffect(() => {
    if (currency === base) return;
    let cancelled = false;
    setStatus('loading');
    setManual(false);
    api.getRate(currency, base, date)
      .then((r) => { if (!cancelled) { setRate(r); setStatus('auto'); } })
      .catch(() => { if (!cancelled) { setStatus('failed'); setManual(true); } });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currency, base, date]);

  if (currency === base) return null;

  return (
    <div className="field">
      {status === 'loading' && <span className="muted small">Узнаю курс {currency}…</span>}
      {status === 'auto' && !manual && (
        <div className="rate-info">
          <span className="small">Курс на {date}: 1 {currency} ≈ {fmtRate(rate)} {base}</span>
          <button className="linklike small" onClick={() => setManual(true)}>поправить</button>
        </div>
      )}
      {(manual || status === 'failed') && (
        <>
          <span className="small muted">{status === 'failed' ? `Не удалось узнать курс — впиши вручную: 1 ${currency} = ? ${base}` : `Курс вручную: 1 ${currency} = ? ${base}`}</span>
          <input inputMode="decimal" value={rate} onChange={(e) => setRate(Number(e.target.value) || 0)} />
        </>
      )}
    </div>
  );
}

// ---------- добавление траты ----------
function AddExpense({ bundle, onDone, onCancel }: { bundle: TripBundle; onDone: () => void; onCancel: () => void }) {
  const { trip, members } = bundle;
  const [mode, setMode] = useState<'choose' | 'photo' | 'manual'>('choose');

  if (mode === 'choose') {
    return (
      <>
        <header className="top"><h1>Новая трата</h1></header>
        <button className="big-choice" onClick={() => setMode('photo')}>
          <span className="emoji">📷</span><span>Сфотографировать чек</span>
          <span className="hint">ИИ достанет позиции, разложишь по людям</span>
        </button>
        <button className="big-choice" onClick={() => setMode('manual')}>
          <span className="emoji">✍️</span><span>Записать вручную</span>
          <span className="hint">одна сумма: такси, перевод, покупка</span>
        </button>
        <div className="actions"><button className="link" onClick={onCancel}>Отмена</button></div>
      </>
    );
  }

  return mode === 'photo'
    ? <PhotoExpense trip={trip} members={members} onDone={onDone} onCancel={() => setMode('choose')} />
    : <ManualExpense trip={trip} members={members} onDone={onDone} onCancel={() => setMode('choose')} />;
}

function PhotoExpense({ trip, members, onDone, onCancel }: { trip: Trip; members: Member[]; onDone: () => void; onCancel: () => void }) {
  const [status, setStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [error, setError] = useState('');
  const [rec, setRec] = useState<RecognizedReceipt | null>(null);
  const [owners, setOwners] = useState<Set<string>[]>([]);
  const [payerId, setPayerId] = useState(members[0]?.id ?? '');
  const [rate, setRate] = useState(1);
  const [date, setDate] = useState(today());
  const [saving, setSaving] = useState(false);
  const currency = rec?.currency || trip.baseCurrency;

  const onPick = async (files: FileList | null) => {
    if (!files?.length) return;
    setStatus('loading'); setError('');
    try {
      const r = await api.recognize(Array.from(files));
      setRec(r);
      setOwners(r.items.map(() => new Set<string>()));
      setDate(r.date || today());
      setStatus('ready');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось распознать');
      setStatus('error');
    }
  };

  const toggle = (idx: number, mid: string) =>
    setOwners((prev) => prev.map((s, i) => {
      if (i !== idx) return s;
      const n = new Set(s);
      n.has(mid) ? n.delete(mid) : n.add(mid);
      return n;
    }));

  const save = async () => {
    if (!rec) return;
    setSaving(true);
    try {
      await api.addExpense(trip.id, {
        kind: 'itemized', title: 'Чек', currency, date,
        rate: currency === trip.baseCurrency ? 1 : rate,
        payerId,
        items: rec.items.map((it, i) => ({ name: it.name, amount: it.amount, ownerIds: [...owners[i]] })),
        serviceCharge: rec.serviceCharge, tip: rec.tip,
      });
      onDone();
    } finally {
      setSaving(false);
    }
  };

  if (status !== 'ready') {
    return (
      <>
        <header className="top"><h1>Чек по фото</h1></header>
        <label className="shoot">
          <input type="file" accept="image/*" multiple hidden onChange={(e) => onPick(e.target.files)} />
          {status === 'loading' ? <span className="spinner" /> : <><span className="cam">📷</span><span>Выбрать фото чека</span></>}
        </label>
        {status === 'error' && <div className="banner error">{error}</div>}
        <div className="actions"><button className="link" onClick={onCancel}>Назад</button></div>
      </>
    );
  }

  return (
    <>
      <header className="top"><h1>Разложить по людям</h1><p className="sub">Отметь, кто что ел</p></header>
      {rec!.needsReview && <div className="banner warn">Проверь суммы — распознавание не до конца уверено.</div>}

      <label className="field"><span>Кто платил</span>
        <select value={payerId} onChange={(e) => setPayerId(e.target.value)}>{members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select>
      </label>
      <RateControl currency={currency} base={trip.baseCurrency} date={date} rate={rate} setRate={setRate} />

      <ul className="assign-list">
        {rec!.items.map((it, i) => (
          <li key={i} className="assign-item">
            <div className="assign-head">
              <span className="name">{it.name}{it.quantity > 1 && <span className="qty">×{it.quantity}</span>}</span>
              <span className="amt">{formatLarge(it.amount, currency)}</span>
            </div>
            <MemberChips members={members} selected={owners[i]} onToggle={(mid) => toggle(i, mid)} />
            {owners[i].size === 0 && <div className="muted small">не отмечено — поделится между всеми участниками чека</div>}
          </li>
        ))}
      </ul>

      {(rec!.serviceCharge > 0 || rec!.tip > 0) && (
        <p className="muted small">Сервис/чаевые ({formatLarge(rec!.serviceCharge + rec!.tip, currency)}) делятся поровну между участниками чека.</p>
      )}

      <div className="actions">
        <button className="primary" onClick={save} disabled={saving || !payerId}>Сохранить трату</button>
        <button className="link" onClick={onCancel}>Назад</button>
      </div>
    </>
  );
}

function ManualExpense({ trip, members, onDone, onCancel }: { trip: Trip; members: Member[]; onDone: () => void; onCancel: () => void }) {
  const [title, setTitle] = useState('');
  const [amount, setAmount] = useState('');
  const [currency, setCurrency] = useState(trip.baseCurrency);
  const [rate, setRate] = useState(1);
  const [payerId, setPayerId] = useState(members[0]?.id ?? '');
  const [date, setDate] = useState(today());
  const [among, setAmong] = useState<Set<string>>(new Set(members.map((m) => m.id)));
  const [saving, setSaving] = useState(false);
  const toggle = (id: string) => setAmong((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });

  const save = async () => {
    const amt = Number(amount);
    if (!amt || among.size === 0 || !payerId) return;
    setSaving(true);
    try {
      await api.addExpense(trip.id, {
        kind: 'single', title: title.trim() || null, currency, date,
        rate: currency === trip.baseCurrency ? 1 : rate,
        payerId, amount: amt, splitAmong: [...among],
      });
      onDone();
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <header className="top"><h1>Трата вручную</h1></header>
      <label className="field"><span>Название (необязательно)</span><input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Такси в аэропорт" /></label>
      <div className="field-row">
        <label className="field"><span>Сумма</span><input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0" /></label>
        <label className="field"><span>Валюта</span><select value={currency} onChange={(e) => setCurrency(e.target.value)}>{CURRENCIES.map((c) => <option key={c}>{c}</option>)}</select></label>
      </div>
      <RateControl currency={currency} base={trip.baseCurrency} date={date} rate={rate} setRate={setRate} />
      <label className="field"><span>Кто платил</span><select value={payerId} onChange={(e) => setPayerId(e.target.value)}>{members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></label>
      <label className="field"><span>Дата</span><input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
      <div className="field"><span>На кого делим</span><MemberChips members={members} selected={among} onToggle={toggle} /></div>
      <div className="actions">
        <button className="primary" onClick={save} disabled={saving || !Number(amount) || among.size === 0}>Сохранить трату</button>
        <button className="link" onClick={onCancel}>Назад</button>
      </div>
    </>
  );
}

// ---------- итог ----------
function Settlement({ bundle, reload, onBack }: { bundle: TripBundle; reload: () => void; onBack: () => void }) {
  const { settlement, members, progress, trip, transfers } = bundle;
  const base = settlement.baseCurrency;
  const nameOf = (id: string) => members.find((m) => m.id === id)?.name ?? '?';

  // Валюта отображения: у каждого своя на своём телефоне (помним выбор). Учёт внутри — в валюте поездки.
  const [viewCur, setViewCur] = useState<string>(() => {
    const saved = localStorage.getItem('popolam.viewCur');
    return saved && CURRENCIES.includes(saved) ? saved : base;
  });
  const pickCur = (c: string) => { setViewCur(c); localStorage.setItem('popolam.viewCur', c); };
  const [viewRate, setViewRate] = useState(1); // сколько viewCur за 1 base
  const [rateNote, setRateNote] = useState<'' | 'loading' | 'failed'>('');
  useEffect(() => {
    if (viewCur === base) { setViewRate(1); setRateNote(''); return; }
    let cancelled = false;
    setRateNote('loading');
    api.getRate(base, viewCur, today())
      .then((r) => { if (!cancelled) { setViewRate(r); setRateNote(''); } })
      .catch(() => { if (!cancelled) { setRateNote('failed'); setViewCur(base); setViewRate(1); } });
    return () => { cancelled = true; };
  }, [viewCur, base]);
  const fmtV = (baseMinor: number) => formatMinor(Math.round(baseMinor * viewRate), viewCur);

  const suggested = settlement.transfers;
  const pct = progress.grossOwedMinor > 0
    ? Math.max(0, Math.min(100, Math.round(((progress.grossOwedMinor - progress.remainingOwedMinor) / progress.grossOwedMinor) * 100)))
    : 100;

  const recordBase = (fromId: string, toId: string, baseMinor: number) =>
    api.addTransfer(trip.id, fromId, toId, baseMinor, true).then(reload);
  const undo = (id: string) => api.deleteTransfer(id).then(reload);
  // «Закрыть» у кредитора: записать все переводы, идущие к нему, как сделанные.
  const closeCreditor = async (memberId: string) => {
    for (const t of suggested.filter((x) => x.toId === memberId)) {
      await api.addTransfer(trip.id, t.fromId, t.toId, t.amountMinor, true);
    }
    reload();
  };

  return (
    <>
      <header className="top"><h1>Итог</h1><p className="sub">долги считаются в {base}</p></header>

      <div className="view-cur">
        <span className="muted small">Показывать суммы в</span>
        <select value={viewCur} onChange={(e) => pickCur(e.target.value)}>{CURRENCIES.map((c) => <option key={c}>{c}</option>)}</select>
        {rateNote === 'loading' && <span className="muted small">курс…</span>}
        {rateNote === 'failed' && <span className="muted small">курс не нашёлся</span>}
      </div>

      <section className="block">
        <div className="progress-head">
          <span>{suggested.length === 0 ? 'Все долги закрыты 🎉' : `Погашено ${pct}%`}</span>
          {suggested.length > 0 && <span className="muted small">осталось переводов: {suggested.length}</span>}
        </div>
        <div className="progress-bar"><div className="progress-fill" style={{ width: `${pct}%` }} /></div>
      </section>

      <section className="block">
        <h2>Кто кому переводит</h2>
        {suggested.length === 0 && <p className="muted small">Ничего переводить не нужно.</p>}
        <ul className="tr-list2">
          {suggested.map((t) => (
            <SuggestedRow key={`${t.fromId}-${t.toId}`} fromName={nameOf(t.fromId)} toName={nameOf(t.toId)}
              amountMinor={t.amountMinor} fmtV={fmtV} viewCur={viewCur} viewRate={viewRate}
              onFull={() => recordBase(t.fromId, t.toId, t.amountMinor)}
              onPartialBase={(baseMinor) => recordBase(t.fromId, t.toId, baseMinor)} />
          ))}
        </ul>
      </section>

      {transfers.length > 0 && (
        <section className="block">
          <h2>Уже перевели</h2>
          <ul className="done-list">
            {transfers.map((t) => (
              <li key={t.id} className="done-row">
                <span><span className="done-check">✓</span> {nameOf(t.fromId)} → {nameOf(t.toId)}</span>
                <span className="done-right">{fmtV(t.amountMinor)} <button className="linklike small" onClick={() => undo(t.id)}>отменить</button></span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="block">
        <h2>Итоги по людям</h2>
        <ul className="bal-list">
          {settlement.balances.map((b) => (
            <li key={b.memberId} className="bal-row">
              <span>{nameOf(b.memberId)}</span>
              {b.balanceMinor === 0 ? (
                <span className="muted small">в расчёте</span>
              ) : b.balanceMinor > 0 ? (
                <span className="bal-right">
                  <span className="bal plus">ему должны {fmtV(b.balanceMinor)}</span>
                  <button className="linklike small" onClick={() => closeCreditor(b.memberId)}>закрыть</button>
                </span>
              ) : (
                <span className="bal minus">должен {fmtV(-b.balanceMinor)}</span>
              )}
            </li>
          ))}
        </ul>
        <p className="muted small">«Закрыть» — отметить, что человеку всё вернули (остаток обнулится, копейки догонять не надо).</p>
      </section>

      <div className="actions"><button className="secondary" onClick={onBack}>Назад к поездке</button></div>
    </>
  );
}

function SuggestedRow({ fromName, toName, amountMinor, fmtV, viewCur, viewRate, onFull, onPartialBase }: {
  fromName: string; toName: string; amountMinor: number; fmtV: (m: number) => string;
  viewCur: string; viewRate: number; onFull: () => void; onPartialBase: (baseMinor: number) => void;
}) {
  const [open, setOpen] = useState(false);
  const [amt, setAmt] = useState('');
  const partialBase = () => Math.round((Number(amt) / (viewRate || 1)) * 100); // введено в viewCur → в минор базовой
  return (
    <li className="tr-row2">
      <div className="tr-main">
        <span>{fromName} <span className="arrow">→</span> {toName}</span>
        <span className="tr-amt">{fmtV(amountMinor)}</span>
      </div>
      {!open ? (
        <button className="mark-btn" onClick={() => setOpen(true)}>Отметить перевод</button>
      ) : (
        <div className="mark-box">
          <button className="chip on" onClick={() => { onFull(); setOpen(false); setAmt(''); }}>Перевёл полностью</button>
          <div className="partial">
            <input inputMode="decimal" placeholder={`часть, ${viewCur}`} value={amt} onChange={(e) => setAmt(e.target.value)} />
            <button disabled={!Number(amt)} onClick={() => { onPartialBase(partialBase()); setOpen(false); setAmt(''); }}>Ок</button>
          </div>
          <button className="linklike small" onClick={() => { setOpen(false); setAmt(''); }}>скрыть</button>
        </div>
      )}
    </li>
  );
}
