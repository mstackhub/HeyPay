import { useState } from 'react';
import type { Data } from '../lib/useData';
import { supabase } from '../lib/supabase';
import { ymd } from '../lib/calc';
import { IconPlus, IconTrash } from '../components/Icons';

export default function Settings({ data }: { data: Data }) {
  const [rules, setRules] = useState({
    t: String(data.rules.thresholdPct),
    r: String(data.rules.splitRatio * 100),
    share: String(data.defaultSharePct),
  });
  const [savedMsg, setSavedMsg] = useState('');
  const [holDate, setHolDate] = useState(ymd(new Date()));
  const [holName, setHolName] = useState('');
  const [resetBusy, setResetBusy] = useState(false);

  async function resetAllData() {
    if (!confirm('ยืนยันล้างข้อมูลทั้งหมด (การจ่าย, เหตุการณ์, ลูกหนี้, นักลงทุน, พนักงานเขต, วันหยุด) เพื่อเริ่มทดสอบใหม่?')) return;
    setResetBusy(true);
    const tables = ['payments', 'skip_events', 'debt_transfers', 'debts', 'investors', 'agents', 'holidays'] as const;
    for (const t of tables) {
      const col = t === 'holidays' ? 'date' : 'id';
      const { error } = await supabase.from(t).delete().not(col, 'is', null);
      if (error) { alert(`ลบ ${t} ไม่สำเร็จ: ${error.message}`); setResetBusy(false); return; }
    }
    setResetBusy(false);
    alert('ล้างข้อมูลทั้งหมดเรียบร้อยแล้ว');
    data.reload();
  }

  async function saveRules() {
    const shareNum = Math.min(100, Math.max(0, Number(rules.share)));
    const { error } = await supabase.from('settings').upsert([
      { key: 'interest_threshold_pct', value: Number(rules.t) },
      { key: 'principal_split_ratio', value: Number(rules.r) / 100 },
      { key: 'default_interest_share_pct', value: shareNum },
    ]);
    if (error) return alert(error.message);
    setRules((prev) => ({ ...prev, share: String(shareNum) }));
    setSavedMsg('บันทึกเงื่อนไขเรียบร้อยแล้ว');
    setTimeout(() => setSavedMsg(''), 2000);
    data.reload();
  }

  async function addHoliday() {
    if (!holDate) return;
    const { error } = await supabase.from('holidays').upsert({
      date: holDate,
      name: holName.trim() || 'วันหยุดนักขัตฤกษ์',
    }, { onConflict: 'date' });
    if (error) return alert(error.message);
    setHolName('');
    data.reload();
  }

  async function removeHoliday(date: string) {
    const { error } = await supabase.from('holidays').delete().eq('date', date);
    if (error) return alert(error.message);
    data.reload();
  }

  return (
    <div>
      <div className="page-header">
        <div>
          <h2>ตั้งค่าระบบ</h2>
          <div className="page-sub">จัดการวันหยุดระบบ และกำหนดกฎการแบ่งหักต้น/ส่วนแบ่งดอกเบี้ยเริ่มต้น</div>
        </div>
      </div>

      {/* วันหยุดระบบ */}
      <div className="card">
        <h3>วันหยุดระบบ (หยุดเก็บทุกสาย)</h3>
        <p className="muted" style={{ fontSize: 13, marginTop: -4 }}>
          วันที่อยู่ในรายการนี้จะไม่คิดยอดตามนัดประจำวัน และจะแสดงหมายเหตุแจ้งในลิงก์นักลงทุนโดยอัตโนมัติ
        </p>
        <div className="row" style={{ alignItems: 'flex-end', marginBottom: 14 }}>
          <label>วันที่หยุด
            <input type="date" value={holDate} onChange={(e) => setHolDate(e.target.value)} />
          </label>
          <label style={{ flex: 1, minWidth: 200 }}>ชื่อวันหยุด / เหตุผล
            <input placeholder="เช่น วันพ่อแห่งชาติ, หยุดสงกรานต์" value={holName} onChange={(e) => setHolName(e.target.value)} />
          </label>
          <button type="button" className="primary" onClick={addHoliday}>
            <IconPlus width={15} height={15} /> เพิ่มวันหยุด
          </button>
        </div>

        {data.holidays.length === 0 ? (
          <p className="muted" style={{ margin: 0 }}>ยังไม่ได้กำหนดวันหยุดระบบ</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>วันที่</th>
                  <th>ชื่อวันหยุด</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {[...data.holidays].sort((a, b) => b.date.localeCompare(a.date)).map((h) => (
                  <tr key={h.date}>
                    <td><b>{h.date}</b></td>
                    <td>{h.name || 'วันหยุด'}</td>
                    <td style={{ textAlign: 'right' }}>
                      <button type="button" className="sm danger" onClick={() => removeHoliday(h.date)}>
                        <IconTrash width={14} height={14} /> ลบ
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* กฎหักต้นและส่วนแบ่งดอกเบี้ย */}
      <div className="card">
        <h3>กติกาหักต้นอัตโนมัติ &amp; ส่วนแบ่งนักลงทุน</h3>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 14 }}>
          <label>
            เริ่มแบ่งหักต้นเมื่อดอกสะสมถึง (% ของต้น)
            <input type="number" min="0" value={rules.t} onChange={(x) => setRules({ ...rules, t: x.target.value })} />
            <small className="muted">หากไม่ต้องการหักต้นอัตโนมัติ (ใช้เฉพาะช่อง "หักต้นจริง" ตอนเช็คยอด) ให้ตั้งค่าสูงๆ เช่น 9999</small>
          </label>
          <label>
            สัดส่วนหักต้นอัตโนมัติในแต่ละงวด (%)
            <input type="number" min="0" max="100" value={rules.r} onChange={(x) => setRules({ ...rules, r: x.target.value })} />
            <small className="muted">เช่น ตั้ง 50 = เมื่อถึงเกณฑ์ งวดถัดไปแบ่งหักต้น 50% และเป็นดอก 50% (ตั้ง 0 = ไม่หักอัตโนมัติ)</small>
          </label>
          <label>
            ส่วนแบ่งดอกเบี้ยเริ่มต้นของนักลงทุนใหม่ (%)
            <input type="number" min="0" max="100" value={rules.share} onChange={(x) => setRules({ ...rules, share: x.target.value })} />
            <small className="muted">กำหนดได้ 0–100% (100% = นักลงทุนรับดอกเต็มจำนวน, 50% = แบ่งครึ่งกับแอดมิน)</small>
          </label>
        </div>
        <div className="row end" style={{ marginTop: 16, alignItems: 'center' }}>
          {savedMsg && <span className="badge success">{savedMsg}</span>}
          <button type="button" className="primary" onClick={saveRules}>บันทึกเงื่อนไข</button>
        </div>
      </div>

      {/* ล้างข้อมูลทั้งหมด */}
      <div className="card" style={{ borderColor: '#fecaca', background: '#fef2f2' }}>
        <h3 style={{ color: '#b91c1c' }}>ล้างข้อมูลทั้งหมด (สำหรับเริ่มทดสอบใหม่)</h3>
        <p className="muted" style={{ fontSize: 13, marginTop: -4 }}>
          ลบข้อมูลลูกหนี้, ประวัติการจ่าย, นักลงทุน, พนักงานเขต, เหตุการณ์ และวันหยุดทั้งหมด (ยังคงค่าตั้งต้นใน Settings ไว้)
        </p>
        <button type="button" className="danger" disabled={resetBusy} onClick={resetAllData}>
          <IconTrash width={15} height={15} /> {resetBusy ? 'กำลังล้างข้อมูล…' : 'ล้างข้อมูลทั้งหมด'}
        </button>
      </div>
    </div>
  );
}
