import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { Data } from '../lib/useData';
import { supabase, fmt } from '../lib/supabase';
import { buildPrincipalFirstSchedule, ymd } from '../lib/calc';
import { recomputeDebtPayments } from '../lib/payments';
import { IconCopy, IconEdit, IconPlus, IconTrash } from '../components/Icons';
import ConfirmDeleteModal from '../components/ConfirmDeleteModal';

const DAYS = ['อา', 'จ', 'อ', 'พ', 'พฤ', 'ศ', 'ส'];

const THAI_INIT: Record<string, string> = {
  ก: 'K', ข: 'K', ฃ: 'K', ค: 'K', ฅ: 'K', ฆ: 'K', ง: 'N',
  จ: 'J', ฉ: 'C', ช: 'C', ซ: 'S', ฌ: 'C', ญ: 'Y',
  ฎ: 'D', ฏ: 'T', ฐ: 'T', ฑ: 'T', ฒ: 'T', ณ: 'N',
  ด: 'D', ต: 'T', ถ: 'T', ท: 'T', ธ: 'T', น: 'N',
  บ: 'B', ป: 'P', ผ: 'P', ฝ: 'F', พ: 'P', ฟ: 'F', ภ: 'P', ม: 'M',
  ย: 'Y', ร: 'R', ล: 'L', ว: 'W', ศ: 'S', ษ: 'S', ส: 'S', ห: 'H', ฬ: 'L', อ: 'A', ฮ: 'H',
};

function agentPrefix(agentName?: string): string {
  if (!agentName) return 'HP';
  const clean = agentName.trim();
  const eng = clean.replace(/[^a-zA-Z]/g, '').toUpperCase();
  if (eng.length >= 2) return eng.slice(0, 2);
  let out = '';
  for (const ch of clean) {
    if (THAI_INIT[ch]) out += THAI_INIT[ch];
    if (out.length >= 2) break;
  }
  return out.length >= 2 ? out : out.length === 1 ? `${out}P` : 'HP';
}

function nextDebtorName(list: { debtor_name: string }[], agentName?: string): string {
  const prefix = agentPrefix(agentName);
  const re = new RegExp(`^${prefix}(\\d+)$`, 'i');
  const used = new Set<number>();
  for (const item of list) {
    const m = re.exec(item.debtor_name.trim());
    if (m) {
      const n = Number(m[1]);
      if (Number.isInteger(n) && n > 0) used.add(n);
    }
  }
  let n = 1;
  while (used.has(n)) n++;
  return `${prefix}${String(n).padStart(2, '0')}`;
}

interface LoanForm {
  id?: string;
  debtor_name: string;
  principal: string;
  daily_interest: string;
  agent_id: string;
  investor_id: string;
  start_date: string;
  off_weekdays: number[];
}

