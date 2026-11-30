import { useCallback, useEffect, useState } from 'react';
import { api, formatLarge, formatMinor } from './api';
import type { TripBundle, Member, Expense, RecognizedReceipt } from './api';

const TRIP_KEY = 'popolam.tripId';
const CURRENCIES = ['USD', 'USDT', 'RUB', 'EUR', 'IDR', 'RSD', 'TRY', 'AED', 'GBP'];
const today = () => new Date().toISOString().slice(0, 10);

export function App() {
  const [tripId, setTripId] = useState<string | null>(() => localStorage.getItem(TRIP_KEY));
  const [bundle, setBundle] = useState<TripBundle | null>(null);
  const [view, setView] = useState<'home' | 'add' | 'settle'>('home');

  const load = useCallback(async (id: string) => {
    try {
      setBundle(await api.getTrip(id));
    } catch {
      localStorage.removeItem(TRIP_KEY);
      setTripId(null);
      setBundle(null);
    }
  }, []);

  useEffect(() => {
    if (tripId) load(tripId);
  }, [tripId, load]);

  const reload = () => tripId && load(tripId);

  if (!tripId || !bundle) {
    return (
      <div className="screen">
        <Setup
          onCreated={(id) => {
            localStorage.setItem(TRIP_KEY, id);
            setTripId(id);
            setView('home');
          }}
        />
      </div>
    );
  }

  const switchTrip = () => {
    localStorage.removeItem(TRIP_KEY);
    setTripId(null);
    setBundle(null);
    setView('home');
  };

  return (
    <div className="screen">
      {view === 'home' && (
        <Home bundle={bundle} reload={reload} onAdd={() => setView('add')} onSettle={() => setView('settle')} onSwitch={switchTrip} />
      )}
      {view === 'add' && (
        <AddExpense bundle={bundle} onDone={() => { reload(); setView('home'); }} onCancel={() => setView('home')} />
      )}
      {view === 'settle' && <Settlement bundle={bundle} onBack={() => setView('home')} />}
    </div>
  );
}

// ---------- создание поездки ----------
function Setup({ onCreated }: { onCreated: (tripId: string) => void }) {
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
      <header className="top">
        <h1>Новая поездка</h1>
        <p className="sub">Создай поездку и добавь участников</p>
      </header>
      <label className="field">
        <span>Название</span>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Бали, ноябрь" />
      </label>
      <label className="field">
        <span>Валюта итога</span>
        <select value={cur} onChange={(e) => setCur(e.target.value)}>
          {CURRENCIES.map((c) => <option key={c}>{c}</option>)}
        </select>
      </label>
      <button className="primary" disabled={busy || !name.trim()} onClick={create}>Создать поездку</button>
    </>
  );
}

