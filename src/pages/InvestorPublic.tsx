import { useEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
import { supabase, fmt } from '../lib/supabase';
import { DEFAULT_RULES, resolveSchedule, weekRange, ymd } from '../lib/calc';
import type { DebtView } from '../components/DebtCard';

const DAY_NAMES = ['อา', 'จ', 'อ', 'พ', 'พฤ', 'ศ', 'ส'];
const DAY_FULL = ['วันอาทิตย์', 'วันจันทร์', 'วันอังคาร', 'วันพุธ', 'วันพฤหัสบดี', 'วันศุกร์', 'วันเสาร์'];
const THAI_MONTHS = [
  'มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน',
  'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม',
];
const THAI_MONTHS_SHORT = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];

function formatThaiDateShort(ymdStr: string) {
  const [y, m, d] = ymdStr.split('-').map(Number);
  return `${d} ${THAI_MONTHS_SHORT[m - 1]} ${y + 543}`;
}

function formatThaiDateFull(ymdStr: string) {
  const [y, m, d] = ymdStr.split('-').map(Number);
  const wd = new Date(y, m - 1, d).getDay();
  return `${DAY_FULL[wd]}ที่ ${d} ${THAI_MONTHS_SHORT[m - 1]} ${y + 543}`;
}

function formatThaiMonthYear(ym: string) {
  const [y, m] = ym.split('-').map(Number);
  return `${THAI_MONTHS[m - 1]} ${y + 543}`;
}

interface View {
  rules?: { thresholdPct: number; splitRatio: number };
  holidays?: { date: string; name: string }[];
  investor: { name: string; invested_amount: number; interest_share_pct: number };
  debts: DebtView[];
  transfers?: { id: string; debtor_name: string; amount: number; to_investor_name: string; transferred_at: string }[];
}