export default function Debtors({ data }: { data: Data }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const [search, setSearch] = useState('');
  const [district, setDistrict] = useState('');
  const [agentId, setAgentId] = useState(() => searchParams.get('agent') ?? '');
  const [investorId, setInvestorId] = useState('');
  const [status, setStatus] = useState<'all' | 'unpaid' | 'paidOff' | 'actualPrincipal'>('all');
  const [modalDebtId, setModalDebtId] = useState('');

  // Add / Edit Loan Modal
  const [formOpen, setFormOpen] = useState<LoanForm | null>(null);
  const [saving, setSaving] = useState(false);

  // Delete confirmation
  const [pendingDel, setPendingDel] = useState<{ id: string; label: string } | null>(null);
  const cancelDel = useCallback(() => setPendingDel(null), []);

  useEffect(() => {
    const qAgent = searchParams.get('agent');
    const qAdd = searchParams.get('add');
    if (qAgent !== null) setAgentId(qAgent);
    if (qAdd === '1') {
      const today = ymd(new Date());
      const initAgentId = qAgent || (data.agents[0]?.id ?? '');
      const initAgentName = data.agents.find((a) => a.id === initAgentId)?.name;
      setFormOpen({
        debtor_name: nextDebtorName(data.debts, initAgentName),
        principal: '',
        daily_interest: '',
        agent_id: initAgentId,
        investor_id: '',
        start_date: today,
        off_weekdays: [],
      });
      setSearchParams(qAgent ? { agent: qAgent } : {}, { replace: true });
    }
  }, [searchParams, data.debts, data.agents, setSearchParams]);

  const districts = [...new Set(data.agents.map((a) => a.district))];

  function openNewLoan() {
    const today = ymd(new Date());
    const initAgentId = agentId || (data.agents[0]?.id ?? '');
    const initAgentName = data.agents.find((a) => a.id === initAgentId)?.name;
    setFormOpen({
      debtor_name: nextDebtorName(data.debts, initAgentName),
      principal: '',
      daily_interest: '',
      agent_id: initAgentId,
      investor_id: investorId || '',
      start_date: today,
      off_weekdays: [],
    });
  }

  async function saveLoan() {
    if (!formOpen) return;
    const principal = Number(formOpen.principal);
    const daily = Number(formOpen.daily_interest);
    if (!formOpen.debtor_name.trim() || !(principal > 0) || daily < 0) {
      return alert('กรุณากรอกชื่อลูกหนี้ เงินต้น และดอกต่อวันให้ถูกต้อง');
    }
    setSaving(true);
    const payload = {
      debtor_name: formOpen.debtor_name.trim(),
      principal,
      daily_interest: daily,
      agent_id: formOpen.agent_id || null,
      investor_id: formOpen.investor_id || null,
      start_date: formOpen.start_date,
      off_weekdays: formOpen.off_weekdays,
    };

    if (formOpen.id) {
      const { error } = await supabase.from('debts').update(payload).eq('id', formOpen.id);
      if (error) { setSaving(false); return alert(error.message); }
      await recomputeDebtPayments(formOpen.id, principal, data.payments, data.rules);
    } else {
      const { error } = await supabase.from('debts').insert(payload);
      if (error) { setSaving(false); return alert(error.message); }
    }
    setSaving(false);
    setFormOpen(null);
    data.reload();
  }

  async function confirmDelete() {
    if (!pendingDel) return;
    const { error } = await supabase.from('debts').delete().eq('id', pendingDel.id);
    if (error) return alert(error.message);
    setPendingDel(null);
    data.reload();
  }

  const items = useMemo(() => {
    return data.debts.map((d) => {
      const ag = d.agent_id ? data.agents.find((a) => a.id === d.agent_id) : undefined;
      const inv = d.investor_id ? data.investors.find((i) => i.id === d.investor_id) : undefined;
      const mine = data.payments.filter((p) => p.debt_id === d.id).sort((a, b) => a.pay_date.localeCompare(b.pay_date));
      const rows = buildPrincipalFirstSchedule(d.principal, mine);
      const last = rows[rows.length - 1];

      const remaining = last ? last.principal_after : d.principal;
      const profit = last ? last.cum_interest : 0;
      const pct = last ? last.interest_pct : 0;
      const totalPaid = mine.reduce((s, p) => s + p.amount_paid, 0);

      const actualPaid = Math.min(d.principal, mine.reduce((s, p) => s + p.principal_part, 0));
      const actualRemaining = Math.max(0, d.principal - actualPaid);

      let runningActual = d.principal;
      const actualByDate = new Map<string, { paid: number; remaining: number }>();
      for (const p of mine) {
        const pp = Math.min(runningActual, Math.max(0, p.principal_part));
        runningActual = Math.max(0, runningActual - pp);
        actualByDate.set(p.pay_date, { paid: pp, remaining: runningActual });
      }

      const skips = data.skips
        .filter((s) => s.debt_id === d.id || (d.agent_id !== null && s.agent_id === d.agent_id))
        .sort((a, b) => b.pay_date.localeCompare(a.pay_date));

      return {
        d,
        ag,
        inv,
        rows,
        skips,
        remaining,
        profit,
        pct,
        totalPaid,
        actualPaid,
        actualRemaining,
        actualByDate,
        isPaidOff: remaining === 0 && d.principal > 0,
      };
    });
  }, [data]);

  const filtered = items.filter((item) => {
    const q = search.trim().toLowerCase();
    if (q && !item.d.debtor_name.toLowerCase().includes(q) && !(item.ag?.name ?? '').toLowerCase().includes(q)) return false;
    if (district && item.ag?.district !== district) return false;
    if (agentId && item.d.agent_id !== agentId) return false;
    if (investorId && item.d.investor_id !== investorId) return false;
    if (status === 'unpaid' && item.isPaidOff) return false;
    if (status === 'paidOff' && !item.isPaidOff) return false;
    if (status === 'actualPrincipal' && item.actualPaid <= 0) return false;
    return true;
  });

  const totals = useMemo(() => {
    const principal = filtered.reduce((s, x) => s + x.d.principal, 0);
    const actualRemaining = filtered.reduce((s, x) => s + x.actualRemaining, 0);
    const actualPaid = filtered.reduce((s, x) => s + x.actualPaid, 0);
    const remaining = filtered.reduce((s, x) => s + x.remaining, 0);
    const profit = filtered.reduce((s, x) => s + x.profit, 0);
    const paidOffCount = filtered.filter((x) => x.isPaidOff).length;
    return { principal, actualRemaining, actualPaid, remaining, profit, paidOffCount };
  }, [filtered]);

  const active = modalDebtId ? items.find((x) => x.d.id === modalDebtId) : undefined;

  return (
    <div>
      <div className="page-header">
        <div>
          <h2>ลูกหนี้ &amp; สัญญา</h2>
          <div className="page-sub">เพิ่ม แก้ไข และติดตามเงินต้นของลูกหนี้ทุกสายในหน้าเดียว</div>
        </div>
        <button className="primary" onClick={openNewLoan}>
          <IconPlus width={16} height={16} /> เพิ่มลูกหนี้ใหม่
        </button>
      </div>

      <div className="card">
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 12 }}>
          <label>ค้นหาชื่อลูกหนี้ / พนักงาน
            <input placeholder="พิมพ์ชื่อ…" value={search} onChange={(e) => setSearch(e.target.value)} />
          </label>
          <label>เขต
            <select value={district} onChange={(e) => { setDistrict(e.target.value); setAgentId(''); }}>
              <option value="">ทุกเขต</option>
              {districts.map((dist) => <option key={dist} value={dist}>{dist}</option>)}
            </select>
          </label>
          <label>สายเก็บเงิน (พนักงานเขต)
            <select value={agentId} onChange={(e) => setAgentId(e.target.value)}>
              <option value="">ทุกสาย</option>
              {data.agents.filter((a) => !district || a.district === district).map((a) => (
                <option key={a.id} value={a.id}>{a.name} ({a.district})</option>
              ))}
            </select>
          </label>
          <label>นักลงทุน
            <select value={investorId} onChange={(e) => setInvestorId(e.target.value)}>
              <option value="">ทุกคน</option>
              {data.investors.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
            </select>
          </label>
          <label>สถานะสัญญา
            <select value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
              <option value="all">ทั้งหมด ({items.length})</option>
              <option value="unpaid">กำลังผ่อน (ยังไม่คืนทุน)</option>
              <option value="paidOff">คืนทุนแล้ว (มีกำไร)</option>
              <option value="actualPrincipal">มีการจ่ายหักต้นจริง</option>
            </select>
          </label>
        </div>
      </div>

      <div className="stats">
        <div className="stat-card">
          <small>ต้นปล่อยกู้รวม ({filtered.length} สัญญา)</small>
          <b>{fmt(totals.principal)}</b>
        </div>
        <div className="stat-card">
          <small>ต้นจริงคงเหลือ</small>
          <b>{fmt(totals.actualRemaining)}</b>
          {totals.actualPaid > 0 && <div className="inv-stat-sub">ลูกค้าจ่ายต้นจริงแล้ว {fmt(totals.actualPaid)}</div>}
        </div>
        <div className="stat-card info">
          <small>คงเหลือ (หักทุกยอดเข้าระบบ)</small>
          <b>{fmt(totals.remaining)}</b>
          <div className="inv-stat-sub">หักจากยอดรับแล้ว {fmt(totals.principal - totals.remaining)}</div>
        </div>
        <div className="stat-card success">
          <small>กำไรเกินทุนรวม</small>
          <b>{fmt(totals.profit)}</b>
          <div className="inv-stat-sub">คืนทุนครบแล้ว {totals.paidOffCount} / {filtered.length} สัญญา</div>
        </div>
      </div>

      <div className="card">
        {filtered.length === 0 ? (
          <p className="muted" style={{ margin: 0 }}>ไม่พบรายการลูกหนี้ กดปุ่ม <b>+ เพิ่มลูกหนี้ใหม่</b> ด้านบนเพื่อเริ่มสร้างสัญญา</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>ลูกหนี้</th>
                  <th className="hide-mobile">สายเก็บเงิน</th>
                  <th className="hide-mobile">นักลงทุน</th>
                  <th className="hide-mobile">ต้นปล่อยกู้</th>
                  <th className="hide-mobile">ดอก/วัน</th>
                  <th>ต้นจริงคงเหลือ</th>
                  <th className="hide-mobile">คงเหลือ (หักทุกยอด)</th>
                  <th>กำไรเกินทุน</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {filtered.map((item) => {
                  const paidPct = item.d.principal > 0 ? Math.min(100, ((item.d.principal - item.remaining) / item.d.principal) * 100) : 0;
                  return (
                    <tr key={item.d.id}>
                      <td>
                        <b>{item.d.debtor_name}</b>
                        <div className="muted hide-mobile" style={{ fontSize: 12 }}>
                          เริ่ม {item.d.start_date}
                          {item.d.off_weekdays.length > 0 ? ` · หยุด ${[...item.d.off_weekdays].sort().map((i) => DAYS[i]).join(',')}` : ''}
                        </div>
                      </td>
                      <td className="hide-mobile">
                        {item.ag ? (
                          <>
                            <span className="badge">{item.ag.name}</span>{' '}
                            <span className="muted" style={{ fontSize: 12.5 }}>{item.ag.district}</span>
                          </>
                        ) : <span className="muted">ไม่ระบุ</span>}
                      </td>
                      <td className="hide-mobile">{item.inv?.name ?? <span className="muted">-</span>}</td>
                      <td className="hide-mobile">{fmt(item.d.principal)}</td>
                      <td className="hide-mobile">{fmt(item.d.daily_interest)}</td>
                      <td>
                        <b>{fmt(item.actualRemaining)}</b>
                        {item.actualPaid > 0 && (
                          <div className="hide-mobile"><span className="badge info" style={{ fontSize: 11 }}>หักต้นจริง -{fmt(item.actualPaid)}</span></div>
                        )}
                      </td>
                      <td className="hide-mobile" style={{ minWidth: 135 }}>
                        <div>
                          <b>{fmt(item.remaining)}</b>{' '}
                          <span className="muted" style={{ fontSize: 12 }}>({paidPct.toFixed(0)}%)</span>
                        </div>
                        <div className="bar"><i style={{ width: `${paidPct}%` }} /></div>
                      </td>
                      <td>
                        {item.isPaidOff ? (
                          <div>
                            <b style={{ color: '#047857' }}>+{fmt(item.profit)}</b>{' '}
                            <span className="badge success">คืนทุนแล้ว</span>
                          </div>
                        ) : (
                          <span className="muted" style={{ fontSize: 12.5 }}>รอคืนทุนอีก {fmt(item.remaining)}</span>
                        )}
                      </td>
                      <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                        <div style={{ display: 'inline-flex', gap: 6 }}>
                          <button type="button" className="sm" onClick={() => setModalDebtId(item.d.id)}>ประวัติ</button>
                          <button
                            type="button"
                            className="sm"
                            title="คัดลอกเป็นสัญญาใหม่"
                            onClick={() => {
                              const today = ymd(new Date());
                              setFormOpen({
                                debtor_name: nextDebtorName(data.debts),
                                principal: String(item.d.principal),
                                daily_interest: String(item.d.daily_interest),
                                agent_id: item.d.agent_id ?? '',
                                investor_id: item.d.investor_id ?? '',
                                start_date: today,
                                off_weekdays: item.d.off_weekdays,
                              });
                            }}
                          >
                            <IconCopy width={14} height={14} />
                          </button>
                          <button
                            type="button"
                            className="sm"
                            title="แก้ไขสัญญา"
                            onClick={() => setFormOpen({
                              id: item.d.id,
                              debtor_name: item.d.debtor_name,
                              principal: String(item.d.principal),
                              daily_interest: String(item.d.daily_interest),
                              agent_id: item.d.agent_id ?? '',
                              investor_id: item.d.investor_id ?? '',
                              start_date: item.d.start_date,
                              off_weekdays: item.d.off_weekdays,
                            })}
                          >
                            <IconEdit width={14} height={14} />
                          </button>
                          <button
                            type="button"
                            className="sm danger"
                            title="ลบสัญญา"
                            onClick={() => setPendingDel({ id: item.d.id, label: `ลูกหนี้ "${item.d.debtor_name}"` })}
                          >
                            <IconTrash width={14} height={14} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Modal: เพิ่ม / แก้ไขสัญญา */}
      {formOpen && (
        <div className="overlay" onClick={() => setFormOpen(null)}>
          <div className="modal" style={{ maxWidth: 560 }} onClick={(e) => e.stopPropagation()}>
            <div className="head">
              <h3 style={{ margin: 0 }}>{formOpen.id ? 'แก้ไขข้อมูลสัญญา' : 'เพิ่มลูกหนี้ / สัญญาใหม่'}</h3>
              <button type="button" className="sm" onClick={() => setFormOpen(null)}>ปิด</button>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 12 }}>
              <label>ชื่อลูกหนี้ / รหัสสัญญา
                <input value={formOpen.debtor_name} onChange={(e) => setFormOpen({ ...formOpen, debtor_name: e.target.value })} />
              </label>
              <label>วันที่เริ่มสัญญา
                <input
                  type="date"
                  value={formOpen.start_date}
                  onChange={(e) => setFormOpen({ ...formOpen, start_date: e.target.value })}
                />
              </label>
              <label>เงินต้นปล่อยกู้ (บาท)
                <input type="number" min="1" placeholder="เช่น 5000" value={formOpen.principal} onChange={(e) => setFormOpen({ ...formOpen, principal: e.target.value })} />
              </label>
              <label>ดอกเบี้ยต่อวัน (บาท)
                <input type="number" min="0" placeholder="เช่น 100" value={formOpen.daily_interest} onChange={(e) => setFormOpen({ ...formOpen, daily_interest: e.target.value })} />
              </label>
              <label>สายเก็บเงิน (พนักงานเขต)
                <select
                  value={formOpen.agent_id}
                  onChange={(e) => {
                    const nextAgId = e.target.value;
                    const nextAgName = data.agents.find((a) => a.id === nextAgId)?.name;
                    setFormOpen({
                      ...formOpen,
                      agent_id: nextAgId,
                      debtor_name: !formOpen.id && /^[A-Z]{2}\d+$/.test(formOpen.debtor_name.trim())
                        ? nextDebtorName(data.debts, nextAgName)
                        : formOpen.debtor_name,
                    });
                  }}
                >
                  <option value="">ไม่ระบุสาย</option>
                  {data.agents.map((a) => <option key={a.id} value={a.id}>{a.name} · เขต {a.district}</option>)}
                </select>
              </label>
              <label>ผูกกับนักลงทุน (ไม่บังคับ)
                <select value={formOpen.investor_id} onChange={(e) => setFormOpen({ ...formOpen, investor_id: e.target.value })}>
                  <option value="">ยังไม่ผูกนักลงทุน</option>
                  {data.investors.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
                </select>
              </label>
            </div>

            <div style={{ marginTop: 14 }}>
              <span style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--text-muted)', display: 'block', marginBottom: 6 }}>
                วันหยุดเก็บประจำสัปดาห์ (ไม่ติ๊ก = เก็บทุกวัน)
              </span>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {DAYS.map((n, i) => (
                  <label key={i} className="chk">
                    <input
                      type="checkbox"
                      checked={formOpen.off_weekdays.includes(i)}
                      onChange={(e) => setFormOpen({
                        ...formOpen,
                        off_weekdays: e.target.checked
                          ? [...formOpen.off_weekdays, i]
                          : formOpen.off_weekdays.filter((x) => x !== i),
                      })}
                    />
                    {n}
                  </label>
                ))}
              </div>
            </div>

            <div className="row end" style={{ marginTop: 18 }}>
              <button type="button" onClick={() => setFormOpen(null)} disabled={saving}>ยกเลิก</button>
              <button type="button" className="primary" onClick={saveLoan} disabled={saving}>
                {saving ? 'กำลังบันทึก…' : formOpen.id ? 'บันทึกการแก้ไข' : 'สร้างสัญญา'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: ประวัติการชำระรายงวด */}
      {active && (
        <div className="overlay" onClick={() => setModalDebtId('')}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="head">
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <h3 style={{ margin: 0 }}>{active.d.debtor_name}</h3>
                  {active.ag && <span className="badge">{active.ag.name} · เขต {active.ag.district}</span>}
                  {active.inv && <span className="badge muted">นักลงทุน: {active.inv.name}</span>}
                </div>
                <span className="muted" style={{ fontSize: 13 }}>
                  เริ่ม {active.d.start_date} · ดอกวันละ {fmt(active.d.daily_interest)} บาท · รับสะสมทั้งหมด {fmt(active.totalPaid)} บาท
                </span>
              </div>
              <button type="button" className="sm" onClick={() => setModalDebtId('')}>ปิด</button>
            </div>

            <div className="inv-debt-metrics" style={{ padding: 0, marginBottom: 14 }}>
              <div><small>ต้นปล่อยกู้</small><b>{fmt(active.d.principal)}</b></div>
              <div>
                <small>ต้นจริงคงเหลือ</small>
                <b>{fmt(active.actualRemaining)}</b>
                {active.actualPaid > 0 && <div className="muted" style={{ fontSize: 11.5 }}>หักต้นจริง -{fmt(active.actualPaid)}</div>}
              </div>
              <div><small>คงเหลือ (หักทุกยอด)</small><b style={{ color: '#0369a1' }}>{fmt(active.remaining)}</b></div>
              <div><small>กำไรเกินทุน</small><b style={{ color: '#047857' }}>{fmt(active.profit)}</b></div>
            </div>

            <strong style={{ fontSize: 13.5 }}>ประวัติการชำระ ({active.rows.length} งวด)</strong>
            {active.rows.length === 0 ? (
              <p className="muted">ยังไม่มีประวัติการชำระ</p>
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>วันที่</th>
                      <th>ยอดรับ</th>
                      <th>หักต้นจริง</th>
                      <th>ต้นจริงคงเหลือ</th>
                      <th>คงเหลือ (หักทุกยอด)</th>
                      <th>กำไรเกินทุน</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[...active.rows].reverse().map((r) => {
                      const act = active.actualByDate.get(r.pay_date);
                      return (
                        <tr key={r.pay_date}>
                          <td>{r.pay_date}</td>
                          <td>{fmt(r.amount_paid)}</td>
                          <td>{act && act.paid > 0 ? <span className="badge info">{fmt(act.paid)}</span> : '0'}</td>
                          <td><b>{fmt(act ? act.remaining : active.d.principal)}</b></td>
                          <td><b>{fmt(r.principal_after)}</b></td>
                          <td style={{ color: r.interest_part > 0 ? '#047857' : undefined }}>{fmt(r.interest_part)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {active.skips.length > 0 && (
              <div style={{ marginTop: 14 }}>
                <strong style={{ fontSize: 13.5 }}>วันที่เก็บไม่ได้ / เหตุการณ์</strong>
                <ul className="list-clean">
                  {active.skips.map((s) => (
                    <li key={s.id}>
                      <span>{s.pay_date}</span>
                      <span className="badge warning">{s.reason}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </div>
      )}

      <ConfirmDeleteModal
        message={pendingDel ? `ต้องการลบสัญญาของ ${pendingDel.label} และประวัติการจ่ายทั้งหมดใช่หรือไม่?` : null}
        onConfirm={confirmDelete}
        onCancel={cancelDel}
      />
    </div>
  );
}