// ---------- главный экран поездки ----------
function Home({ bundle, reload, onAdd, onSettle, onSwitch }: {
  bundle: TripBundle; reload: () => void; onAdd: () => void; onSettle: () => void; onSwitch: () => void;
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
    e.kind === 'single'
      ? e.amount ?? 0
      : (e.items ?? []).reduce((s, i) => s + i.amount, 0) + (e.serviceCharge ?? 0) + (e.tip ?? 0);

  return (
    <>
      <header className="top">
        <h1>{trip.name}</h1>
        <p className="sub">Итог в {trip.baseCurrency} · <button className="linklike" onClick={onSwitch}>другая поездка</button></p>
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
function MemberChips({ members, selected, onToggle }: {
  members: Member[]; selected: Set<string>; onToggle: (id: string) => void;
}) {
  return (
    <div className="chips">
      {members.map((m) => (
        <button key={m.id} type="button" className={'chip' + (selected.has(m.id) ? ' on' : '')} onClick={() => onToggle(m.id)}>
          {m.name}
        </button>
      ))}
    </div>
  );
}

// ---------- добавление траты ----------
function AddExpense({ bundle, onDone, onCancel }: { bundle: TripBundle; onDone: () => void; onCancel: () => void; }) {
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

// курс-поле (показываем только если валюта траты отличается от валюты поездки)
function RateField({ currency, base, rate, setRate }: { currency: string; base: string; rate: number; setRate: (n: number) => void; }) {
  if (currency === base) return null;
  return (
    <label className="field">
      <span>Курс: 1 {currency} = ? {base}</span>
      <input type="number" step="any" value={rate} onChange={(e) => setRate(Number(e.target.value) || 0)} />
    </label>
  );
}

function PhotoExpense({ trip, members, onDone, onCancel }: { trip: TripBundle['trip']; members: Member[]; onDone: () => void; onCancel: () => void; }) {
  const [status, setStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [error, setError] = useState('');
  const [rec, setRec] = useState<RecognizedReceipt | null>(null);
  const [owners, setOwners] = useState<Set<string>[]>([]); // владельцы по каждой позиции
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

  const toggle = (itemIdx: number, memberId: string) => {
    setOwners((prev) => prev.map((s, i) => {
      if (i !== itemIdx) return s;
      const n = new Set(s);
      n.has(memberId) ? n.delete(memberId) : n.add(memberId);
      return n;
    }));
  };

  const save = async () => {
    if (!rec) return;
    setSaving(true);
    try {
      await api.addExpense(trip.id, {
        kind: 'itemized',
        title: 'Чек',
        currency,
        date,
        rate: currency === trip.baseCurrency ? 1 : rate,
        payerId,
        items: rec.items.map((it, i) => ({ name: it.name, amount: it.amount, ownerIds: [...owners[i]] })),
        serviceCharge: rec.serviceCharge,
        tip: rec.tip,
      });
      onDone();
    } finally {
      setSaving(false);
    }
  };

  if (status === 'idle' || status === 'loading' || status === 'error') {
    return (
      <>
        <header className="top"><h1>Чек по фото</h1></header>
        <label className="shoot">
          <input type="file" accept="image/*" capture="environment" multiple hidden onChange={(e) => onPick(e.target.files)} />
          {status === 'loading' ? <span className="spinner" /> : <><span className="cam">📷</span><span>Выбрать фото чека</span></>}
        </label>
        {status === 'error' && <div className="banner error">{error}</div>}
        <div className="actions"><button className="link" onClick={onCancel}>Назад</button></div>
      </>
    );
  }

  // status === 'ready'
  return (
    <>
      <header className="top"><h1>Разложить по людям</h1><p className="sub">Отметь, кто что ел</p></header>
      {rec!.needsReview && <div className="banner warn">Проверь суммы — распознавание не до конца уверено.</div>}

      <label className="field">
        <span>Кто платил</span>
        <select value={payerId} onChange={(e) => setPayerId(e.target.value)}>
          {members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
        </select>
      </label>
      <RateField currency={currency} base={trip.baseCurrency} rate={rate} setRate={setRate} />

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

function ManualExpense({ trip, members, onDone, onCancel }: { trip: TripBundle['trip']; members: Member[]; onDone: () => void; onCancel: () => void; }) {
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
        <label className="field"><span>Сумма</span><input type="number" step="any" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0" /></label>
        <label className="field"><span>Валюта</span><select value={currency} onChange={(e) => setCurrency(e.target.value)}>{CURRENCIES.map((c) => <option key={c}>{c}</option>)}</select></label>
      </div>
      <RateField currency={currency} base={trip.baseCurrency} rate={rate} setRate={setRate} />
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
function Settlement({ bundle, onBack }: { bundle: TripBundle; onBack: () => void; }) {
  const { settlement, members } = bundle;
  const cur = settlement.baseCurrency;
  const nameOf = (id: string) => members.find((m) => m.id === id)?.name ?? '?';
  return (
    <>
      <header className="top"><h1>Кто кому должен</h1><p className="sub">Итог в {cur}</p></header>

      <section className="block">
        <h2>Балансы</h2>
        <ul className="bal-list">
          {settlement.balances.map((b) => (
            <li key={b.memberId} className="bal-row">
              <span>{nameOf(b.memberId)}</span>
              <span className={'bal ' + (b.balanceMinor > 0 ? 'plus' : b.balanceMinor < 0 ? 'minus' : '')}>
                {b.balanceMinor > 0 ? '+' : ''}{formatMinor(b.balanceMinor, cur)}
              </span>
            </li>
          ))}
        </ul>
        <p className="muted small">«+» — участнику должны, «−» — должен он.</p>
      </section>

      <section className="block">
        <h2>Переводы · {settlement.transfers.length}</h2>
        {settlement.transfers.length === 0 && <p className="muted">Все в расчёте 🎉</p>}
        <ul className="tr-list">
          {settlement.transfers.map((t, i) => (
            <li key={i} className="tr-row">
              <span>{nameOf(t.fromId)} <span className="arrow">→</span> {nameOf(t.toId)}</span>
              <span className="tr-amt">{formatMinor(t.amountMinor, cur)}</span>
            </li>
          ))}
        </ul>
      </section>

      <div className="actions"><button className="secondary" onClick={onBack}>Назад к поездке</button></div>
    </>
  );
}
