import { useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { Data } from '../lib/useData';
import { supabase, fmt, type Debt } from '../lib/supabase';
import { buildPrincipalFirstSchedule, isCollectDay, weekRange, ymd } from '../lib/calc';
import { deletePayment, savePayment } from '../lib/payments';

const PRESETS = ['ลูกหนี้ขอเลื่อน', 'ทัวร์ลง ไปไม่ได้', 'เกิดอุบัติเหตุ', 'เกิดไฟไหม้'];
const DAY_SHORT = ['อา.', 'จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.'];
const THAI_MONTHS_SHORT = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];

function formatThaiCheckDate(ymdStr: string) {
  const [y, m, d] = ymdStr.split('-').map(Number);
  const wd = new Date(y, m - 1, d).getDay();
  return `${DAY_SHORT[wd]} ${d} ${THAI_MONTHS_SHORT[m - 1]} ${(y + 543).toString().slice(-2)}`;
}

interface CustomModalState {
  debt: Debt;
  due: number;
  carryOver: number;
  actualRemaining: number;
  mode: 'pay' | 'skip';
  amount: string;
  principalPaid: string;
  reason: string;
}

export default function Dashboard({ data }: { data: Data }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const activeTab = searchParams.get('tab') === 'history' ? 'history' : 'daily';
  const dateInputRef = useRef<HTMLInputElement>(null);

  const todayStr = ymd(new Date());
  const [checkDate, setCheckDate] = useState(todayStr);
  const [dailyAgentId, setDailyAgentId] = useState('');
  const [dailyFilter, setDailyFilter] = useState<'all' | 'pending' | 'done'>('all');
  const [busyId, setBusyId] = useState('');
  const [actionModal, setActionModal] = useState<CustomModalState | null>(null);
  const [allSkipOpen, setAllSkipOpen] = useState(false);
  const [allSkipReason, setAllSkipReason] = useState(PRESETS[0]);

  // History / summary tab state
  const [[from, to], setRange] = useState(weekRange());
  const [histDistrict, setHistDistrict] = useState('');
  const [histAgentId, setHistAgentId] = useState('');
  const [histInvestorId, setHistInvestorId] = useState('');

  const holidays = useMemo(() => new Map(data.holidays.map((h) => [h.date, h.name || 'วันหยุดระบบ'])), [data.holidays]);
  const holidaySet = useMemo(() => new Set(data.holidays.map((h) => h.date)), [data.holidays]);

  const [cy, cm, cd] = checkDate.split('-').map(Number);
  const checkDateObj = new Date(cy, cm - 1, cd);
  const checkWeekday = checkDateObj.getDay();
  const [checkWeekStart] = weekRange(checkDateObj);

  // Portfolio global KPIs
  const globalStats = useMemo(() => {
    const principalTotal = data.debts.reduce((s, d) => s + d.principal, 0);
    let outstanding = 0;
    let totalProfit = 0;
    let paidOffCount = 0;
    let actualPrincipalTotal = 0;

    for (const d of data.debts) {
      const mine = data.payments.filter((p) => p.debt_id === d.id);
      const rows = buildPrincipalFirstSchedule(d.principal, mine);
      const rem = rows.length ? rows[rows.length - 1].principal_after : d.principal;
      const prof = rows.length ? rows[rows.length - 1].cum_interest : 0;
      outstanding += rem;
      totalProfit += prof;
      if (rem === 0 && d.principal > 0) paidOffCount++;
      actualPrincipalTotal += Math.min(d.principal, mine.reduce((acc, p) => acc + p.principal_part, 0));
    }

    return {
      principalTotal,
      outstanding,
      principalPaidTotal: Math.max(0, principalTotal - outstanding),
      actualPrincipalTotal,
      actualPrincipalRemaining: Math.max(0, principalTotal - actualPrincipalTotal),
      totalProfit,
      paidOffCount,
    };
  }, [data.debts, data.payments]);

  // Daily check-in rows for `checkDate` (pending automatically sorted first!)
  const dailyRows = useMemo(() => {
    const [wy, wm, wd] = checkWeekStart.split('-').map(Number);
    const list = data.debts
      .filter((d) => (!dailyAgentId || d.agent_id === dailyAgentId) && checkDate >= d.start_date)
      .map((d) => {
        const ag = d.agent_id ? data.agents.find((a) => a.id === d.agent_id) : undefined;
        const inv = d.investor_id ? data.investors.find((i) => i.id === d.investor_id) : undefined;
        const skipEv = data.skips.find((s) => s.pay_date === checkDate && (s.debt_id === d.id || (d.agent_id !== null && s.agent_id === d.agent_id)));
        const isHoliday = holidaySet.has(checkDate);
        const isOffDay = d.off_weekdays.includes(checkWeekday);
        const done = data.payments.find((p) => p.debt_id === d.id && p.pay_date === checkDate);

        const actualPaidBefore = data.payments
          .filter((p) => p.debt_id === d.id && p.pay_date < checkDate)
          .reduce((s, p) => s + p.principal_part, 0);
        const actualRemainingBefore = Math.max(0, d.principal - actualPaidBefore);
        const isClosed = d.principal > 0 && actualRemainingBefore === 0 && !done;

        const collectable = !isClosed && isCollectDay(checkDate, d.off_weekdays, holidaySet, !!skipEv);
        const due = collectable ? d.daily_interest : 0;

        let weekDueBefore = 0;
        let weekPaidBefore = 0;
        let coveredByDate = '';
        let laterSurplus = 0;
        for (let i = 0; i < 7; i++) {
          const cur = ymd(new Date(wy, wm - 1, wd + i));
          if (cur < d.start_date) continue;
          const sk = data.skips.some((s) => s.pay_date === cur && (s.debt_id === d.id || (d.agent_id !== null && s.agent_id === d.agent_id)));
          const curDue = isCollectDay(cur, d.off_weekdays, holidaySet, sk) ? d.daily_interest : 0;
          const p = data.payments.find((x) => x.debt_id === d.id && x.pay_date === cur);
          if (cur < checkDate) {
            weekDueBefore += curDue;
            if (p) weekPaidBefore += p.amount_paid;
          } else if (cur > checkDate && p && p.amount_paid > curDue) {
            laterSurplus += p.amount_paid - curDue;
            if (!coveredByDate) coveredByDate = cur;
          }
        }
        const carryOver = isClosed ? 0 : Math.max(0, weekDueBefore - weekPaidBefore);
        const isCoveredLater = !done && due > 0 && laterSurplus >= due;

        const stateCat: 'pending' | 'done' | 'off' = done || isCoveredLater
          ? 'done'
          : (due > 0 || carryOver > 0) && !skipEv && !isClosed
          ? 'pending'
          : 'off';

        const sortOrder = stateCat === 'pending' ? 0 : stateCat === 'done' ? 1 : 2;
        return { d, ag, inv, due, done, skipEv, isHoliday, isOffDay, carryOver, isCoveredLater, coveredByDate, isClosed, actualRemainingBefore, stateCat, sortOrder };
      });

    return list.sort((a, b) => a.sortOrder - b.sortOrder || a.d.debtor_name.localeCompare(b.d.debtor_name));
  }, [data, dailyAgentId, checkDate, checkWeekday, checkWeekStart, holidaySet]);

  const dailySummary = useMemo(() => {
    const dueTotal = dailyRows.reduce((s, r) => s + r.due, 0);
    const collectedTotal = dailyRows.reduce((s, r) => s + (r.done ? r.done.amount_paid : 0), 0);
    const pendingRows = dailyRows.filter((r) => r.stateCat === 'pending');
    const doneRows = dailyRows.filter((r) => r.stateCat === 'done');
    const dueCount = dailyRows.filter((r) => r.due > 0 || !!r.done).length;
    const carryOverSum = dailyRows.reduce((s, r) => s + (r.stateCat === 'pending' ? r.carryOver : 0), 0);
    const pct = dueTotal > 0 ? Math.min(100, (collectedTotal / dueTotal) * 100) : (collectedTotal > 0 ? 100 : 0);
    return { dueTotal, collectedTotal, pendingRows, doneCount: doneRows.length, dueCount, carryOverSum, pct };
  }, [dailyRows]);

  const filteredDailyRows = dailyRows.filter((r) => {
    if (dailyFilter === 'pending') return r.stateCat === 'pending';
    if (dailyFilter === 'done') return r.stateCat === 'done';
    return true;
  });

  function shiftCheckDate(days: number) {
    setCheckDate(ymd(new Date(cy, cm - 1, cd + days)));
  }

  async function quickPay(d: Debt, due: number, amount: number, manualPrincipal?: number) {
    setBusyId(d.id);
    const { error } = await savePayment(d, data.payments, checkDate, due, amount, data.rules, manualPrincipal);
    setBusyId('');
    if (error) return alert(error.message);
    setActionModal(null);
    data.reload();
  }

  async function undoPay(d: Debt) {
    setBusyId(d.id);
    const { error } = await deletePayment(d, data.payments, checkDate, data.rules);
    setBusyId('');
    if (error) return alert(error.message);
    data.reload();
  }

  async function markSkip(d: Debt, reason: string) {
    if (!reason.trim()) return alert('กรุณาระบุเหตุผลที่เก็บไม่ได้');
    setBusyId(d.id);
    const { error } = await supabase.from('skip_events').insert({ pay_date: checkDate, agent_id: null, debt_id: d.id, reason: reason.trim() });
    setBusyId('');
    if (error) return alert(error.message);
    setActionModal(null);
    data.reload();
  }

  async function payAllPending() {
    const targets = dailySummary.pendingRows.filter((r) => r.due > 0);
    if (targets.length === 0) return;
    if (!confirm(`ยืนยันรับยอดครบตามนัดทั้ง ${targets.length} รายการ (${ formatThaiCheckDate(checkDate) })?`)) return;
    setBusyId('bulk');
    for (const r of targets) {
      const { error } = await savePayment(r.d, data.payments, checkDate, r.due, r.due, data.rules);
      if (error) { alert(error.message); break; }
    }
    setBusyId('');
    data.reload();
  }

  async function skipAllPending() {
    if (!allSkipReason.trim()) return alert('กรุณาระบุเหตุผล');
    const targets = dailySummary.pendingRows.filter((r) => r.due > 0).map((r) => ({
      pay_date: checkDate,
      agent_id: null,
      debt_id: r.d.id,
      reason: allSkipReason.trim(),
    }));
    if (targets.length === 0) return;
    setBusyId('bulk');
    const { error } = await supabase.from('skip_events').insert(targets);
    setBusyId('');
    if (error) return alert(error.message);
    setAllSkipOpen(false);
    data.reload();
  }

  // History / District summary data
  const districts = [...new Set(data.agents.map((a) => a.district))];
  const historyData = useMemo(() => {
    const allowedAgents = new Set(
      data.agents.filter((a) => (!histDistrict || a.district === histDistrict) && (!histAgentId || a.id === histAgentId)).map((a) => a.id),
    );
    const scopedDebts = data.debts.filter((d) => {
      if ((histDistrict || histAgentId) && (d.agent_id === null || !allowedAgents.has(d.agent_id))) return false;
      if (histInvestorId && d.investor_id !== histInvestorId) return false;
      return true;
    });
    const scopedIds = new Set(scopedDebts.map((d) => d.id));
    const inRangePays = data.payments
      .filter((p) => scopedIds.has(p.debt_id) && p.pay_date >= from && p.pay_date <= to)
      .sort((a, b) => b.pay_date.localeCompare(a.pay_date));

    let interestInRange = 0;
    let principalDeductedInRange = 0;
    const byDistrict = new Map<string, { district: string; collected: number; interest: number }>();

    for (const d of scopedDebts) {
      const rows = buildPrincipalFirstSchedule(d.principal, data.payments.filter((p) => p.debt_id === d.id));
      const ag = d.agent_id ? data.agents.find((a) => a.id === d.agent_id) : undefined;
      const distName = ag?.district ?? 'ไม่ระบุเขต';
      for (const r of rows) {
        if (r.pay_date >= from && r.pay_date <= to) {
          interestInRange += r.interest_part;
          principalDeductedInRange += r.principal_part;
          const cur = byDistrict.get(distName) ?? { district: distName, collected: 0, interest: 0 };
          cur.collected += r.amount_paid;
          cur.interest += r.interest_part;
          byDistrict.set(distName, cur);
        }
      }
    }

    const collected = inRangePays.reduce((s, p) => s + p.amount_paid, 0);
    const actualPrincipal = inRangePays.reduce((s, p) => s + p.principal_part, 0);

    return {
      collected,
      actualPrincipal,
      interestInRange,
      principalDeductedInRange,
      byDistrict: [...byDistrict.values()],
      inRangePays,
    };
  }, [data, histDistrict, histAgentId, histInvestorId, from, to]);

  return (
    <div>
      {/* Compact Top Bar: Mode Switcher */}
      <div className="ck-topbar">
        <div className="tabs" style={{ marginBottom: 0 }}>
          <button
            type="button"
            className={`tab sm ${activeTab === 'daily' ? 'active' : ''}`}
            onClick={() => setSearchParams({})}
          >
            เช็คยอดรายวัน {dailySummary.pendingRows.length > 0 ? `(${dailySummary.pendingRows.length})` : ''}
          </button>
          <button
            type="button"
            className={`tab sm ${activeTab === 'history' ? 'active' : ''}`}
            onClick={() => setSearchParams({ tab: 'history' })}
          >
            ภาพรวม &amp; ประวัติ
          </button>
        </div>

        {activeTab === 'daily' && (
          <div className="ck-date-stepper">
            <button type="button" className="ck-step-btn" onClick={() => shiftCheckDate(-1)} aria-label="วันก่อนหน้า">‹</button>
            <div
              className="ck-date-display"
              onClick={() => dateInputRef.current?.showPicker?.()}
            >
              <b>{formatThaiCheckDate(checkDate)}</b>
              {checkDate === todayStr && <span className="ck-today-dot">วันนี้</span>}
              <input
                ref={dateInputRef}
                type="date"
                value={checkDate}
                onChange={(e) => e.target.value && setCheckDate(e.target.value)}
                className="ck-hidden-date"
              />
            </div>
            <button type="button" className="ck-step-btn" onClick={() => shiftCheckDate(1)} aria-label="วันถัดไป">›</button>
            {checkDate !== todayStr && (
              <button type="button" className="sm ck-today-btn" onClick={() => setCheckDate(todayStr)}>วันนี้</button>
            )}
          </div>
        )}
      </div>

      {activeTab === 'daily' ? (
        <>
          {/* Compact Progress Summary Strip */}
          <div className="ck-progress-card">
            <div className="ck-progress-top">
              <div className="ck-progress-nums">
                <span className="muted" style={{ fontSize: 12.5 }}>รับแล้ว</span>{' '}
                <b style={{ fontSize: 19, color: '#047857' }}>{fmt(dailySummary.collectedTotal)}</b>
                <span className="muted" style={{ fontSize: 13.5 }}> / นัด {fmt(dailySummary.dueTotal)} ฿</span>
                <span className="badge muted" style={{ marginLeft: 6 }}>
                  {dailySummary.doneCount}/{dailySummary.dueCount} ราย
                </span>
                {dailySummary.carryOverSum > 0 && (
                  <span className="badge warning">ค้างสัปดาห์ +{fmt(dailySummary.carryOverSum)}</span>
                )}
              </div>

              {dailySummary.pendingRows.some((r) => r.due > 0) && (
                <div style={{ display: 'flex', gap: 6 }}>
                  {dailySummary.pendingRows.filter((r) => r.due > 0).length > 1 && (
                    <button type="button" className="primary sm" disabled={busyId === 'bulk'} onClick={payAllPending}>
                      ✓ รับครบทั้งหมด ({dailySummary.pendingRows.filter((r) => r.due > 0).length})
                    </button>
                  )}
                  <button type="button" className="sm" onClick={() => setAllSkipOpen(!allSkipOpen)}>
                    หยุดทั้งสาย
                  </button>
                </div>
              )}
            </div>
            <div className="bar" style={{ marginTop: 8, height: 6 }}>
              <i style={{ width: `${dailySummary.pct}%` }} />
            </div>
          </div>

          {allSkipOpen && (
            <div className="card" style={{ padding: 12, marginBottom: 10, background: '#fffbeb', borderColor: '#fde68a' }}>
              <div style={{ fontSize: 13, fontWeight: 600, color: '#92400e', marginBottom: 8 }}>
                เลือกเหตุผลที่เก็บไม่ได้ทั้งสายวันนี้:
              </div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 8 }}>
                {PRESETS.map((p) => (
                  <button
                    key={p}
                    type="button"
                    className={`tab sm ${allSkipReason === p ? 'active' : ''}`}
                    onClick={() => setAllSkipReason(p)}
                  >
                    {p}
                  </button>
                ))}
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <input
                  placeholder="หรือพิมพ์เหตุผล…"
                  value={allSkipReason}
                  onChange={(e) => setAllSkipReason(e.target.value)}
                  style={{ flex: 1 }}
                />
                <button type="button" className="primary sm" disabled={busyId === 'bulk'} onClick={skipAllPending}>ยืนยัน</button>
                <button type="button" className="sm" onClick={() => setAllSkipOpen(false)}>ปิด</button>
              </div>
            </div>
          )}

          {/* Single Compact Filter Strip */}
          <div className="ck-filter-row">
            <div className="tabs" style={{ marginBottom: 0 }}>
              <button type="button" className={`tab sm ${dailyFilter === 'all' ? 'active' : ''}`} onClick={() => setDailyFilter('all')}>
                ทั้งหมด ({dailyRows.length})
              </button>
              <button type="button" className={`tab sm ${dailyFilter === 'pending' ? 'active' : ''}`} onClick={() => setDailyFilter('pending')}>
                รอเช็ค ({dailySummary.pendingRows.length})
              </button>
              <button type="button" className={`tab sm ${dailyFilter === 'done' ? 'active' : ''}`} onClick={() => setDailyFilter('done')}>
                เช็คแล้ว ({dailySummary.doneCount})
              </button>
            </div>

            {data.agents.length > 0 && (
              <div className="tabs" style={{ marginBottom: 0 }}>
                <button type="button" className={`tab sm ${dailyAgentId === '' ? 'active' : ''}`} onClick={() => setDailyAgentId('')}>
                  ทุกสาย
                </button>
                {data.agents.map((a) => (
                  <button key={a.id} type="button" className={`tab sm ${dailyAgentId === a.id ? 'active' : ''}`} onClick={() => setDailyAgentId(a.id)}>
                    {a.name}
                  </button>
                ))}
              </div>
            )}
          </div>

          {holidays.has(checkDate) && (
            <div className="inv-note warn" style={{ marginBottom: 10 }}>
              วันหยุดระบบ: <b>{holidays.get(checkDate)}</b> (ไม่คิดยอดตามนัด)
            </div>
          )}

          {/* Debtor Action Cards */}
          {filteredDailyRows.length === 0 ? (
            <div className="card" style={{ textAlign: 'center', padding: 28 }}>
              <p className="muted" style={{ margin: 0 }}>ไม่มีรายการในเงื่อนไขที่เลือก</p>
            </div>
          ) : (
            <div className="ck-list">
              {filteredDailyRows.map(({ d, ag, inv, due, done, skipEv, isHoliday, isOffDay, carryOver, isCoveredLater, coveredByDate, isClosed, actualRemainingBefore }) => {
                const isBusy = busyId === d.id;
                const totalWithCarry = due + carryOver;
                const defaultAmt = due > 0 ? due : carryOver;

                return (
                  <div key={d.id} className={`ck-card ${done || isCoveredLater ? 'done' : ''}`}>
                    <div className="ck-card-main">
                      <div className="ck-who">
                        <div className="ck-name-line">
                          <b>{d.debtor_name}</b>
                          {ag && <span className="badge muted">{ag.name}</span>}
                          {inv && <span className="muted" style={{ fontSize: 12 }}>ทุน {inv.name}</span>}
                        </div>
                        <div className="ck-status-line">
                          {isClosed ? (
                            <span className="badge muted">✓ ปิดบัญชีแล้ว (ต้นเหลือ 0)</span>
                          ) : done ? (
                            <>
                              <span className="badge success">✓ รับแล้ว {fmt(done.amount_paid)} ฿</span>
                              {done.principal_part > 0 && <span className="badge info">หักต้น {fmt(done.principal_part)}</span>}
                            </>
                          ) : isCoveredLater ? (
                            <span className="badge success">✓ จ่ายทบไปแล้ว ({formatThaiCheckDate(coveredByDate)})</span>
                          ) : skipEv ? (
                            <span className="badge warning">เลื่อน/หยุด: {skipEv.reason}</span>
                          ) : isHoliday ? (
                            <span className="badge muted">วันหยุดระบบ</span>
                          ) : isOffDay ? (
                            <span className="badge muted">วันหยุดประจำสัปดาห์</span>
                          ) : (
                            <span className="muted" style={{ fontSize: 13 }}>
                              ต้นเหลือ {fmt(actualRemainingBefore)} ฿
                              {carryOver > 0 ? ` · ค้างสัปดาห์ +${fmt(carryOver)}` : ''}
                            </span>
                          )}
                        </div>
                      </div>

                      {!done && !isClosed && !isCoveredLater && !skipEv && (due > 0 || carryOver > 0) && (
                        <div className="ck-due-box">
                          <small>{carryOver > 0 ? 'นัดวันนี้' : 'ยอดนัด'}</small>
                          <b>{fmt(due)} ฿</b>
                        </div>
                      )}
                    </div>

                    {/* Thumb-Friendly Action Row */}
                    {done ? (
                      <div className="ck-card-foot end">
                        <button type="button" className="sm" disabled={isBusy} onClick={() => undoPay(d)}>
                          แก้ไข / ยกเลิกยอด
                        </button>
                      </div>
                    ) : skipEv ? (
                      <div className="ck-card-foot end">
                        <button
                          type="button"
                          className="sm"
                          onClick={async () => {
                            await supabase.from('skip_events').delete().eq('id', skipEv.id);
                            data.reload();
                          }}
                        >
                          ยกเลิกเหตุการณ์
                        </button>
                      </div>
                    ) : !isClosed && !isCoveredLater && (due > 0 || carryOver > 0) ? (
                      <div className="ck-card-foot">
                        {due > 0 && (
                          <button type="button" className="ck-pay-btn" disabled={isBusy} onClick={() => quickPay(d, due, due)}>
                            ✓ รับครบ {fmt(due)}
                          </button>
                        )}
                        {carryOver > 0 && (
                          <button type="button" className="ck-carry-btn" disabled={isBusy} onClick={() => quickPay(d, due, totalWithCarry)}>
                            ✓ รวมค้าง {fmt(totalWithCarry)}
                          </button>
                        )}
                        <button
                          type="button"
                          className="sm"
                          onClick={() => setActionModal({
                            debt: d,
                            due,
                            carryOver,
                            actualRemaining: actualRemainingBefore,
                            mode: 'pay',
                            amount: String(defaultAmt),
                            principalPaid: '',
                            reason: PRESETS[0],
                          })}
                        >
                          ระบุยอด / ปิดต้น
                        </button>
                        {due > 0 && (
                          <button
                            type="button"
                            className="sm"
                            onClick={() => setActionModal({
                              debt: d,
                              due,
                              carryOver,
                              actualRemaining: actualRemainingBefore,
                              mode: 'skip',
                              amount: String(defaultAmt),
                              principalPaid: '',
                              reason: PRESETS[0],
                            })}
                          >
                            เก็บไม่ได้
                          </button>
                        )}
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          )}
        </>
      ) : (
        <>
          {/* Global Portfolio Strip */}
          <div className="stats">
            <div className="stat-card">
              <small>เงินต้นปล่อยกู้ทั้งหมด ({data.debts.length} สัญญา)</small>
              <b>{fmt(globalStats.principalTotal)}</b>
              <div className="inv-stat-sub">
                ต้นจริงคงเหลือ <b>{fmt(globalStats.actualPrincipalRemaining)}</b>
                {globalStats.actualPrincipalTotal > 0 ? ` (คืนต้นจริง -${fmt(globalStats.actualPrincipalTotal)})` : ''}
              </div>
            </div>
            <div className="stat-card info">
              <small>คงเหลือ (หักทุกยอดเข้าระบบ)</small>
              <b>{fmt(globalStats.outstanding)}</b>
              <div className="inv-stat-sub">
                คืนทุนครบแล้ว {globalStats.paidOffCount}/{data.debts.length} สัญญา · กำไรเกินทุน {fmt(globalStats.totalProfit)}
              </div>
            </div>
            <div className="stat-card success">
              <small>ยอดรับจริงรวม (ช่วงที่เลือก)</small>
              <b>{fmt(historyData.collected)}</b>
              <div className="inv-stat-sub">
                จาก {historyData.inRangePays.length} รายการ
                {historyData.actualPrincipal > 0 ? ` · จ่ายลดต้นจริง ${fmt(historyData.actualPrincipal)}` : ''}
              </div>
            </div>
            <div className="stat-card warning">
              <small>กำไรเกินทุน (ช่วงที่เลือก)</small>
              <b>{fmt(historyData.interestInRange)}</b>
              <div className="inv-stat-sub">นำไปหักต้นตามระบบ {fmt(historyData.principalDeductedInRange)}</div>
            </div>
          </div>

          <div className="card row">
            <label>ตั้งแต่<input type="date" value={from} onChange={(e) => setRange([e.target.value, to])} /></label>
            <label>ถึง<input type="date" value={to} onChange={(e) => setRange([from, e.target.value])} /></label>
            <label>เขต
              <select value={histDistrict} onChange={(e) => { setHistDistrict(e.target.value); setHistAgentId(''); }}>
                <option value="">ทั้งหมด</option>
                {districts.map((dist) => <option key={dist} value={dist}>{dist}</option>)}
              </select>
            </label>
            <label>พนักงานเขต
              <select value={histAgentId} onChange={(e) => setHistAgentId(e.target.value)}>
                <option value="">ทั้งหมด</option>
                {data.agents.filter((a) => !histDistrict || a.district === histDistrict).map((a) => (
                  <option key={a.id} value={a.id}>{a.name}</option>
                ))}
              </select>
            </label>
            <label>นักลงทุน
              <select value={histInvestorId} onChange={(e) => setHistInvestorId(e.target.value)}>
                <option value="">ทั้งหมด</option>
                {data.investors.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
              </select>
            </label>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <button type="button" className="sm" onClick={() => setRange([todayStr, todayStr])}>วันนี้</button>
              <button type="button" className="sm" onClick={() => setRange(weekRange())}>สัปดาห์นี้</button>
              <button type="button" className="sm" onClick={() => {
                const now = new Date();
                setRange([ymd(new Date(now.getFullYear(), now.getMonth(), 1)), ymd(new Date(now.getFullYear(), now.getMonth() + 1, 0))]);
              }}>เดือนนี้</button>
            </div>
          </div>

          {historyData.byDistrict.length > 0 && (
            <div className="card">
              <div className="head">
                <h3>เปรียบเทียบยอดเก็บแยกตามเขต</h3>
                <span className="badge">{from} – {to}</span>
              </div>
              <div style={{ height: 240 }}>
                <ResponsiveContainer>
                  <BarChart data={historyData.byDistrict}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                    <XAxis dataKey="district" tick={{ fill: '#64748b', fontSize: 12 }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fill: '#64748b', fontSize: 12 }} axisLine={false} tickLine={false} />
                    <Tooltip contentStyle={{ borderRadius: 10, border: '1px solid #e2e8f0' }} />
                    <Bar dataKey="collected" name="ยอดรับรวม" fill="#4f46e5" radius={[8, 8, 0, 0]} maxBarSize={50} />
                    <Bar dataKey="interest" name="กำไรเกินทุน" fill="#10b981" radius={[8, 8, 0, 0]} maxBarSize={50} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}

          <div className="card">
            <h3>ประวัติการรับเงินย้อนหลัง ({historyData.inRangePays.length} รายการ)</h3>
            {historyData.inRangePays.length === 0 ? (
              <p className="muted" style={{ margin: 0 }}>ไม่พบรายการรับเงินในช่วงวันที่ที่เลือก</p>
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>วันที่</th>
                      <th>ลูกหนี้</th>
                      <th>สายเก็บเงิน</th>
                      <th>นักลงทุน</th>
                      <th>ยอดรับจริง</th>
                      <th>หักต้นจริง</th>
                    </tr>
                  </thead>
                  <tbody>
                    {historyData.inRangePays.map((p) => {
                      const d = data.debts.find((x) => x.id === p.debt_id);
                      const ag = d?.agent_id ? data.agents.find((a) => a.id === d.agent_id) : undefined;
                      const inv = d?.investor_id ? data.investors.find((i) => i.id === d.investor_id) : undefined;
                      return (
                        <tr key={p.id}>
                          <td><b>{p.pay_date}</b></td>
                          <td><b>{d?.debtor_name ?? '-'}</b></td>
                          <td>{ag ? `${ag.name} (${ag.district})` : '-'}</td>
                          <td>{inv?.name ?? '-'}</td>
                          <td style={{ color: '#047857', fontWeight: 600 }}>{fmt(p.amount_paid)}</td>
                          <td>{p.principal_part > 0 ? <span className="badge info">{fmt(p.principal_part)}</span> : <span className="muted">-</span>}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}

      {/* Clean Modal for Custom Amount / Close Loan / Skip Reason */}
      {actionModal && (
        <div className="overlay" onClick={() => setActionModal(null)}>
          <div className="modal" style={{ maxWidth: 420 }} onClick={(e) => e.stopPropagation()}>
            <div className="head">
              <div>
                <h3 style={{ margin: 0 }}>{actionModal.debt.debtor_name}</h3>
                <span className="muted" style={{ fontSize: 13 }}>
                  วันที่ {formatThaiCheckDate(checkDate)} · ต้นเหลือ {fmt(actionModal.actualRemaining)} ฿
                </span>
              </div>
              <button type="button" className="sm" onClick={() => setActionModal(null)}>ปิด</button>
            </div>

            <div className="tabs" style={{ marginBottom: 14 }}>
              <button
                type="button"
                className={`tab sm ${actionModal.mode === 'pay' ? 'active' : ''}`}
                style={{ flex: 1, justifyContent: 'center' }}
                onClick={() => setActionModal({ ...actionModal, mode: 'pay' })}
              >
                ระบุยอดรับ / หักต้น
              </button>
              <button
                type="button"
                className={`tab sm ${actionModal.mode === 'skip' ? 'active' : ''}`}
                style={{ flex: 1, justifyContent: 'center' }}
                onClick={() => setActionModal({ ...actionModal, mode: 'skip' })}
              >
                เก็บไม่ได้ / ขอเลื่อน
              </button>
            </div>

            {actionModal.mode === 'pay' ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                {actionModal.actualRemaining > 0 && (
                  <button
                    type="button"
                    className="sm"
                    style={{ width: '100%', padding: '10px 12px', borderColor: '#0284c7', background: '#f0f9ff', color: '#0369a1', fontWeight: 600 }}
                    onClick={() => {
                      const base = actionModal.due + actionModal.carryOver;
                      setActionModal({
                        ...actionModal,
                        principalPaid: String(actionModal.actualRemaining),
                        amount: String(base + actionModal.actualRemaining),
                      });
                    }}
                  >
                    ⚡ กดเพื่อปิดบัญชีทั้งหมด ({fmt(actionModal.due + actionModal.carryOver + actionModal.actualRemaining)} ฿)
                  </button>
                )}

                <label>
                  หักต้นจริง (ถ้าลูกค้าจ่ายคืนต้น)
                  <input
                    type="number"
                    min="0"
                    placeholder="0"
                    value={actionModal.principalPaid}
                    onChange={(e) => {
                      const pVal = e.target.value;
                      const pNum = Number(pVal || 0);
                      const base = actionModal.due > 0 ? actionModal.due : actionModal.carryOver;
                      setActionModal({
                        ...actionModal,
                        principalPaid: pVal,
                        amount: String(base + pNum),
                      });
                    }}
                  />
                </label>

                <label>
                  ยอดเงินที่รับโอนจริงรวมทั้งหมด (บาท)
                  <input
                    type="number"
                    min="0"
                    value={actionModal.amount}
                    onChange={(e) => setActionModal({ ...actionModal, amount: e.target.value })}
                  />
                </label>

                <div className="row end" style={{ marginTop: 6 }}>
                  <button type="button" onClick={() => setActionModal(null)}>ยกเลิก</button>
                  <button
                    type="button"
                    className="primary"
                    disabled={busyId === actionModal.debt.id || !(Number(actionModal.amount) > 0)}
                    onClick={() => quickPay(
                      actionModal.debt,
                      actionModal.due,
                      Number(actionModal.amount),
                      actionModal.principalPaid.trim() !== '' ? Math.max(0, Number(actionModal.principalPaid)) : undefined,
                    )}
                  >
                    บันทึกยอดรับ {fmt(Number(actionModal.amount || 0))} ฿
                  </button>
                </div>
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {PRESETS.map((p) => (
                    <button
                      key={p}
                      type="button"
                      className={`tab sm ${actionModal.reason === p ? 'active' : ''}`}
                      onClick={() => setActionModal({ ...actionModal, reason: p })}
                    >
                      {p}
                    </button>
                  ))}
                </div>
                <label>
                  เหตุผลที่เก็บไม่ได้
                  <input
                    placeholder="พิมพ์เหตุผล…"
                    value={actionModal.reason}
                    onChange={(e) => setActionModal({ ...actionModal, reason: e.target.value })}
                  />
                </label>
                <div className="row end" style={{ marginTop: 6 }}>
                  <button type="button" onClick={() => setActionModal(null)}>ยกเลิก</button>
                  <button
                    type="button"
                    className="primary"
                    disabled={busyId === actionModal.debt.id}
                    onClick={() => markSkip(actionModal.debt, actionModal.reason)}
                  >
                    บันทึกเหตุการณ์
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