export default function InvestorPublic() {
  const { token } = useParams();
  const [v, setV] = useState<View | null>(null);
  const [err, setErr] = useState('');
  const [tab, setTab] = useState<'week' | 'debts' | 'month'>('week');
  const [modalWeekKey, setModalWeekKey] = useState('');
  const [modalDebtId, setModalDebtId] = useState('');

  // Filters for Weekly tab
  const [weekDebtFilter, setWeekDebtFilter] = useState('all');
  const [weekMonthFilter, setWeekMonthFilter] = useState('all');
  const [weekStatusFilter, setWeekStatusFilter] = useState<'all' | 'complete' | 'short' | 'event'>('all');

  // Filters for Debts / Per-investment tab
  const [debtSearch, setDebtSearch] = useState('');
  const [debtPctFilter, setDebtPctFilter] = useState<'all' | 'gte100' | 'lt100'>('all');
  const [debtPrincipalFilter, setDebtPrincipalFilter] = useState<'all' | 'returned' | 'none' | 'closed'>('all');

  useEffect(() => {
    supabase.rpc('investor_view', { p_token: token }).then(({ data, error }) => {
      if (error || !data) setErr('ไม่พบข้อมูล / ลิงก์ไม่ถูกต้อง'); else setV(data as View);
    });
  }, [token]);

  const summary = useMemo(() => {
    if (!v) return null;
    const rules = {
      thresholdPct: Number(v.rules?.thresholdPct ?? DEFAULT_RULES.thresholdPct),
      splitRatio: Number(v.rules?.splitRatio ?? DEFAULT_RULES.splitRatio),
    };
    const share = Number(v.investor.interest_share_pct) / 100;
    const todayStr = ymd(new Date());
    const [curWeekStart, curWeekEnd] = weekRange();
    const curMonth = ymd(new Date()).slice(0, 7);
    const holidayMap = new Map((v.holidays ?? []).map((h) => [h.date, h.name || 'วันหยุด']));

    let totalInterest = 0;
    let totalPrincipalReturned = 0;
    let totalPrincipalRemaining = 0;
    let weekInterest = 0;
    let monthInterest = 0;

    const byMonth = new Map<string, { ym: string; label: string; paid: number; principal: number; interest: number; events: string[] }>();

    const debtSummaries = v.debts.map((d) => {
      const principal = Number(d.principal);
      const daily = Number(d.daily_interest ?? 0);
      const rows = resolveSchedule(
        principal,
        d.payments.map((p) => ({
          pay_date: p.pay_date,
          amount_paid: Number(p.amount_paid),
          principal_part: p.principal_part !== undefined ? Number(p.principal_part) : undefined,
          interest_part: p.interest_part !== undefined ? Number(p.interest_part) : undefined,
        })),
        rules,
      );
      const last = rows[rows.length - 1];
      const remaining = last ? last.principal_after : principal;
      const principalReturned = Math.max(0, principal - remaining);
      const interest = (last ? last.cum_interest : 0) * share;
      const interestPct = principal > 0 ? (interest / principal) * 100 : 0;

      totalPrincipalReturned += principalReturned;
      totalPrincipalRemaining += remaining;

      for (const r of rows) {
        const invInterest = r.interest_part * share;
        totalInterest += invInterest;
        if (r.pay_date >= curWeekStart && r.pay_date <= curWeekEnd) weekInterest += invInterest;
        if (r.pay_date.startsWith(curMonth)) monthInterest += invInterest;

        const mk = r.pay_date.slice(0, 7);
        const m = byMonth.get(mk) ?? { ym: mk, label: formatThaiMonthYear(mk), paid: 0, principal: 0, interest: 0, events: [] };
        m.paid += r.amount_paid;
        m.principal += r.principal_part;
        m.interest += invInterest;
        byMonth.set(mk, m);
      }

      for (const s of d.skips ?? []) {
        const mk = s.pay_date.slice(0, 7);
        const m = byMonth.get(mk) ?? { ym: mk, label: formatThaiMonthYear(mk), paid: 0, principal: 0, interest: 0, events: [] };
        const txt = `${formatThaiDateShort(s.pay_date)}: ${s.reason} (${d.debtor_name})`;
        if (!m.events.includes(txt)) m.events.push(txt);
        byMonth.set(mk, m);
      }

      return {
        ...d,
        principal,
        daily_interest: daily,
        rows,
        remaining,
        principalReturned,
        interest,
        interestPct,
        isOver100: interestPct >= 100,
      };
    });

    // Build weekly data scoped to either all debts or a single selected debt
    const scopedDebts = weekDebtFilter === 'all'
      ? debtSummaries
      : debtSummaries.filter((d) => d.id === weekDebtFilter);

    const startDates = scopedDebts.map((d) => d.start_date).filter((x): x is string => !!x).sort();
    const earliestStart = startDates[0] ?? '';

    const weekKeys = new Set<string>([curWeekStart]);
    for (const d of scopedDebts) {
      if (d.start_date) {
        const [sy, sm, sd] = d.start_date.split('-').map(Number);
        let ws = weekRange(new Date(sy, sm - 1, sd))[0];
        let guard = 0;
        while (ws <= curWeekStart && guard < 104) {
          weekKeys.add(ws);
          const [wy, wm, wd] = ws.split('-').map(Number);
          ws = ymd(new Date(wy, wm - 1, wd + 7));
          guard++;
        }
      }
      for (const r of d.rows) {
        const [py, pm, pd] = r.pay_date.split('-').map(Number);
        weekKeys.add(weekRange(new Date(py, pm - 1, pd))[0]);
      }
      for (const s of d.skips ?? []) {
        const [sy, sm, sd] = s.pay_date.split('-').map(Number);
        weekKeys.add(weekRange(new Date(sy, sm - 1, sd))[0]);
      }
    }

    const weeks = [...weekKeys].sort((a, b) => b.localeCompare(a)).map((ws) => {
      const [y, m, d] = ws.split('-').map(Number);
      const we = ymd(new Date(y, m - 1, d + 6));
      const thu = new Date(y, m - 1, d + 3);
      const monthKey = `${thu.getFullYear()}-${String(thu.getMonth() + 1).padStart(2, '0')}`;
      const weekNum = Math.ceil(thu.getDate() / 7);
      const monthLabel = formatThaiMonthYear(monthKey);

      let expected = 0;
      let paid = 0;
      let principal = 0;
      let interest = 0;
      let scheduledDays = 0;
      let collectedDays = 0;
      const notes: string[] = [];
      const newInvestments: { name: string; daily: number }[] = [];

      const byDebt = new Map<string, { id: string; name: string; expected: number; interest: number; principal: number; paid: number }>();
      for (const debt of scopedDebts) {
        byDebt.set(debt.id, { id: debt.id, name: debt.debtor_name, expected: 0, interest: 0, principal: 0, paid: 0 });
        if (debt.start_date && debt.start_date >= ws && debt.start_date <= we && debt.start_date > earliestStart) {
          newInvestments.push({ name: debt.debtor_name, daily: debt.daily_interest * share });
        }
      }

      const days: { date: string; dayName: string; expected: number; paid: number; interest: number; principal: number; notes: string[] }[] = [];

      for (let i = 0; i < 7; i++) {
        const cur = new Date(y, m - 1, d + i);
        const dateStr = ymd(cur);
        const wd = cur.getDay();
        const dayNotes: string[] = [];
        let dayExp = 0;
        let dayPaid = 0;
        let dayInterest = 0;
        let dayPrincipal = 0;
        let anyScheduled = false;

        const isFutureDay = ws === curWeekStart && dateStr > todayStr;

        if (holidayMap.has(dateStr)) {
          const hName = holidayMap.get(dateStr) || 'วันหยุด';
          dayNotes.push(`วันหยุด: ${hName}`);
          const fullNote = `เนื่องจาก${formatThaiDateFull(dateStr)} เป็นวันหยุด (${hName})`;
          if (!notes.includes(fullNote)) notes.push(fullNote);
        }

        for (const debt of scopedDebts) {
          const started = !debt.start_date || dateStr >= debt.start_date;
          const isOff = (debt.off_weekdays ?? []).includes(wd);
          const skipEv = (debt.skips ?? []).find((s) => s.pay_date === dateStr);
          const dailyExp = debt.daily_interest * share;
          const dEntry = byDebt.get(debt.id)!;

          if (started && !isOff && !isFutureDay) anyScheduled = true;

          if (started && skipEv) {
            dayNotes.push(`${debt.debtor_name}: ${skipEv.reason}`);
            const fullNote = `เนื่องจาก${formatThaiDateFull(dateStr)} มีเหตุการณ์: ${skipEv.reason} (${debt.debtor_name})`;
            if (!notes.includes(fullNote)) notes.push(fullNote);
          } else if (started && isOff) {
            dayNotes.push(`${debt.debtor_name}: วันหยุดเก็บ`);
          } else if (started && !holidayMap.has(dateStr) && !isFutureDay) {
            dayExp += dailyExp;
            dEntry.expected += dailyExp;
          }

          const hit = debt.rows.find((r) => r.pay_date === dateStr);
          if (hit) {
            const hitInt = hit.interest_part * share;
            dayPaid += hit.amount_paid;
            dayPrincipal += hit.principal_part;
            dayInterest += hitInt;
            paid += hit.amount_paid;
            principal += hit.principal_part;
            interest += hitInt;
            dEntry.paid += hit.amount_paid;
            dEntry.principal += hit.principal_part;
            dEntry.interest += hitInt;
          }
        }

        if (anyScheduled) scheduledDays++;
        if (dayPaid > 0) collectedDays++;
        expected += dayExp;
        days.push({ date: dateStr, dayName: DAY_NAMES[wd], expected: dayExp, paid: dayPaid, interest: dayInterest, principal: dayPrincipal, notes: dayNotes });
      }

      const effectiveCollectedDays = expected > 0 && interest >= expected ? scheduledDays : collectedDays;
      const allClosed = scopedDebts.length > 0 && scopedDebts.every((d) => d.remaining === 0);

      return {
        key: ws,
        isCurrentWeek: ws === curWeekStart,
        allClosed,
        monthKey,
        monthLabel,
        weekNum,
        title: `เดือน${monthLabel} สัปดาห์ที่ ${weekNum}`,
        dateRange: `${formatThaiDateShort(ws)} – ${formatThaiDateShort(we)}`,
        expected,
        paid,
        principal,
        interest,
        scheduledDays,
        collectedDays: effectiveCollectedDays,
        notes,
        newInvestments,
        debtBreakdown: [...byDebt.values()].filter((x) => x.expected > 0 || x.paid > 0),
        days,
      };
    });

    const monthOptions = [...new Set(weeks.map((w) => w.monthKey))].map((mk) => ({
      value: mk,
      label: formatThaiMonthYear(mk),
    }));

    return {
      rules,
      totalInterest,
      totalPrincipalReturned,
      totalPrincipalRemaining,
      weekInterest,
      monthInterest,
      reached100Count: debtSummaries.filter((d) => d.isOver100).length,
      principalReturnedCount: debtSummaries.filter((d) => d.principalReturned > 0).length,
      debts: debtSummaries,
      weeks,
      monthOptions,
      months: [...byMonth.entries()].sort((a, b) => b[0].localeCompare(a[0])).map((x) => x[1]),
    };
  }, [v, weekDebtFilter]);

  if (err) return <div className="wrap"><div className="alert">{err}</div></div>;
  if (!v || !summary) return <div className="wrap"><p className="muted">กำลังโหลด…</p></div>;

  const totalInvested = v.debts.length > 0
    ? v.debts.reduce((s, d) => s + Number(d.principal), 0)
    : Number(v.investor.invested_amount);
  const totalPct = totalInvested > 0 ? (summary.totalInterest / totalInvested) * 100 : 0;
  const principalReturnedPct = totalInvested > 0 ? (summary.totalPrincipalReturned / totalInvested) * 100 : 0;

  const filteredWeeks = summary.weeks.filter((w) => {
    if (weekMonthFilter !== 'all' && w.monthKey !== weekMonthFilter) return false;
    if (weekStatusFilter === 'complete') return w.expected > 0 && w.interest >= w.expected;
    if (weekStatusFilter === 'short') return w.expected > 0 && w.interest < w.expected;
    if (weekStatusFilter === 'event') return w.notes.length > 0 || w.newInvestments.length > 0;
    return true;
  });

  const filteredDebts = summary.debts.filter((d) => {
    const q = debtSearch.trim().toLowerCase();
    if (q && !d.debtor_name.toLowerCase().includes(q) && !(d.district ?? '').toLowerCase().includes(q)) return false;
    if (debtPctFilter === 'gte100' && !d.isOver100) return false;
    if (debtPctFilter === 'lt100' && d.isOver100) return false;
    if (debtPrincipalFilter === 'returned' && d.principalReturned <= 0) return false;
    if (debtPrincipalFilter === 'none' && d.principalReturned > 0) return false;
    if (debtPrincipalFilter === 'closed' && d.remaining > 0) return false;
    return true;
  });

  const activeWeek = modalWeekKey ? summary.weeks.find((w) => w.key === modalWeekKey) : undefined;
  const activeDebt = modalDebtId ? summary.debts.find((d) => d.id === modalDebtId) : undefined;
  const shareFactor = Number(v.investor.interest_share_pct) / 100;

  return (
    <div className="wrap">
      <div className="page-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <div className="brand-mark">H</div>
          <div>
            <h2>สวัสดี {v.investor.name}</h2>
            <div className="page-sub">รายงานผลลัพธ์การลงทุน ({v.debts.length} ทุน)</div>
          </div>
        </div>
      </div>

      {/* Dashboard Summary (ภาพรวมทุกทุน) */}
      <div className="stats inv-stats">
        <div className="stat-card success">
          <small>ดอกเบี้ยทั้งหมดที่ได้รับ (ทุกทุน)</small>
          <b>{fmt(summary.totalInterest)}</b>
          <div className="inv-stat-sub">
            คิดเป็น <b>{totalPct.toFixed(1)}%</b> ของเงินต้น · สัปดาห์นี้ {fmt(summary.weekInterest)} · เดือนนี้ {fmt(summary.monthInterest)}
          </div>
          <div className="bar"><i style={{ width: `${Math.min(100, totalPct)}%` }} /></div>
        </div>

        <div className="stat-card info">
          <small>เงินต้นที่ลงทุน / ต้นที่ได้รับคืน</small>
          <b>{fmt(totalInvested)}</b>
          <div className="inv-stat-sub">
            ได้ต้นคืนแล้ว <b style={{ color: '#047857' }}>{fmt(summary.totalPrincipalReturned)}</b> ({principalReturnedPct.toFixed(1)}%) · คงเหลือ {fmt(summary.totalPrincipalRemaining)}
          </div>
          <div className="bar"><i style={{ width: `${Math.min(100, principalReturnedPct)}%`, background: 'linear-gradient(90deg, #0ea5e9, #10b981)' }} /></div>
        </div>

        <div className="stat-card warning">
          <small>สถานะคืนทุน (ดอก ≥ 100% ของต้น)</small>
          <b>{summary.reached100Count} / {v.debts.length} <span style={{ fontSize: 14, fontWeight: 500 }}>ทุน</span></b>
          <div className="inv-stat-sub">
            ทุนที่ได้ต้นคืนแล้ว {summary.principalReturnedCount} / {v.debts.length} ทุน
          </div>
        </div>
      </div>

      {/* Main Content Card */}
      <div className="card">
        <div className="head">
          <h3>รายงานผลลัพธ์การลงทุน</h3>
          <div className="tabs" style={{ marginBottom: 0 }}>
            <button className={`tab sm ${tab === 'week' ? 'active' : ''}`} onClick={() => setTab('week')}>รายสัปดาห์</button>
            <button className={`tab sm ${tab === 'debts' ? 'active' : ''}`} onClick={() => setTab('debts')}>แยกตามทุน ({v.debts.length})</button>
            <button className={`tab sm ${tab === 'month' ? 'active' : ''}`} onClick={() => setTab('month')}>รายเดือน</button>
          </div>
        </div>

        {tab === 'week' ? (
          <>
            <div className="inv-filters">
              <label>
                ทุน / รายการลงทุน
                <select value={weekDebtFilter} onChange={(e) => setWeekDebtFilter(e.target.value)}>
                  <option value="all">ทุกทุนรวมกัน ({summary.debts.length} ทุน)</option>
                  {summary.debts.map((d) => (
                    <option key={d.id} value={d.id}>{d.debtor_name} (ต้น {fmt(d.principal)})</option>
                  ))}
                </select>
              </label>
              <label>
                เดือน
                <select value={weekMonthFilter} onChange={(e) => setWeekMonthFilter(e.target.value)}>
                  <option value="all">ทุกเดือน</option>
                  {summary.monthOptions.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
                </select>
              </label>
              <label>
                สถานะยอด
                <select value={weekStatusFilter} onChange={(e) => setWeekStatusFilter(e.target.value as typeof weekStatusFilter)}>
                  <option value="all">ทั้งหมด ({summary.weeks.length})</option>
                  <option value="complete">ได้ยอดครบ</option>
                  <option value="short">ขาดยอด</option>
                  <option value="event">มีวันหยุด / เหตุการณ์ / ลงทุนเพิ่ม</option>
                </select>
              </label>
            </div>

            {filteredWeeks.length === 0 ? (
              <p className="muted">ไม่พบรายการสัปดาห์ที่ตรงกับตัวกรอง</p>
            ) : (
              <div className="inv-list">
                {filteredWeeks.map((w) => {
                  const diff = w.interest - w.expected;
                  const isComplete = w.expected > 0 && w.interest >= w.expected;
                  const isShort = w.expected > 0 && w.interest < w.expected;
                  const newInvSum = w.newInvestments.reduce((s, n) => s + n.daily, 0);

                  return (
                    <div key={w.key} className="inv-item">
                      <div className="inv-week-grid">
                        <div className="inv-week-title">
                          <b>{w.title}</b>
                          <span className="muted inv-date-range">{w.dateRange}</span>
                        </div>

                        <div className="inv-week-kpis">
                          <div className="inv-kpi">
                            <small>ได้ยอด / เป้า</small>
                            <b>
                              <span style={{ color: isComplete ? '#047857' : isShort ? '#b45309' : undefined }}>{fmt(w.interest)}</span>
                              <span className="muted" style={{ fontWeight: 500, fontSize: 13 }}> / {fmt(w.expected)}</span>
                            </b>
                          </div>
                          <div className="inv-kpi">
                            <small>วันเก็บ</small>
                            <b>{w.scheduledDays > 0 ? `${w.collectedDays}/${w.scheduledDays} วัน` : '-'}</b>
                          </div>
                          <div className="inv-kpi">
                            <small>สถานะ</small>
                            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                              {w.allClosed && w.principal > 0 ? (
                                <span className="badge success">✓ ปิดยอดแล้ว</span>
                              ) : w.expected === 0 && w.interest === 0 ? (
                                <span className="badge muted">ไม่มีนัดเก็บ</span>
                              ) : w.isCurrentWeek ? (
                                w.interest >= w.expected ? (
                                  <span className="badge success">✓ สัปดาห์นี้ (ครบถึงวันนี้)</span>
                                ) : (
                                  <span className="badge info">สัปดาห์นี้ (กำลังเก็บ)</span>
                                )
                              ) : isComplete ? (
                                <span className="badge success">✓ ได้ยอดครบ</span>
                              ) : (
                                <span className="badge warning">ขาดอีก {fmt(Math.abs(diff))}</span>
                              )}
                              {w.principal > 0 && (
                                <span className="badge info">หักต้น {fmt(w.principal)}</span>
                              )}
                              {w.newInvestments.length > 0 && (
                                <span className="badge" style={{ background: '#ede9fe', color: '#5b21b6' }}>
                                  ลงทุนเพิ่ม +{fmt(newInvSum)}/วัน
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        <button type="button" className="sm inv-detail-btn" onClick={() => setModalWeekKey(w.key)}>
                          ดูรายละเอียด
                        </button>
                      </div>

                      {(w.notes.length > 0 || w.newInvestments.length > 0) && (
                        <div className="inv-notes">
                          {w.newInvestments.map((ni, idx) => (
                            <div key={`ni-${idx}`} className="inv-note info">
                              ลงทุนเพิ่ม: <b>{ni.name}</b> (+{fmt(ni.daily)}/วัน)
                            </div>
                          ))}
                          {w.notes.map((n, idx) => (
                            <div key={idx} className="inv-note warn">
                              หมายเหตุ: {n}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </>
        ) : tab === 'debts' ? (
          <>
            <div className="inv-filters">
              <label style={{ flex: 1, minWidth: 180 }}>
                ค้นหาชื่อทุน / เขต
                <input
                  placeholder="พิมพ์ชื่อลูกหนี้หรือเขต…"
                  value={debtSearch}
                  onChange={(e) => setDebtSearch(e.target.value)}
                />
              </label>
              <label>
                สถานะกำไร (100% ของต้น)
                <select value={debtPctFilter} onChange={(e) => setDebtPctFilter(e.target.value as typeof debtPctFilter)}>
                  <option value="all">ทั้งหมด ({summary.debts.length})</option>
                  <option value="gte100">กำไร ≥ 100% (เกินทุนแล้ว)</option>
                  <option value="lt100">กำไร &lt; 100% (ยังไม่ถึง 100%)</option>
                </select>
              </label>
              <label>
                สถานะเงินต้น
                <select value={debtPrincipalFilter} onChange={(e) => setDebtPrincipalFilter(e.target.value as typeof debtPrincipalFilter)}>
                  <option value="all">ทั้งหมด</option>
                  <option value="returned">ได้ต้นคืนแล้ว (&gt; 0)</option>
                  <option value="none">ยังไม่หักต้น (0)</option>
                  <option value="closed">คืนต้นครบแล้ว (เหลือ 0)</option>
                </select>
              </label>
            </div>

            {filteredDebts.length === 0 ? (
              <p className="muted">ไม่พบรายการลงทุนที่ตรงกับตัวกรอง</p>
            ) : (
              <div className="bk-table">
                <div className="bk-head">
                  <span>ทุน / รายการ</span>
                  <span className="bk-num">ต้นลงทุน / คงเหลือ</span>
                  <span className="bk-num">ได้ต้นคืน</span>
                  <span className="bk-num">กำไรสะสม</span>
                  <span className="bk-num">ผลตอบแทน (ROI)</span>
                  <span />
                </div>
                {filteredDebts.map((debt, idx) => {
                  const to100 = Math.max(0, debt.principal - debt.interest);
                  return (
                    <div key={debt.id} className="bk-row" onClick={() => setModalDebtId(debt.id)}>
                      <div className="bk-asset">
                        <div className={`bk-avatar ${debt.isOver100 ? 'green' : ''}`}>
                          {debt.debtor_name.slice(0, 1).toUpperCase() || (idx + 1)}
                        </div>
                        <div className="bk-asset-info">
                          <div className="bk-asset-name">
                            <b>{debt.debtor_name}</b>
                            {debt.remaining === 0 && <span className="bk-tag info">✓ ปิดยอดแล้ว</span>}
                          </div>
                          <div className="bk-asset-sub">
                            {debt.district ? `เขต ${debt.district}` : 'ไม่ระบุเขต'}
                            {debt.daily_interest > 0 ? ` · วันละ ${fmt(debt.daily_interest * shareFactor)}` : ''}
                            {debt.start_date ? ` · ${formatThaiDateShort(debt.start_date)}` : ''}
                          </div>
                        </div>
                      </div>

                      <div className="bk-cell bk-num">
                        <small className="bk-m-label">ต้นลงทุน</small>
                        <b>{fmt(debt.principal)}</b>
                        <span className="bk-sub">คงเหลือ {fmt(debt.remaining)}</span>
                      </div>

                      <div className="bk-cell bk-num">
                        <small className="bk-m-label">ได้ต้นคืน</small>
                        {debt.principalReturned > 0 ? (
                          <span className="bk-pill info">+{fmt(debt.principalReturned)}</span>
                        ) : (
                          <span className="muted">0</span>
                        )}
                      </div>

                      <div className="bk-cell bk-num">
                        <small className="bk-m-label">กำไรสะสม</small>
                        <b className="bk-profit">+{fmt(debt.interest)}</b>
                      </div>

                      <div className="bk-cell bk-num">
                        <small className="bk-m-label">ผลตอบแทน</small>
                        <div className="bk-roi-wrap">
                          <span className={`bk-roi ${debt.isOver100 ? 'up' : 'mid'}`}>
                            +{debt.interestPct.toFixed(2)}%
                          </span>
                          <div className="bk-mini-bar">
                            <i style={{ width: `${Math.min(100, debt.interestPct)}%` }} />
                          </div>
                          <span className="bk-sub">
                            {debt.isOver100 ? '✓ เกิน 100% แล้ว' : `อีก ${fmt(to100)} ถึง 100%`}
                          </span>
                        </div>
                      </div>

                      <div className="bk-action" onClick={(e) => e.stopPropagation()}>
                        <button type="button" className="sm bk-btn" onClick={() => setModalDebtId(debt.id)}>
                          ดูรายละเอียด
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </>
        ) : (
          summary.months.length === 0 ? (
            <p className="muted" style={{ margin: 0 }}>ยังไม่มีประวัติรายเดือน</p>
          ) : (
            <div className="table-wrap">
              <table>
                <thead><tr><th>เดือน</th><th>ยอดรับรวม</th><th>หักต้น</th><th>ดอกเบี้ยที่ได้</th><th>เหตุการณ์ในเดือน</th></tr></thead>
                <tbody>
                  {summary.months.map((m) => (
                    <tr key={m.ym}>
                      <td><b>{m.label}</b></td>
                      <td>{fmt(m.paid)}</td>
                      <td>{fmt(m.principal)}</td>
                      <td><b style={{ color: '#047857' }}>{fmt(m.interest)}</b></td>
                      <td>
                        {m.events.length === 0 ? <span className="muted">-</span> : (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                            {m.events.map((ev, idx) => <span key={idx} className="badge warning">{ev}</span>)}
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        )}
      </div>

      {v.transfers && v.transfers.length > 0 && (
        <div className="card">
          <h3>ประวัติการเปลี่ยนนักลงทุน / ยกเลิกการลงทุน</h3>
          <div className="table-wrap">
            <table>
              <thead><tr><th>วันที่เปลี่ยน</th><th>รายการ / ลูกหนี้</th><th>ยอดทุน</th><th>สถานะ</th><th>เปลี่ยนเป็น</th></tr></thead>
              <tbody>
                {v.transfers.map((t) => (
                  <tr key={t.id}>
                    <td className="muted">{t.transferred_at.slice(0, 10)}</td>
                    <td><b>{t.debtor_name}</b></td>
                    <td>{fmt(Number(t.amount))}</td>
                    <td><span className="badge warning">ยกเลิกการลงทุน</span></td>
                    <td><b>{t.to_investor_name}</b></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Modal: รายละเอียดรายสัปดาห์ */}
      {activeWeek && (
        <div className="overlay" onClick={() => setModalWeekKey('')}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="head">
              <div>
                <h3 style={{ margin: 0 }}>{activeWeek.title}</h3>
                <span className="muted" style={{ fontSize: 13 }}>{activeWeek.dateRange}</span>
              </div>
              <button type="button" className="sm" onClick={() => setModalWeekKey('')}>ปิด</button>
            </div>

            <div className="inv-debt-metrics" style={{ padding: 0, marginBottom: 14 }}>
              <div><small>เป้าหมายสัปดาห์</small><b>{fmt(activeWeek.expected)}</b></div>
              <div><small>ดอกเบี้ยที่ได้</small><b style={{ color: '#047857' }}>{fmt(activeWeek.interest)}</b></div>
              <div><small>หักต้นในสัปดาห์</small><b style={{ color: '#0369a1' }}>{fmt(activeWeek.principal)}</b></div>
              <div><small>เก็บได้</small><b>{activeWeek.collectedDays} / {activeWeek.scheduledDays} วัน</b></div>
            </div>

            {(activeWeek.notes.length > 0 || activeWeek.newInvestments.length > 0) && (
              <div className="inv-notes" style={{ padding: 0, marginBottom: 14 }}>
                {activeWeek.newInvestments.map((ni, idx) => (
                  <div key={`mni-${idx}`} className="inv-note info">ลงทุนเพิ่ม: <b>{ni.name}</b> (+{fmt(ni.daily)}/วัน)</div>
                ))}
                {activeWeek.notes.map((n, idx) => (
                  <div key={idx} className="inv-note warn">หมายเหตุ: {n}</div>
                ))}
              </div>
            )}

            {activeWeek.debtBreakdown.length > 1 && (
              <div style={{ marginBottom: 16 }}>
                <strong style={{ fontSize: 13.5 }}>สรุปแยกตามทุนในสัปดาห์นี้</strong>
                <div className="table-wrap">
                  <table>
                    <thead><tr><th>ทุน / รายการ</th><th>เป้าสัปดาห์</th><th>ดอกเบี้ยที่ได้</th><th>หักต้น</th></tr></thead>
                    <tbody>
                      {activeWeek.debtBreakdown.map((db) => (
                        <tr key={db.id}>
                          <td><b>{db.name}</b></td>
                          <td>{fmt(db.expected)}</td>
                          <td style={{ color: '#047857', fontWeight: 600 }}>{fmt(db.interest)}</td>
                          <td>{db.principal > 0 ? <span className="badge info">{fmt(db.principal)}</span> : <span className="muted">-</span>}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            <strong style={{ fontSize: 13.5 }}>รายละเอียดรายวัน (จ–อา)</strong>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>วัน</th>
                    <th>วันที่</th>
                    <th>เป้าหมาย</th>
                    <th>ดอกเบี้ยที่ได้</th>
                    <th>หักต้น</th>
                    <th>หมายเหตุ</th>
                  </tr>
                </thead>
                <tbody>
                  {activeWeek.days.map((dy) => (
                    <tr key={dy.date}>
                      <td><b>{dy.dayName}</b></td>
                      <td>{formatThaiDateShort(dy.date)}</td>
                      <td>{fmt(dy.expected)}</td>
                      <td><b style={{ color: dy.interest > 0 ? '#047857' : undefined }}>{fmt(dy.interest)}</b></td>
                      <td>{dy.principal > 0 ? <span className="badge info">{fmt(dy.principal)}</span> : <span className="muted">-</span>}</td>
                      <td>
                        {dy.notes.length === 0 ? <span className="muted">-</span> : (
                          <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                            {dy.notes.map((n, idx) => <span key={idx} className="badge muted">{n}</span>)}
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Modal: รายละเอียด Flow ของแต่ละทุน */}
      {activeDebt && (
        <div className="overlay" onClick={() => setModalDebtId('')}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="head">
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <h3 style={{ margin: 0 }}>{activeDebt.debtor_name}</h3>
                  {activeDebt.district && <span className="badge muted">เขต {activeDebt.district}</span>}
                </div>
                <span className="muted" style={{ fontSize: 13 }}>
                  {activeDebt.start_date ? `เริ่ม ${formatThaiDateShort(activeDebt.start_date)}` : ''}
                  {activeDebt.daily_interest > 0 ? ` · ดอกวันละ ${fmt(activeDebt.daily_interest * shareFactor)} บาท` : ''}
                </span>
              </div>
              <button type="button" className="sm" onClick={() => setModalDebtId('')}>ปิด</button>
            </div>

            <div className="inv-debt-metrics" style={{ padding: 0, marginBottom: 12 }}>
              <div><small>ต้นที่ลงทุน</small><b>{fmt(activeDebt.principal)}</b></div>
              <div><small>ได้ต้นคืนแล้ว</small><b style={{ color: '#0369a1' }}>{fmt(activeDebt.principalReturned)}</b></div>
              <div><small>ต้นคงเหลือ</small><b>{fmt(activeDebt.remaining)}</b></div>
              <div><small>กำไร (ดอกเบี้ยที่ได้)</small><b style={{ color: '#047857' }}>{fmt(activeDebt.interest)} ({activeDebt.interestPct.toFixed(1)}%)</b></div>
            </div>

            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 14 }}>
              {activeDebt.isOver100 ? (
                <span className="badge success">✓ กำไรเกิน 100% ของต้นแล้ว</span>
              ) : (
                <span className="badge warning">ขาดอีก {fmt(Math.max(0, activeDebt.principal - activeDebt.interest))} บาท ถึง 100% ของต้น</span>
              )}
              {activeDebt.remaining === 0 ? (
                <span className="badge info">✓ คืนต้นครบแล้ว</span>
              ) : activeDebt.principalReturned > 0 ? (
                <span className="badge info">ได้ต้นคืนบางส่วนแล้ว ({fmt(activeDebt.principalReturned)})</span>
              ) : (
                <span className="badge muted">ยังไม่หักต้น</span>
              )}
            </div>

            <strong style={{ fontSize: 13.5 }}>ประวัติการรับยอด &amp; หักต้น ({activeDebt.rows.length} งวด)</strong>
            {activeDebt.rows.length === 0 ? (
              <p className="muted">ยังไม่มีประวัติการชำระ</p>
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>วันที่</th>
                      <th>ยอดรับ</th>
                      <th>หักต้นจริง</th>
                      <th>กำไร (ดอก)</th>
                      <th>ต้นคงเหลือ</th>
                      <th>กำไรสะสม</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[...activeDebt.rows].reverse().map((r) => (
                      <tr key={r.pay_date}>
                        <td>{formatThaiDateShort(r.pay_date)}</td>
                        <td>{fmt(r.amount_paid)}</td>
                        <td>{r.principal_part > 0 ? <span className="badge info">{fmt(r.principal_part)}</span> : '0'}</td>
                        <td style={{ color: '#047857', fontWeight: 600 }}>{fmt(r.interest_part * shareFactor)}</td>
                        <td>{fmt(r.principal_after)}</td>
                        <td>{fmt(r.cum_interest * shareFactor)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {activeDebt.skips && activeDebt.skips.length > 0 && (
              <div style={{ marginTop: 14 }}>
                <strong style={{ fontSize: 13.5 }}>วันที่เก็บไม่ได้ / เหตุการณ์</strong>
                <ul className="list-clean">
                  {activeDebt.skips.map((s, i) => (
                    <li key={i}>
                      <span>{formatThaiDateShort(s.pay_date)}</span>
                      <span className="badge warning">{s.reason}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
