import { useMemo, useState } from 'react';
import type { Data } from '../lib/useData';
import { fmt } from '../lib/supabase';
import { isCollectDay, weekRange, ymd } from '../lib/calc';

type StatusKey = '' | 'paid' | 'partial' | 'skipped' | 'off' | 'pending';

export default function Collections({ data }: { data: Data }) {
  const [[from, to], setRange] = useState(weekRange());
  const [district, setDistrict] = useState('');
  const [agentId, setAgentId] = useState('');
  const [investorId, setInvestorId] = useState('');
  const [status, setStatus] = useState<StatusKey>('');
  const [search, setSearch] = useState('');

  const districts = [...new Set(data.agents.map((a) => a.district))];

  const rows = useMemo(() => {
    const holidays = new Set(data.holidays.map((h) => h.date));
    const list: {
      key: string;
      date: string;
      debtor: string;
      district: string;
      agentName: string;
      investorName: string;
      due: number;
      paid: number;
      principalPaid: number;
      offNote: string;
      statusKey: Exclude<StatusKey, ''>;
      statusText: string;
      badgeCls: string;
    }[] = [];

    if (!from || !to || from > to) return list;

    const [fy, fm, fd] = from.split('-').map(Number);
    const [ty, tm, td] = to.split('-').map(Number);
    const end = new Date(ty, tm - 1, td);
    const dates: string[] = [];
    for (let cur = new Date(fy, fm - 1, fd); cur <= end && dates.length < 90; cur = new Date(cur.getFullYear(), cur.getMonth(), cur.getDate() + 1)) {
      dates.push(ymd(cur));
    }

    for (const date of dates.reverse()) {
      for (const d of data.debts) {
        if (date < d.start_date) continue;
        const ag = d.agent_id ? data.agents.find((a) => a.id === d.agent_id) : undefined;
        const inv = d.investor_id ? data.investors.find((i) => i.id === d.investor_id) : undefined;

        if (district && ag?.district !== district) continue;
        if (agentId && d.agent_id !== agentId) continue;
        if (investorId && d.investor_id !== investorId) continue;
        if (search.trim() && !d.debtor_name.toLowerCase().includes(search.trim().toLowerCase())) continue;

        const skipEv = data.skips.find((s) => s.pay_date === date && (s.debt_id === d.id || (d.agent_id !== null && s.agent_id === d.agent_id)));
        const collectable = isCollectDay(date, d.off_weekdays, holidays, !!skipEv);
        const due = collectable ? d.daily_interest : 0;
        const pay = data.payments.find((p) => p.debt_id === d.id && p.pay_date === date);
        const paid = pay ? pay.amount_paid : 0;
        const principalPaid = pay ? pay.principal_part : 0;

        let statusKey: Exclude<StatusKey, ''>;
        let statusText: string;
        let badgeCls: string;

        if (pay) {
          const baseDue = pay.amount_due || due;
          if (paid > baseDue) {
            statusKey = 'paid';
            statusText = `จ่ายทบ (+${fmt(paid - baseDue)})`;
            badgeCls = 'success';
          } else if (paid >= baseDue) {
            statusKey = 'paid';
            statusText = 'โอนครบ';
            badgeCls = 'success';
          } else {
            statusKey = 'partial';
            statusText = `โอนไม่ครบ (ขาด ${fmt(baseDue - paid)})`;
            badgeCls = 'warning';
          }
        } else if (skipEv) {
          statusKey = 'skipped';
          statusText = `เก็บไม่ได้: ${skipEv.reason}`;
          badgeCls = 'warning';
        } else if (!collectable) {
          statusKey = 'off';
          statusText = holidays.has(date) ? 'วันหยุดระบบ' : 'วันหยุดเก็บ';
          badgeCls = 'muted';
        } else {
          statusKey = 'pending';
          statusText = 'ยังไม่เช็คยอด';
          badgeCls = '';
        }

        if (status && statusKey !== status) continue;

        const offNote = !collectable
          ? (skipEv ? `หยุดเก็บ: ${skipEv.reason}` : holidays.has(date) ? 'วันหยุดระบบ' : 'วันหยุดเก็บ')
          : '';

        list.push({
          key: `${date}-${d.id}`,
          date,
          debtor: d.debtor_name,
          district: ag?.district ?? '-',
          agentName: ag?.name ?? 'ไม่ระบุ',
          investorName: inv?.name ?? '-',
          due,
          paid,
          principalPaid,
          offNote,
          statusKey,
          statusText,
          badgeCls,
        });
      }
    }
    return list;
  }, [data, from, to, district, agentId, investorId, status, search]);

  const totals = useMemo(() => {
    const due = rows.reduce((s, r) => s + r.due, 0);
    const paid = rows.reduce((s, r) => s + r.paid, 0);
    const principalPaid = rows.reduce((s, r) => s + r.principalPaid, 0);
    const skipped = rows.filter((r) => r.statusKey === 'skipped').length;
    return { due, paid, principalPaid, diff: Math.max(0, due - paid), skipped };
  }, [rows]);

  function setToday() {
    const t = ymd(new Date());
    setRange([t, t]);
  }
  function setThisMonth() {
    const now = new Date();
    setRange([ymd(new Date(now.getFullYear(), now.getMonth(), 1)), ymd(new Date(now.getFullYear(), now.getMonth() + 1, 0))]);
  }

  return (
    <div>
      <div className="page-header">
        <div>
          <h2>ตารางการเก็บเงิน</h2>
          <div className="page-sub">ภาพรวมรายการเก็บเงินรายวัน แยกตามเขต พนักงาน นักลงทุน และสถานะ</div>
        </div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <button className="sm" onClick={setToday}>วันนี้</button>
          <button className="sm" onClick={() => setRange(weekRange())}>สัปดาห์นี้</button>
          <button className="sm" onClick={setThisMonth}>เดือนนี้</button>
        </div>
      </div>

      <div className="card">
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 12 }}>
          <label>ตั้งแต่<input type="date" value={from} onChange={(e) => setRange([e.target.value, to])} /></label>
          <label>ถึง<input type="date" value={to} onChange={(e) => setRange([from, e.target.value])} /></label>
          <label>เขต
            <select value={district} onChange={(e) => { setDistrict(e.target.value); setAgentId(''); }}>
              <option value="">ทั้งหมด</option>
              {districts.map((d) => <option key={d} value={d}>{d}</option>)}
            </select>
          </label>
          <label>พนักงานเขต
            <select value={agentId} onChange={(e) => setAgentId(e.target.value)}>
              <option value="">ทั้งหมด</option>
              {data.agents.filter((a) => !district || a.district === district).map((a) => (
                <option key={a.id} value={a.id}>{a.name} ({a.district})</option>
              ))}
            </select>
          </label>
          <label>นักลงทุน
            <select value={investorId} onChange={(e) => setInvestorId(e.target.value)}>
              <option value="">ทั้งหมด</option>
              {data.investors.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
            </select>
          </label>
          <label>สถานะ
            <select value={status} onChange={(e) => setStatus(e.target.value as StatusKey)}>
              <option value="">ทั้งหมด</option>
              <option value="paid">โอนครบ</option>
              <option value="partial">โอนไม่ครบ</option>
              <option value="pending">ยังไม่เช็คยอด</option>
              <option value="skipped">เก็บไม่ได้</option>
              <option value="off">วันหยุด</option>
            </select>
          </label>
          <label>ค้นหาลูกหนี้
            <input placeholder="พิมพ์ชื่อลูกหนี้…" value={search} onChange={(e) => setSearch(e.target.value)} />
          </label>
        </div>
      </div>

      <div className="stats">
        <div className="stat-card"><small>ยอดที่ต้องเก็บ ({rows.length} รายการ)</small><b>{fmt(totals.due)}</b></div>
        <div className="stat-card success">
          <small>ยอดเก็บได้จริง</small>
          <b>{fmt(totals.paid)}</b>
          {totals.principalPaid > 0 && (
            <div className="inv-stat-sub">หักต้นจริง {fmt(totals.principalPaid)}</div>
          )}
        </div>
        <div className="stat-card warning"><small>ค้าง / ยังไม่ครบ</small><b>{fmt(totals.diff)}</b></div>
        <div className="stat-card info"><small>เก็บไม่ได้ (เหตุการณ์)</small><b>{totals.skipped} รายการ</b></div>
      </div>

      <div className="card">
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>วันที่</th>
                <th>เขต / พนักงาน</th>
                <th>ลูกหนี้ / รายการ</th>
                <th>นักลงทุน</th>
                <th>ยอดต้องเก็บ</th>
                <th>เก็บได้จริง</th>
                <th>สถานะ</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.key}>
                  <td><b>{r.date}</b></td>
                  <td>
                    <span className="badge">{r.district}</span>{' '}
                    <span className="muted" style={{ fontSize: 13 }}>{r.agentName}</span>
                  </td>
                  <td><b>{r.debtor}</b></td>
                  <td>{r.investorName}</td>
                  <td>
                    {fmt(r.due)}
                    {r.due === 0 && r.offNote && (
                      <div className="muted" style={{ fontSize: 11 }}>{r.offNote}</div>
                    )}
                  </td>
                  <td>
                    <b style={{ color: r.paid > 0 ? '#047857' : undefined }}>{fmt(r.paid)}</b>
                    {r.principalPaid > 0 && <span className="badge info" style={{ marginLeft: 6 }}>หักต้น {fmt(r.principalPaid)}</span>}
                  </td>
                  <td><span className={`badge ${r.badgeCls}`}>{r.statusText}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {rows.length === 0 && <p className="muted" style={{ margin: '12px 0 0' }}>ไม่พบรายการตามเงื่อนไขที่เลือก</p>}
      </div>
    </div>
  );
}
