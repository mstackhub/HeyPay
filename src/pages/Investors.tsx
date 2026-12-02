import { useCallback, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import type { Data } from '../lib/useData';
import { supabase, fmt } from '../lib/supabase';
import { buildPrincipalFirstSchedule, resolveSchedule } from '../lib/calc';
import { DebtTable } from '../components/DebtCard';
import { IconCopy, IconEdit, IconPlus, IconTrash } from '../components/Icons';
import ConfirmDeleteModal from '../components/ConfirmDeleteModal';

function AssignDebtsModal({
  data,
  investorName,
  onSave,
  onClose,
}: {
  data: Data;
  investorName: string;
  onSave: (debtIds: string[]) => Promise<void>;
  onClose: () => void;
}) {
  const [agentFilter, setAgentFilter] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  const unassigned = data.debts.filter((d) => !d.investor_id && (!agentFilter || d.agent_id === agentFilter));

  function toggle(id: string) {
    setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  async function submit() {
    if (selected.length === 0) return;
    setBusy(true);
    await onSave(selected);
    setBusy(false);
    onClose();
  }

  return (
    <div className="overlay" onClick={onClose}>
      <div className="modal" style={{ maxWidth: 740 }} onClick={(e) => e.stopPropagation()}>
        <div className="head">
          <div>
            <h3>ผูกบัญชีลูกหนี้ให้ {investorName}</h3>
            <span className="muted" style={{ fontSize: 13 }}>ติ๊กเลือกลูกหนี้จากพนักงานเขตที่ต้องการผูก (เลือกได้หลายบัญชี)</span>
          </div>
        </div>
        <div className="row" style={{ marginBottom: 12 }}>
          <label style={{ flex: 1 }}>กรองตามพนักงานเขต
            <select value={agentFilter} onChange={(e) => setAgentFilter(e.target.value)}>
              <option value="">ทุกเขต / พนักงานทุกคน</option>
              {data.agents.map((a) => <option key={a.id} value={a.id}>{a.district} – {a.name}</option>)}
            </select>
          </label>
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr><th style={{ width: 36 }} /><th>ลูกหนี้</th><th>พนักงานเขต</th><th>วันที่ให้ยืม</th><th>ต้น</th><th>ดอก/วัน</th></tr>
            </thead>
            <tbody>
              {unassigned.map((d) => {
                const ag = d.agent_id ? data.agents.find((a) => a.id === d.agent_id) : undefined;
                const checked = selected.includes(d.id);
                return (
                  <tr key={d.id} style={{ cursor: 'pointer' }} onClick={() => toggle(d.id)}>
                    <td><input type="checkbox" checked={checked} onChange={() => {}} /></td>
                    <td><b>{d.debtor_name}</b></td>
                    <td>{ag ? <><span className="badge">{ag.district}</span> <span className="muted">{ag.name}</span></> : '-'}</td>
                    <td className="muted">{d.start_date}</td>
                    <td>{fmt(d.principal)}</td>
                    <td>{fmt(d.daily_interest)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {unassigned.length === 0 && <p className="muted" style={{ margin: '12px 0' }}>ไม่มีบัญชีลูกหนี้ที่รอผูก</p>}
        <div className="row end">
          <button onClick={onClose}>ยกเลิก</button>
          <button className="primary" disabled={busy || selected.length === 0} onClick={submit}>
            {busy ? 'กำลังบันทึก…' : `ผูกที่เลือก (${selected.length} บัญชี)`}
          </button>
        </div>
      </div>
    </div>
  );
}

function TransferModal({
  data,
  fromInvestor,
  debt,
  onDone,
  onClose,
}: {
  data: Data;
  fromInvestor: { id: string; name: string };
  debt: { id: string; debtor_name: string; principal: number };
  onDone: () => void;
  onClose: () => void;
}) {
  const others = data.investors.filter((x) => x.id !== fromInvestor.id);
  const [mode, setMode] = useState<'existing' | 'new'>(others.length > 0 ? 'existing' : 'new');
  const [toId, setToId] = useState(others[0]?.id ?? '');
  const [newName, setNewName] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit() {
    setBusy(true);
    let targetId = toId;
    if (mode === 'new') {
      if (!newName.trim()) { alert('กรอกชื่อนักลงทุนใหม่'); setBusy(false); return; }
      const { data: created, error: cErr } = await supabase
        .from('investors')
        .insert({ name: newName.trim(), invested_amount: 0, interest_share_pct: data.defaultSharePct })
        .select('id')
        .single();
      if (cErr) { alert(cErr.message); setBusy(false); return; }
      targetId = created.id;
    }
    if (!targetId) { alert('เลือกนักลงทุนปลายทาง'); setBusy(false); return; }

    const { error: tErr } = await supabase.from('debt_transfers').insert({
      debt_id: debt.id,
      from_investor_id: fromInvestor.id,
      to_investor_id: targetId,
      amount: debt.principal,
    });
    if (tErr) { alert(tErr.message); setBusy(false); return; }

    const { error: dErr } = await supabase.from('debts').update({ investor_id: targetId }).eq('id', debt.id);
    if (dErr) { alert(dErr.message); setBusy(false); return; }

    // Rotate access_token for the original investor (and target investor) so old links are invalidated
    await supabase.from('investors').update({ access_token: crypto.randomUUID() }).eq('id', fromInvestor.id);
    await supabase.from('investors').update({ access_token: crypto.randomUUID() }).eq('id', targetId);

    setBusy(false);
    onDone();
    onClose();
  }

  return (
    <div className="overlay" onClick={onClose}>
      <div className="modal" style={{ maxWidth: 460 }} onClick={(e) => e.stopPropagation()}>
        <h3>เปลี่ยนนักลงทุน</h3>
        <p className="muted" style={{ fontSize: 13, marginTop: 0 }}>
          รายการ <b>{debt.debtor_name}</b> (ต้น {fmt(debt.principal)}) จาก <b>{fromInvestor.name}</b> — ระบบจะสร้างลิงก์ใหม่และเก็บประวัติยกเลิกการลงทุนไว้ให้
        </p>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {others.length > 0 && (
            <label className="chk" style={{ justifyContent: 'flex-start' }}>
              <input type="radio" name="tMode" checked={mode === 'existing'} onChange={() => setMode('existing')} />
              <span>เลือกนักลงทุนที่มีอยู่แล้ว</span>
            </label>
          )}
          {mode === 'existing' && others.length > 0 && (
            <select value={toId} onChange={(e) => setToId(e.target.value)}>
              {others.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
            </select>
          )}
          <label className="chk" style={{ justifyContent: 'flex-start' }}>
            <input type="radio" name="tMode" checked={mode === 'new'} onChange={() => setMode('new')} />
            <span>สร้างนักลงทุนใหม่มารับช่วงต่อ</span>
          </label>
          {mode === 'new' && (
            <input placeholder="ชื่อนักลงทุนใหม่ (เช่น B)" value={newName} onChange={(e) => setNewName(e.target.value)} />
          )}
        </div>
        <div className="row end">
          <button onClick={onClose}>ยกเลิก</button>
          <button className="primary" disabled={busy} onClick={submit}>{busy ? 'กำลังโอน…' : 'ยืนยันเปลี่ยนนักลงทุน'}</button>
        </div>
      </div>
    </div>
  );
}

function interestOf(data: Data, debtId: string) {
  const d = data.debts.find((x) => x.id === debtId)!;
  const rows = buildPrincipalFirstSchedule(d.principal, data.payments.filter((p) => p.debt_id === debtId));
  return rows.length ? rows[rows.length - 1].cum_interest : 0;
}

export function Investors({ data }: { data: Data }) {
  const nav = useNavigate();
  const [name, setName] = useState('');
  const [addOpen, setAddOpen] = useState(false);
  const [assignFor, setAssignFor] = useState<{ id: string; name: string } | null>(null);
  const [copiedId, setCopiedId] = useState('');

  async function add() {
    if (!name.trim()) return;
    const { error } = await supabase
      .from('investors')
      .insert({ name: name.trim(), invested_amount: 0, interest_share_pct: data.defaultSharePct });
    if (error) return alert(error.message);
    setName('');
    setAddOpen(false);
    data.reload();
  }

  async function assignSelected(investorId: string, debtIds: string[]) {
    const { error } = await supabase.from('debts').update({ investor_id: investorId }).in('id', debtIds);
    if (error) return alert(error.message);
    data.reload();
  }

  return (
    <div>
      <div className="page-header">
        <div>
          <h2>นักลงทุน</h2>
          <div className="page-sub">สร้างนักลงทุนแล้วเลือกลูกหนี้จากแต่ละเขตมาผูก ยอดเงินลงทุนและดอกเบี้ยจะคำนวณให้อัตโนมัติ</div>
        </div>
        <button className="primary" onClick={() => setAddOpen(true)}>
          <IconPlus width={16} height={16} /> เพิ่มนักลงทุน
        </button>
      </div>

      {addOpen && (
        <div className="overlay" onClick={() => setAddOpen(false)}>
          <div className="modal" style={{ maxWidth: 420 }} onClick={(e) => e.stopPropagation()}>
            <h3>เพิ่มนักลงทุน</h3>
            <label>ชื่อนักลงทุน
              <input autoFocus placeholder="เช่น มีน" value={name} onChange={(e) => setName(e.target.value)} />
            </label>
            <div className="row end">
              <button onClick={() => setAddOpen(false)}>ยกเลิก</button>
              <button className="primary" onClick={add}>บันทึก</button>
            </div>
          </div>
        </div>
      )}

      {assignFor && (
        <AssignDebtsModal
          data={data}
          investorName={assignFor.name}
          onSave={(ids) => assignSelected(assignFor.id, ids)}
          onClose={() => setAssignFor(null)}
        />
      )}

      <div className="card">
        <div className="table-wrap">
          <table>
            <thead><tr><th>ชื่อนักลงทุน</th><th>เงินลงทุนรวม</th><th>จำนวนทุน</th><th>ได้ต้นคืนแล้ว</th><th>ดอกฝั่งนักลงทุน</th><th /></tr></thead>
            <tbody>{data.investors.map((i) => {
              const ds = data.debts.filter((d) => d.investor_id === i.id);
              const myTransfers = data.transfers.filter((t) => t.from_investor_id === i.id);
              const totalInvested = ds.reduce((s, d) => s + d.principal, 0);
              const actualReturned = ds.reduce((s, d) => {
                const paid = data.payments.filter((p) => p.debt_id === d.id).reduce((acc, p) => acc + p.principal_part, 0);
                return s + Math.min(d.principal, paid);
              }, 0);
              const invInterest = ds.reduce((s, d) => {
                const rows = resolveSchedule(d.principal, data.payments.filter((p) => p.debt_id === d.id), data.rules);
                const last = rows[rows.length - 1];
                return s + ((last ? last.cum_interest : 0) * i.interest_share_pct) / 100;
              }, 0);
              return (
                <tr key={i.id} style={{ cursor: 'pointer' }} onClick={() => nav(`/investors/${i.id}`)}>
                  <td>
                    <b>{i.name}</b>
                    {ds.length === 0 && myTransfers.length > 0 && (
                      <span className="badge warning" style={{ marginLeft: 8 }}>
                        ยกเลิกการลงทุน → {data.investors.find((x) => x.id === myTransfers[0].to_investor_id)?.name ?? '-'}
                      </span>
                    )}
                  </td>
                  <td><b>{fmt(totalInvested)}</b></td>
                  <td><span className="badge">{ds.length} ทุน</span></td>
                  <td>{actualReturned > 0 ? <span className="badge info">{fmt(actualReturned)}</span> : <span className="muted">0</span>}</td>
                  <td><b style={{ color: '#047857' }}>{fmt(invInterest)}</b></td>
                  <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                    <div style={{ display: 'inline-flex', gap: 6 }} onClick={(e) => e.stopPropagation()}>
                      <button className="sm" onClick={() => setAssignFor({ id: i.id, name: i.name })}>
                        <IconPlus width={14} height={14} /> ผูกทุน
                      </button>
                      <a className="btn sm" href={`/i/${i.access_token}`} target="_blank" rel="noreferrer">
                        เปิดดูลิงก์
                      </a>
                      <button className="sm" onClick={() => {
                        navigator.clipboard.writeText(`${location.origin}/i/${i.access_token}`);
                        setCopiedId(i.id);
                        setTimeout(() => setCopiedId(''), 1500);
                      }}>
                        <IconCopy width={14} height={14} /> {copiedId === i.id ? 'คัดลอกแล้ว' : 'คัดลอกลิงก์'}
                      </button>
                      <Link className="btn primary sm" to={`/investors/${i.id}`}>จัดการพอร์ต</Link>
                    </div>
                  </td>
                </tr>
              );
            })}</tbody>
          </table>
        </div>
        {data.investors.length === 0 && !data.loading && <p className="muted">ยังไม่มีนักลงทุน</p>}
      </div>
    </div>
  );
}

export function InvestorDetail({ data }: { data: Data }) {
  const { id } = useParams();
  const nav = useNavigate();
  const [copied, setCopied] = useState(false);
  const [assignOpen, setAssignOpen] = useState(false);
  const [transferDebt, setTransferDebt] = useState<{ id: string; debtor_name: string; principal: number } | null>(null);
  const [editInv, setEditInv] = useState(false);
  const [invForm, setInvForm] = useState({ name: '', share: '' });
  const [pendingDel, setPendingDel] = useState<{ kind: 'debt'; id: string; label: string } | { kind: 'investor' } | null>(null);
  const [invDelMode, setInvDelMode] = useState<'transfer' | 'cascade'>('transfer');
  const [invTransferTo, setInvTransferTo] = useState('');
  const cancelDel = useCallback(() => setPendingDel(null), []);

  const inv = data.investors.find((i) => i.id === id);
  if (!inv) return <p className="muted">ไม่พบนักลงทุน</p>;
  const ds = data.debts.filter((d) => d.investor_id === inv.id);
  const myTransfers = data.transfers.filter((t) => t.from_investor_id === inv.id);
  const totalInvested = ds.reduce((s, d) => s + d.principal, 0);
  const totalActualPaid = ds.reduce((s, d) => {
    const paid = data.payments.filter((p) => p.debt_id === d.id).reduce((acc, p) => acc + p.principal_part, 0);
    return s + Math.min(d.principal, paid);
  }, 0);
  const totalActualRemaining = Math.max(0, totalInvested - totalActualPaid);
  const totalRemaining = ds.reduce((s, d) => {
    const rows = buildPrincipalFirstSchedule(d.principal, data.payments.filter((p) => p.debt_id === d.id));
    return s + (rows.length ? rows[rows.length - 1].principal_after : d.principal);
  }, 0);
  const link = `${location.origin}/i/${inv.access_token}`;
  const totalInterest = ds.reduce((s, d) => s + (interestOf(data, d.id) * inv.interest_share_pct) / 100, 0);
  const totalPct = totalInvested > 0 ? (totalInterest / totalInvested) * 100 : 0;
  const investorInterest = ds.reduce((s, d) => {
    const rows = resolveSchedule(d.principal, data.payments.filter((p) => p.debt_id === d.id), data.rules);
    const last = rows[rows.length - 1];
    return s + ((last ? last.cum_interest : 0) * inv.interest_share_pct) / 100;
  }, 0);
  const over100Count = ds.filter((d) => {
    const rows = resolveSchedule(d.principal, data.payments.filter((p) => p.debt_id === d.id), data.rules);
    const last = rows[rows.length - 1];
    const intr = ((last ? last.cum_interest : 0) * inv.interest_share_pct) / 100;
    return d.principal > 0 && intr >= d.principal;
  }).length;

  async function saveInvestor() {
    if (!invForm.name.trim()) return;
    const { error } = await supabase.from('investors')
      .update({ name: invForm.name.trim(), interest_share_pct: Number(invForm.share || 100) })
      .eq('id', inv!.id);
    if (error) return alert(error.message);
    setEditInv(false);
    data.reload();
  }

  async function assignSelected(debtIds: string[]) {
    const { error } = await supabase.from('debts').update({ investor_id: inv!.id }).in('id', debtIds);
    if (error) return alert(error.message);
    data.reload();
  }

  function unassignDebt(debtId: string) {
    const target = ds.find((d) => d.id === debtId);
    setPendingDel({ kind: 'debt', id: debtId, label: target?.debtor_name ?? 'รายการนี้' });
  }

  function delInvestor() {
    setInvDelMode('transfer');
    setInvTransferTo(data.investors.find((x) => x.id !== inv!.id)?.id ?? '');
    setPendingDel({ kind: 'investor' });
  }

  async function confirmDel() {
    if (!pendingDel) return;
    if (pendingDel.kind === 'debt') {
      const { error } = await supabase.from('debts').update({ investor_id: null }).eq('id', pendingDel.id);
      if (error) alert(error.message);
      setPendingDel(null);
      data.reload();
    } else {
      if (ds.length > 0) {
        if (invDelMode === 'cascade') {
          const { error: dErr } = await supabase.from('debts').delete().eq('investor_id', inv!.id);
          if (dErr) { alert(dErr.message); setPendingDel(null); return; }
        } else {
          const { error: mErr } = await supabase.from('debts').update({ investor_id: invTransferTo || null }).eq('investor_id', inv!.id);
          if (mErr) { alert(mErr.message); setPendingDel(null); return; }
        }
      }
      const { error } = await supabase.from('investors').delete().eq('id', inv!.id);
      if (error) { alert(error.message); setPendingDel(null); return; }
      setPendingDel(null);
      data.reload();
      nav('/investors');
    }
  }

  return (
    <div>
      <div className="page-header">
        <div>
          <Link to="/investors" style={{ fontSize: 13, color: 'var(--text-muted)', textDecoration: 'none' }}>← กลับหน้านักลงทุน</Link>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 4, flexWrap: 'wrap' }}>
            <h2>{inv.name}</h2>
            <span className="badge muted">ส่วนแบ่งดอกเบี้ย {inv.interest_share_pct}%</span>
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button className="primary sm" onClick={() => setAssignOpen(true)}>
            <IconPlus width={14} height={14} /> ผูกบัญชีลูกหนี้
          </button>
          <a className="btn sm" href={`/i/${inv.access_token}`} target="_blank" rel="noreferrer">
            เปิดดูหน้าจริง
          </a>
          <button className="sm" onClick={() => { navigator.clipboard.writeText(link); setCopied(true); setTimeout(() => setCopied(false), 1500); }}>
            <IconCopy width={14} height={14} /> {copied ? 'คัดลอกแล้ว' : 'คัดลอกลิงก์'}
          </button>
          <button className="sm" onClick={() => { setEditInv(!editInv); setInvForm({ name: inv.name, share: String(inv.interest_share_pct) }); }}>
            <IconEdit width={14} height={14} /> แก้ไขข้อมูล
          </button>
          <button className="sm danger" onClick={delInvestor}><IconTrash width={14} height={14} /> ลบนักลงทุน</button>
        </div>
      </div>

      {assignOpen && (
        <AssignDebtsModal
          data={data}
          investorName={inv.name}
          onSave={assignSelected}
          onClose={() => setAssignOpen(false)}
        />
      )}

      {transferDebt && (
        <TransferModal
          data={data}
          fromInvestor={{ id: inv.id, name: inv.name }}
          debt={transferDebt}
          onDone={data.reload}
          onClose={() => setTransferDebt(null)}
        />
      )}

      {editInv && (
        <div className="card row">
          <label style={{ flex: 1 }}>ชื่อนักลงทุน<input value={invForm.name} onChange={(e) => setInvForm({ ...invForm, name: e.target.value })} /></label>
          <label>ส่วนแบ่งดอกเบี้ย (%)<input type="number" value={invForm.share} onChange={(e) => setInvForm({ ...invForm, share: e.target.value })} /></label>
          <button className="primary sm" onClick={saveInvestor}>บันทึก</button>
          <button className="sm" onClick={() => setEditInv(false)}>ยกเลิก</button>
        </div>
      )}

      <div className="stats">
        <div className="stat-card">
          <small>เงินลงทุนรวม ({ds.length} ทุน)</small>
          <b>{fmt(totalInvested)}</b>
          <div className="inv-stat-sub">
            ได้ต้นคืนแล้ว <b>{fmt(totalActualPaid)}</b> · ต้นจริงคงเหลือ {fmt(totalActualRemaining)}
          </div>
        </div>
        <div className="stat-card success">
          <small>ดอกเบี้ยที่นักลงทุนเห็นในลิงก์</small>
          <b>{fmt(investorInterest)}</b>
          <div className="inv-stat-sub">ดอกเกิน 100% แล้ว {over100Count}/{ds.length} ทุน</div>
        </div>
        <div className="stat-card info">
          <small>คงเหลือ (หักทุกยอดฝั่งแอดมิน)</small>
          <b>{fmt(totalRemaining)}</b>
          <div className="inv-stat-sub">กำไรเกินทุน {fmt(totalInterest)} ({totalPct.toFixed(1)}%)</div>
        </div>
      </div>

      {ds.length === 0 ? (
        <div className="card">
          <p className="muted" style={{ margin: 0 }}>ยังไม่มีบัญชีลูกหนี้ กดปุ่ม <b>+ ผูกบัญชีลูกหนี้</b> ด้านบนเพื่อเลือกลูกหนี้จากพนักงานเขต</p>
        </div>
      ) : (
        <DebtTable
          rules={data.rules}
          share={inv.interest_share_pct}
          mode="principal-first"
          onTransfer={(d) => setTransferDebt({ id: d.id, debtor_name: d.debtor_name, principal: d.principal })}
          onDelete={(id) => unassignDebt(id)}
          debts={ds.map((d) => {
            const ag = d.agent_id ? data.agents.find((a) => a.id === d.agent_id) : undefined;
            return {
              ...d,
              district: ag?.district,
              payments: data.payments.filter((p) => p.debt_id === d.id),
              skips: data.skips.filter((s) => s.debt_id === d.id || (d.agent_id !== null && s.agent_id === d.agent_id)),
            };
          })}
        />
      )}

      {myTransfers.length > 0 && (
        <div className="card">
          <h3>ประวัติการเปลี่ยนนักลงทุน / ยกเลิกการลงทุน ({myTransfers.length} รายการ)</h3>
          <div className="table-wrap">
            <table>
              <thead><tr><th>วันที่เปลี่ยน</th><th>ลูกหนี้</th><th>ยอดทุน</th><th>สถานะ</th><th>เปลี่ยนเป็น</th></tr></thead>
              <tbody>
                {myTransfers.map((t) => {
                  const d = data.debts.find((x) => x.id === t.debt_id);
                  const toInv = data.investors.find((x) => x.id === t.to_investor_id);
                  return (
                    <tr key={t.id}>
                      <td className="muted">{t.transferred_at.slice(0, 10)}</td>
                      <td><b>{d?.debtor_name ?? '-'}</b></td>
                      <td>{fmt(t.amount)}</td>
                      <td><span className="badge warning">ยกเลิกการลงทุน</span></td>
                      <td><b>{toInv?.name ?? '-'}</b></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <ConfirmDeleteModal
        message={pendingDel ? (pendingDel.kind === 'investor' ? `ต้องการลบนักลงทุน "${inv.name}" ใช่หรือไม่?` : `ต้องการปลดลูกหนี้ "${pendingDel.label}" ออกจาก ${inv.name} ใช่หรือไม่?`) : null}
        onConfirm={confirmDel}
        onCancel={cancelDel}
      >
        {pendingDel?.kind === 'investor' && ds.length > 0 && (
          <div className="sub" style={{ margin: '10px 0', display: 'flex', flexDirection: 'column', gap: 10 }}>
            <small style={{ fontWeight: 600 }}>นักลงทุนคนนี้ผูกหนี้อยู่ {ds.length} บัญชี เลือกวิธีจัดการ:</small>
            <label className="chk" style={{ justifyContent: 'flex-start' }}>
              <input type="radio" name="invDelMode" checked={invDelMode === 'transfer'} onChange={() => setInvDelMode('transfer')} />
              <span>เก็บข้อมูลลูกหนี้ไว้ (ปลดเป็นว่าง หรือย้ายให้นักลงทุนอื่น)</span>
            </label>
            {invDelMode === 'transfer' && (
              <select value={invTransferTo} onChange={(e) => setInvTransferTo(e.target.value)}>
                <option value="">ไม่ระบุนักลงทุน (เก็บไว้ในพนักงานเขต)</option>
                {data.investors.filter((x) => x.id !== inv.id).map((x) => (
                  <option key={x.id} value={x.id}>{x.name}</option>
                ))}
              </select>
            )}
            <label className="chk" style={{ justifyContent: 'flex-start', borderColor: '#fecaca', background: 'var(--danger-soft)', color: '#b91c1c' }}>
              <input type="radio" name="invDelMode" checked={invDelMode === 'cascade'} onChange={() => setInvDelMode('cascade')} />
              <span>ลบทั้งนักลงทุน และลบลูกหนี้ทั้งหมด ({ds.length} บัญชี)</span>
            </label>
          </div>
        )}
      </ConfirmDeleteModal>
    </div>
  );
}
