import { useState } from 'react';
import type { Data } from '../lib/useData';
import { supabase, fmt } from '../lib/supabase';
import { isCollectDay, weekRange, ymd } from '../lib/calc';
import { savePayment } from '../lib/payments';

const PRESETS = ['ทัวร์ลง ไม่สามารถไปตามนัดได้', 'ลูกหนี้เกิดอุบัติเหตุ', 'เกิดไฟไหม้'];
const DAY_FULL = ['วันอาทิตย์', 'วันจันทร์', 'วันอังคาร', 'วันพุธ', 'วันพฤหัสบดี', 'วันศุกร์', 'วันเสาร์'];

interface St {
  paid: boolean;
  partial: boolean;
  amount: string;
  principalPaid: string;
  skip: boolean;
  preset: string;
  custom: string;
}

export default function CheckModal({ data, initialAgentId, onClose }: { data: Data; initialAgentId?: string; onClose: () => void }) {
  const [date, setDate] = useState(ymd(new Date()));
  const [agentId, setAgentId] = useState(initialAgentId || (data.agents[0]?.id ?? ''));
  const [st, setSt] = useState<Record<string, St>>({});
  const [allSkip, setAllSkip] = useState({ enabled: false, preset: PRESETS[0], custom: '' });
  const [busy, setBusy] = useState(false);

  const agent = data.agents.find((a) => a.id === agentId);
  const holidays = new Set(data.holidays.map((h) => h.date));
  const agentSkipped = data.skips.find((s) => s.pay_date === date && s.agent_id === agentId);

  const [dy, dm, dd] = date.split('-').map(Number);
  const dateObj = new Date(dy, dm - 1, dd);
  const weekday = dateObj.getDay();
  const [ws] = weekRange(dateObj);

  const rows = data.debts.filter((d) => d.agent_id === agentId).map((d) => {
    const skipEv = agentSkipped ?? data.skips.find((s) => s.pay_date === date && s.debt_id === d.id);
    const due = isCollectDay(date, d.off_weekdays, holidays, !!skipEv) && date >= d.start_date ? d.daily_interest : 0;
    const done = data.payments.find((p) => p.debt_id === d.id && p.pay_date === date);

    // Unpaid balance accumulated earlier in the same Mon-Sun week before `date`
    let weekDueBefore = 0;
    let weekPaidBefore = 0;
    const [wy, wm, wd] = ws.split('-').map(Number);
    for (let i = 0; i < 7; i++) {
      const cur = ymd(new Date(wy, wm - 1, wd + i));
      if (cur >= date) break;
      if (cur < d.start_date) continue;
      const sk = data.skips.some((s) => s.pay_date === cur && (s.debt_id === d.id || s.agent_id === d.agent_id));
      if (isCollectDay(cur, d.off_weekdays, holidays, sk)) weekDueBefore += d.daily_interest;
      const p = data.payments.find((x) => x.debt_id === d.id && x.pay_date === cur);
      if (p) weekPaidBefore += p.amount_paid;
    }
    const carryOver = Math.max(0, weekDueBefore - weekPaidBefore);

    return { d, due, done, skipEv, carryOver };
  });

  const totalDueToday = rows.reduce((s, r) => s + (r.done ? 0 : r.due), 0);
  const totalCarryOver = rows.reduce((s, r) => s + (r.done ? 0 : r.carryOver), 0);

  const get = (id: string): St => st[id] ?? { paid: false, partial: false, amount: '', principalPaid: '', skip: false, preset: PRESETS[0], custom: '' };
  const patch = (id: string, p: Partial<St>) => setSt({ ...st, [id]: { ...get(id), ...p } });

  async function save() {
    setBusy(true);
    if (allSkip.enabled) {
      const reason = (allSkip.preset || allSkip.custom).trim();
      if (!reason) { alert('ระบุเหตุผลที่เก็บไม่ได้'); setBusy(false); return; }
      const targets = rows.filter((r) => r.due > 0 && !r.done).map((r) => ({ pay_date: date, agent_id: null, debt_id: r.d.id, reason }));
      if (targets.length > 0) {
        const { error } = await supabase.from('skip_events').insert(targets);
        if (error) { alert(error.message); setBusy(false); return; }
      }
      setBusy(false); data.reload(); onClose();
      return;
    }

    for (const r of rows) {
      const s = get(r.d.id);
      if (r.due === 0 && r.carryOver === 0) continue;
      if (s.skip) {
        const reason = (s.preset || s.custom).trim();
        if (!reason) { alert(`ระบุเหตุผลที่เก็บไม่ได้สำหรับ ${r.d.debtor_name}`); setBusy(false); return; }
        const { error } = await supabase.from('skip_events').insert({ pay_date: date, agent_id: null, debt_id: r.d.id, reason });
        if (error) { alert(error.message); setBusy(false); return; }
        continue;
      }
      if (!s.paid) continue;
      const defaultAmt = r.due > 0 ? r.due : r.carryOver;
      const manualPrincipal = s.principalPaid.trim() !== '' ? Math.max(0, Number(s.principalPaid)) : undefined;
      const amt = s.partial
        ? Number(s.amount)
        : defaultAmt + (manualPrincipal ?? 0);
      if (!(amt > 0)) continue;
      const { error } = await savePayment(r.d, data.payments, date, r.due, amt, data.rules, manualPrincipal);
      if (error) { alert(error.message); setBusy(false); return; }
    }
    setBusy(false); data.reload(); onClose();
  }

  return (
    <div className="overlay" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="head">
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <h3 style={{ margin: 0 }}>เช็คยอดโอน</h3>
              <span className={`badge ${weekday === 0 ? 'warning' : ''}`}>
                {DAY_FULL[weekday]} {date}
              </span>
            </div>
            {agent && <span className="muted" style={{ fontSize: 13 }}>{agent.province} · เขต {agent.district}</span>}
          </div>
          {agent && <span className="badge">{agent.name}</span>}
        </div>

        <div className="row" style={{ marginBottom: 12 }}>
          <label style={{ flex: 1, minWidth: 200 }}>เขต / พนักงาน<select value={agentId} onChange={(e) => { setAgentId(e.target.value); setSt({}); setAllSkip({ ...allSkip, enabled: false }); }}>
            {data.agents.map((a) => <option key={a.id} value={a.id}>{a.district} – {a.name}</option>)}</select></label>
          <label>วันที่<input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
        </div>

        {totalCarryOver > 0 ? (
          <div style={{
            padding: '12px 14px', borderRadius: 10, marginBottom: 12,
            background: '#fffbeb', border: '1px solid #fcd34d', color: '#92400e',
            display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap',
          }}>
            <div>
              <b style={{ fontSize: 14 }}>⚠️ แจ้งเตือน: มียอดค้างในสัปดาห์นี้ {fmt(totalCarryOver)} บาท</b>
              <div style={{ fontSize: 13 }}>
                ยอดวันนี้ {fmt(totalDueToday)} + ค้างสะสมในสัปดาห์ {fmt(totalCarryOver)} = <b>รวมต้องเก็บทั้งหมด {fmt(totalDueToday + totalCarryOver)} บาท</b>
              </div>
            </div>
            {weekday === 0 && <span className="badge warning">วันนี้วันอาทิตย์ (ปิดยอดสัปดาห์)</span>}
          </div>
        ) : rows.some((r) => r.due > 0 && !r.done) ? (
          <div style={{
            padding: '10px 14px', borderRadius: 10, marginBottom: 12,
            background: '#ecfdf5', border: '1px solid #a7f3d0', color: '#065f46', fontSize: 13.5,
          }}>
            <b>✓ ไม่มียอดค้างสะสมในสัปดาห์</b> · ยอดที่ต้องเก็บวันนี้รวม <b>{fmt(totalDueToday)} บาท</b>
          </div>
        ) : null}

        {!agentSkipped && rows.some((r) => r.due > 0 && !r.done) && (
          <div className="sub" style={{ marginBottom: 12 }}>
            <div className="row" style={{ alignItems: 'center' }}>
              <label className="chk">
                <input type="checkbox" checked={allSkip.enabled} onChange={(e) => setAllSkip({ ...allSkip, enabled: e.target.checked })} />
                <span>เก็บไม่ได้ทั้งหมด (ทั้งเขตวันนี้)</span>
              </label>
              {allSkip.enabled && (
                <>
                  <select value={allSkip.preset} onChange={(e) => setAllSkip({ ...allSkip, preset: e.target.value })}>
                    {PRESETS.map((p) => <option key={p}>{p}</option>)}
                    <option value="">ระบุเอง</option>
                  </select>
                  {allSkip.preset === '' && (
                    <input style={{ flex: 1, minWidth: 160 }} placeholder="ระบุเหตุผล…" value={allSkip.custom} onChange={(e) => setAllSkip({ ...allSkip, custom: e.target.value })} />
                  )}
                </>
              )}
            </div>
          </div>
        )}

        <div className="table-wrap">
          <table>
            <thead><tr><th>ลูกหนี้</th><th>ยอดที่ต้องโอน</th><th>โอนแล้ว</th><th>ไม่ครบ / จ่ายทบ</th><th>เก็บไม่ได้</th><th>ยอดจริง / เหตุผล</th></tr></thead>
            <tbody>{rows.map(({ d, due, done, skipEv, carryOver }) => {
              const s = get(d.id);
              const totalToClose = due + carryOver;
              const canCollect = due > 0 || carryOver > 0;
              return (
                <tr key={d.id}>
                  <td><b>{d.debtor_name}</b></td>
                  <td>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                      {due > 0 ? (
                        <div>ยอดวันนี้: <b>{fmt(due)}</b></div>
                      ) : skipEv ? (
                        <span className="badge warning" style={{ gap: 6, width: 'fit-content' }}>
                          เก็บไม่ได้: {skipEv.reason}
                          <button
                            type="button"
                            title="ยกเลิกเหตุการณ์นี้"
                            style={{ border: 'none', background: 'transparent', padding: '0 2px', color: 'inherit', fontWeight: 700, cursor: 'pointer' }}
                            onClick={async () => {
                              await supabase.from('skip_events').delete().eq('id', skipEv.id);
                              data.reload();
                            }}
                          >×</button>
                        </span>
                      ) : <span className="badge muted" style={{ width: 'fit-content' }}>วันหยุด (0)</span>}
                      {carryOver > 0 && !done && (
                        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                          <span className="badge warning">ค้างสัปดาห์ +{fmt(carryOver)}</span>
                          <span className="badge" style={{ background: '#fee2e2', color: '#b91c1c' }}>รวม {fmt(totalToClose)}</span>
                        </div>
                      )}
                    </div>
                  </td>
                  {done ? (
                    <td colSpan={4}>
                      <span className="badge success">บันทึกแล้ว {fmt(done.amount_paid)}</span>
                      {done.principal_part > 0 && (
                        <span className="badge info" style={{ marginLeft: 6 }}>หักต้นจริง {fmt(done.principal_part)}</span>
                      )}
                    </td>
                  ) : !canCollect || allSkip.enabled ? <td colSpan={4} /> : (<>
                    <td><input type="checkbox" disabled={s.skip} checked={s.paid} onChange={(e) => patch(d.id, { paid: e.target.checked, partial: e.target.checked ? s.partial : false })} /></td>
                    <td><input type="checkbox" disabled={s.skip} checked={s.partial} onChange={(e) => patch(d.id, { partial: e.target.checked, paid: e.target.checked ? true : s.paid })} /></td>
                    <td><input type="checkbox" disabled={due === 0} checked={s.skip} onChange={(e) => patch(d.id, { skip: e.target.checked, paid: e.target.checked ? false : s.paid, partial: e.target.checked ? false : s.partial })} /></td>
                    <td>
                      {s.skip ? (
                        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                          <select value={s.preset} onChange={(e) => patch(d.id, { preset: e.target.value })}>
                            {PRESETS.map((p) => <option key={p}>{p}</option>)}
                            <option value="">ระบุเอง</option>
                          </select>
                          {s.preset === '' && (
                            <input style={{ width: 130 }} placeholder="ระบุเหตุผล" value={s.custom} onChange={(e) => patch(d.id, { custom: e.target.value })} />
                          )}
                        </div>
                      ) : s.paid ? (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                          {s.partial && (
                            <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                              <input type="number" min="0" style={{ width: 110 }} placeholder="ยอดรับจริง" value={s.amount} onChange={(e) => patch(d.id, { amount: e.target.value })} />
                              {carryOver > 0 && (
                                <button type="button" className="sm" onClick={() => patch(d.id, { amount: String(totalToClose) })}>
                                  ใส่ยอดรวม {fmt(totalToClose)}
                                </button>
                              )}
                            </div>
                          )}
                          <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                            <input
                              type="number"
                              min="0"
                              style={{ width: 110 }}
                              placeholder="หักต้นจริง (0)"
                              value={s.principalPaid}
                              onChange={(e) => patch(d.id, { principalPaid: e.target.value })}
                            />
                            {Number(s.principalPaid) > 0 && (
                              <span className="muted" style={{ fontSize: 12 }}>
                                รวมรับ {fmt((s.partial ? Number(s.amount || 0) : (due > 0 ? due : carryOver) + Number(s.principalPaid)))}
                              </span>
                            )}
                          </div>
                        </div>
                      ) : null}
                    </td>
                  </>)}
                </tr>
              );
            })}
            </tbody>
          </table>
        </div>
        {rows.length === 0 && <p className="muted">เขตนี้ยังไม่มีลูกหนี้</p>}
        <div className="row end">
          <button onClick={onClose}>ยกเลิก</button>
          <button className="primary" disabled={busy} onClick={save}>{busy ? 'กำลังบันทึก…' : 'บันทึกยอด'}</button>
        </div>
      </div>
    </div>
  );
}
