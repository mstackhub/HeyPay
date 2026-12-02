import { useCallback, useState } from 'react';
import { Link } from 'react-router-dom';
import type { Data } from '../lib/useData';
import { supabase, fmt } from '../lib/supabase';
import { debtStatus } from '../lib/payments';
import { DEFAULT_DISTRICT, DEFAULT_PROVINCE, districtsOf, PROVINCE_DISTRICTS } from '../lib/locations';
import { IconEdit, IconPlus, IconTrash } from '../components/Icons';
import ConfirmDeleteModal from '../components/ConfirmDeleteModal';

export default function Agents({ data }: { data: Data }) {
  const [search, setSearch] = useState('');
  const [modalForm, setModalForm] = useState<{ id?: string; name: string; province: string; district: string } | null>(null);
  const [pendingDel, setPendingDel] = useState<{ id: string; label: string; debtCount: number } | null>(null);
  const [delMode, setDelMode] = useState<'transfer' | 'cascade'>('transfer');
  const [transferTo, setTransferTo] = useState('');
  const cancelDel = useCallback(() => setPendingDel(null), []);

  const q = search.trim().toLowerCase();
  const filteredAgents = data.agents.filter((ag) => !q || `${ag.name} ${ag.province} ${ag.district}`.toLowerCase().includes(q));

  async function saveAgent() {
    if (!modalForm || !modalForm.name.trim()) return;
    const payload = { name: modalForm.name.trim(), province: modalForm.province, district: modalForm.district };
    const { error } = modalForm.id
      ? await supabase.from('agents').update(payload).eq('id', modalForm.id)
      : await supabase.from('agents').insert(payload);
    if (error) return alert(error.message);
    setModalForm(null);
    data.reload();
  }

  async function confirmDel() {
    if (!pendingDel) return;
    if (pendingDel.debtCount > 0 && delMode === 'transfer') {
      const { error: moveErr } = await supabase
        .from('debts')
        .update({ agent_id: transferTo || null })
        .eq('agent_id', pendingDel.id);
      if (moveErr) return alert(moveErr.message);
    }
    const { error } = await supabase.from('agents').delete().eq('id', pendingDel.id);
    if (error) return alert(error.message);
    setPendingDel(null);
    data.reload();
  }

  return (
    <div>
      <div className="page-header">
        <div>
          <h2>พนักงานเขต (สายเก็บเงิน)</h2>
          <div className="page-sub">จัดการรายชื่อพนักงานเขตและดูสรุปภาระงานของแต่ละสาย</div>
        </div>
        <button className="primary" onClick={() => setModalForm({ name: '', province: DEFAULT_PROVINCE, district: DEFAULT_DISTRICT })}>
          <IconPlus width={16} height={16} /> เพิ่มพนักงานเขต
        </button>
      </div>

      {data.agents.length > 0 && (
        <div className="card" style={{ padding: '12px 14px' }}>
          <input
            style={{ maxWidth: 320 }}
            placeholder="ค้นหาชื่อพนักงาน จังหวัด หรือเขต…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
      )}

      {filteredAgents.length === 0 ? (
        <div className="card">
          <p className="muted" style={{ margin: 0 }}>ยังไม่มีพนักงานเขต กดปุ่ม <b>+ เพิ่มพนักงานเขต</b> ด้านบนเพื่อเริ่มต้น</p>
        </div>
      ) : (
        <div className="agent-grid">
          {filteredAgents.map((ag) => {
            const debts = data.debts.filter((d) => d.agent_id === ag.id);
            const sumPrincipal = debts.reduce((s, x) => s + x.principal, 0);
            const sumRemaining = debts.reduce((s, x) => s + debtStatus(x, data.payments).remaining, 0);
            const sumDaily = debts.reduce((s, x) => s + x.daily_interest, 0);

            return (
              <div key={ag.id} className="card" style={{ marginBottom: 0 }}>
                <div className="head" style={{ marginBottom: 12 }}>
                  <div>
                    <b style={{ fontSize: 16.5 }}>{ag.name}</b>
                    <div style={{ marginTop: 4, display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      <span className="badge">{ag.province} · เขต {ag.district}</span>
                      <span className="badge muted">{debts.length} สัญญา</span>
                    </div>
                  </div>
                  <div style={{ display: 'inline-flex', gap: 6 }}>
                    <button
                      type="button"
                      className="sm"
                      title="แก้ไขข้อมูลพนักงาน"
                      onClick={() => setModalForm({ id: ag.id, name: ag.name, province: ag.province, district: ag.district })}
                    >
                      <IconEdit width={14} height={14} />
                    </button>
                    <button
                      type="button"
                      className="sm danger"
                      title="ลบพนักงานเขต"
                      onClick={() => {
                        setDelMode('transfer');
                        setTransferTo(data.agents.find((x) => x.id !== ag.id)?.id ?? '');
                        setPendingDel({ id: ag.id, label: `พนักงานเขต "${ag.name}"`, debtCount: debts.length });
                      }}
                    >
                      <IconTrash width={14} height={14} />
                    </button>
                  </div>
                </div>

                <div className="inv-debt-metrics" style={{ padding: 0, gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', marginBottom: 14 }}>
                  <div>
                    <small>ต้นปล่อยกู้รวม</small>
                    <b>{fmt(sumPrincipal)}</b>
                  </div>
                  <div>
                    <small>คงเหลือรวม</small>
                    <b style={{ color: '#0369a1' }}>{fmt(sumRemaining)}</b>
                  </div>
                  <div>
                    <small>นัดเก็บ/วัน</small>
                    <b style={{ color: '#047857' }}>{fmt(sumDaily)}</b>
                  </div>
                </div>

                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <Link className="btn sm" style={{ flex: 1, justifyContent: 'center' }} to={`/debtors?agent=${ag.id}`}>
                    ดูลูกหนี้ในสาย ({debts.length})
                  </Link>
                  <Link className="btn primary sm" style={{ flex: 1, justifyContent: 'center' }} to={`/debtors?agent=${ag.id}&add=1`}>
                    + เพิ่มลูกหนี้ในสายนี้
                  </Link>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {modalForm && (
        <div className="overlay" onClick={() => setModalForm(null)}>
          <div className="modal" style={{ maxWidth: 440 }} onClick={(e) => e.stopPropagation()}>
            <div className="head">
              <h3 style={{ margin: 0 }}>{modalForm.id ? 'แก้ไขพนักงานเขต' : 'เพิ่มพนักงานเขต'}</h3>
              <button type="button" className="sm" onClick={() => setModalForm(null)}>ปิด</button>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <label>ชื่อพนักงานเขต
                <input placeholder="เช่น นายบัณฑิต" value={modalForm.name} onChange={(e) => setModalForm({ ...modalForm, name: e.target.value })} />
              </label>
              <label>จังหวัด
                <select value={modalForm.province} onChange={(e) => {
                  const prov = e.target.value;
                  setModalForm({ ...modalForm, province: prov, district: districtsOf(prov)[0] ?? '' });
                }}>
                  {!PROVINCE_DISTRICTS[modalForm.province] && <option value={modalForm.province}>{modalForm.province}</option>}
                  {Object.keys(PROVINCE_DISTRICTS).map((p) => <option key={p} value={p}>{p}</option>)}
                </select>
              </label>
              <label>เขต
                <select value={modalForm.district} onChange={(e) => setModalForm({ ...modalForm, district: e.target.value })}>
                  {districtsOf(modalForm.province, modalForm.district).map((dist) => <option key={dist} value={dist}>{dist}</option>)}
                </select>
              </label>
            </div>
            <div className="row end" style={{ marginTop: 18 }}>
              <button type="button" onClick={() => setModalForm(null)}>ยกเลิก</button>
              <button type="button" className="primary" onClick={saveAgent}>บันทึก</button>
            </div>
          </div>
        </div>
      )}

      <ConfirmDeleteModal
        message={pendingDel ? `ต้องการลบ ${pendingDel.label} ใช่หรือไม่?` : null}
        onConfirm={confirmDel}
        onCancel={cancelDel}
      >
        {pendingDel && pendingDel.debtCount > 0 && (
          <div className="sub" style={{ marginTop: 10 }}>
            <div style={{ fontSize: 13.5, fontWeight: 600, marginBottom: 8 }}>
              สายนี้มีลูกหนี้ค้างอยู่ {pendingDel.debtCount} สัญญา เลือกวิธีจัดการ:
            </div>
            <label className="chk" style={{ marginBottom: 6 }}>
              <input type="radio" checked={delMode === 'transfer'} onChange={() => setDelMode('transfer')} />
              <span>ย้ายลูกหนี้ไปให้พนักงานคนอื่น</span>
            </label>
            {delMode === 'transfer' && (
              <select style={{ marginBottom: 8 }} value={transferTo} onChange={(e) => setTransferTo(e.target.value)}>
                <option value="">ไม่ระบุสาย (ถอดพนักงานออก)</option>
                {data.agents.filter((x) => x.id !== pendingDel.id).map((x) => (
                  <option key={x.id} value={x.id}>{x.name} ({x.district})</option>
                ))}
              </select>
            )}
            <label className="chk">
              <input type="radio" checked={delMode === 'cascade'} onChange={() => setDelMode('cascade')} />
              <span style={{ color: 'var(--danger)' }}>ลบลูกหนี้ทั้งหมดในสายนี้ทิ้งพร้อมกัน</span>
            </label>
          </div>
        )}
      </ConfirmDeleteModal>
    </div>
  );
}
