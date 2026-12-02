import { Fragment, useState } from 'react';
import { buildPrincipalFirstSchedule, resolveSchedule, type Rules } from '../lib/calc';
import { fmt, type Agent } from '../lib/supabase';
import { IconEdit, IconTrash } from './Icons';

const DAYS = ['อา', 'จ', 'อ', 'พ', 'พฤ', 'ศ', 'ส'];

export interface DebtView {
  id: string; debtor_name: string; principal: number; daily_interest?: number; start_date?: string; off_weekdays?: number[];
  agent_id?: string | null; district?: string; province?: string;
  payments: { pay_date: string; amount_paid: number; principal_part?: number; interest_part?: number }[];
  skips?: { pay_date: string; reason: string }[];
}

export interface BulkEditRow {
  id: string;
  debtor_name: string;
  principal: number;
  daily_interest: number;
  start_date: string;
  agent_id: string | null;
  off_weekdays: number[];
}

export function DebtTable({
  debts,
  rules,
  share = 100,
  mode = 'threshold',
  agents,
  onEdit,
  onTransfer,
  onDelete,
  onBulkSave,
}: {
  debts: DebtView[];
  rules: Rules;
  share?: number;
  mode?: 'threshold' | 'principal-first';
  agents?: Agent[];
  onEdit?: (d: DebtView) => void;
  onTransfer?: (d: DebtView) => void;
  onDelete?: (id: string) => void;
  onBulkSave?: (rows: BulkEditRow[]) => Promise<void>;
}) {
  const [openId, setOpenId] = useState<string>('');
  const [bulk, setBulk] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, BulkEditRow>>({});
  const [saving, setSaving] = useState(false);

  function startBulk() {
    const init: Record<string, BulkEditRow> = {};
    for (const d of debts) {
      init[d.id] = {
        id: d.id,
        debtor_name: d.debtor_name,
        principal: d.principal,
        daily_interest: d.daily_interest ?? 0,
        start_date: d.start_date ?? '',
        agent_id: d.agent_id ?? null,
        off_weekdays: d.off_weekdays ?? [],
      };
    }
    setDrafts(init);
    setBulk(true);
    setOpenId('');
  }

  function patchDraft(id: string, p: Partial<BulkEditRow>) {
    setDrafts({ ...drafts, [id]: { ...drafts[id], ...p } });
  }

  async function saveAll() {
    if (!onBulkSave) return;
    setSaving(true);
    await onBulkSave(Object.values(drafts));
    setSaving(false);
    setBulk(false);
  }

  return (
    <div className="card">
      <div className="head">
        <h3>รายการลงทุน ({debts.length} รายการ)</h3>
        {onBulkSave && debts.length > 0 && !bulk && (
          <button className="sm" onClick={startBulk}>
            <IconEdit width={14} height={14} /> แก้ไขหลายรายการ
          </button>
        )}
        {bulk && (
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="sm" onClick={() => setBulk(false)} disabled={saving}>ยกเลิก</button>
            <button className="primary sm" onClick={saveAll} disabled={saving}>
              {saving ? 'กำลังบันทึก…' : 'บันทึกทั้งหมด'}
            </button>
          </div>
        )}
      </div>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>รายการ</th>
              {bulk && agents && <th>พนักงานเขต</th>}
              <th>วันที่ให้ยืม</th>
              <th>วันหยุดเก็บ</th>
              <th>ต้นปล่อยกู้</th>
              <th>ดอก/วัน</th>
              {!bulk && mode === 'principal-first' && <th>ต้นจริงคงเหลือ</th>}
              {!bulk && <th>{mode === 'principal-first' ? 'คงเหลือ (หักทุกยอด)' : 'ต้นเหลือ'}</th>}
              {!bulk && <th>{mode === 'principal-first' ? 'กำไรเกินทุน' : `ดอกเบี้ยที่ได้${share !== 100 ? ` (${share}%)` : ''}`}</th>}
              {!bulk && <th>{mode === 'principal-first' ? '% คืนทุน' : '% ดอก/ต้น'}</th>}
              {!bulk && <th />}
            </tr>
          </thead>
          <tbody>
            {debts.map((debt) => {
              if (bulk && drafts[debt.id]) {
                const r = drafts[debt.id];
                return (
                  <tr key={debt.id}>
                    <td><input style={{ width: 130 }} value={r.debtor_name} onChange={(e) => patchDraft(debt.id, { debtor_name: e.target.value })} /></td>
                    {agents && (
                      <td>
                        <select value={r.agent_id ?? ''} onChange={(e) => patchDraft(debt.id, { agent_id: e.target.value || null })}>
                          <option value="">ไม่ระบุ</option>
                          {agents.map((a) => <option key={a.id} value={a.id}>{a.district} – {a.name}</option>)}
                        </select>
                      </td>
                    )}
                    <td><input type="date" value={r.start_date} onChange={(e) => patchDraft(debt.id, { start_date: e.target.value })} /></td>
                    <td>
                      <div style={{ display: 'flex', gap: 3, flexWrap: 'wrap', minWidth: 180 }}>
                        {DAYS.map((n, i) => (
                          <label key={i} className="chk" style={{ padding: '2px 5px', fontSize: 12 }}>
                            <input type="checkbox" checked={r.off_weekdays.includes(i)}
                              onChange={(e) => patchDraft(debt.id, { off_weekdays: e.target.checked ? [...r.off_weekdays, i] : r.off_weekdays.filter((x) => x !== i) })} />
                            {n}
                          </label>
                        ))}
                      </div>
                    </td>
                    <td><input type="number" style={{ width: 95 }} value={r.principal} onChange={(e) => patchDraft(debt.id, { principal: Number(e.target.value) })} /></td>
                    <td><input type="number" style={{ width: 80 }} value={r.daily_interest} onChange={(e) => patchDraft(debt.id, { daily_interest: Number(e.target.value) })} /></td>
                  </tr>
                );
              }

              const rows = mode === 'principal-first'
                ? buildPrincipalFirstSchedule(debt.principal, debt.payments)
                : resolveSchedule(debt.principal, debt.payments, rules);
              const last = rows[rows.length - 1];
              const remaining = last ? last.principal_after : debt.principal;
              const interest = ((last ? last.cum_interest : 0) * share) / 100;
              const pct = last ? last.interest_pct : 0;
              const isOpen = openId === debt.id;

              const sortedPayments = [...debt.payments].sort((a, b) => a.pay_date.localeCompare(b.pay_date));
              const actualPrincipalPaid = sortedPayments.reduce((s, p) => s + Number(p.principal_part ?? 0), 0);
              const actualPrincipalRemaining = Math.max(0, debt.principal - actualPrincipalPaid);
              let runningActual = debt.principal;
              const actualByDate = new Map<string, { paid: number; remaining: number }>();
              for (const p of sortedPayments) {
                const pp = Math.min(runningActual, Math.max(0, Number(p.principal_part ?? 0)));
                runningActual = Math.max(0, runningActual - pp);
                actualByDate.set(p.pay_date, { paid: pp, remaining: runningActual });
              }

              return (
                <Fragment key={debt.id}>
                  <tr>
                    <td>
                      <b>{debt.debtor_name}</b>
                      {debt.district && <span className="badge" style={{ marginLeft: 6 }}>เขต {debt.district}</span>}
                    </td>
                    <td className="muted">{debt.start_date || '-'}</td>
                    <td>
                      {debt.off_weekdays && debt.off_weekdays.length > 0
                        ? <span className="badge muted">{[...debt.off_weekdays].sort().map((i) => DAYS[i]).join(', ')}</span>
                        : <span className="muted">เก็บทุกวัน</span>}
                    </td>
                    <td>{fmt(debt.principal)}</td>
                    <td>{debt.daily_interest ? fmt(debt.daily_interest) : '-'}</td>
                    {mode === 'principal-first' && (
                      <td>
                        <b>{fmt(actualPrincipalRemaining)}</b>
                        {actualPrincipalPaid > 0 && (
                          <div><span className="badge info" style={{ fontSize: 11 }}>หักต้นจริง -{fmt(actualPrincipalPaid)}</span></div>
                        )}
                      </td>
                    )}
                    <td><b>{fmt(remaining)}</b></td>
                    <td>
                      {mode === 'principal-first' && remaining > 0 ? (
                        <span className="muted" style={{ fontSize: 12.5 }}>รอคืนทุนอีก {fmt(remaining)}</span>
                      ) : (
                        <b style={{ color: '#047857' }}>{fmt(interest)}</b>
                      )}
                    </td>
                    <td style={{ minWidth: 110 }}>
                      <span className="badge success">{pct.toFixed(2)}%</span>
                      <div className="bar"><i style={{ width: `${Math.min(100, pct)}%` }} /></div>
                    </td>
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                      <div style={{ display: 'inline-flex', gap: 6 }}>
                        <button className="sm" onClick={() => setOpenId(isOpen ? '' : debt.id)}>
                          {isOpen ? 'ซ่อนตาราง' : 'ดูตาราง'}
                        </button>
                        {onTransfer && (
                          <button className="sm" onClick={() => onTransfer(debt)} title="เปลี่ยนนักลงทุน">
                            เปลี่ยนนักลงทุน
                          </button>
                        )}
                        {onEdit && (
                          <button className="sm" onClick={() => onEdit(debt)} title="แก้ไขยอด">
                            <IconEdit width={14} height={14} />
                          </button>
                        )}
                        {onDelete && (
                          <button className="sm danger" onClick={() => onDelete(debt.id)} title="ลบรายการนี้">
                            <IconTrash width={14} height={14} />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                  {isOpen && (
                    <tr>
                      <td colSpan={mode === 'principal-first' ? 10 : 9} style={{ background: 'var(--surface-subtle)', padding: 14 }}>
                        {rows.length === 0 ? (
                          <p className="muted" style={{ margin: 0 }}>ยังไม่มีประวัติการชำระ</p>
                        ) : (
                          <table>
                            <thead>
                              {mode === 'principal-first' ? (
                                <tr><th>วันที่</th><th>จ่าย</th><th>หักต้นจริง</th><th>ต้นจริงเหลือ</th><th>หักต้นให้เห็น (เหลือ)</th><th>ดอก (เกินทุน)</th><th>%</th></tr>
                              ) : (
                                <tr><th>วันที่</th><th>จ่าย</th><th>หักต้น</th><th>ดอก</th><th>ต้นคงเหลือ</th><th>ดอกสะสม</th><th>%</th></tr>
                              )}
                            </thead>
                            <tbody>
                              {rows.map((r) => {
                                const act = actualByDate.get(r.pay_date);
                                return mode === 'principal-first' ? (
                                  <tr key={r.pay_date}>
                                    <td>{r.pay_date}</td>
                                    <td>{fmt(r.amount_paid)}</td>
                                    <td>{act && act.paid > 0 ? <span className="badge info">{fmt(act.paid)}</span> : '0'}</td>
                                    <td><b>{fmt(act ? act.remaining : debt.principal)}</b></td>
                                    <td><b>{fmt(r.principal_after)}</b></td>
                                    <td>{fmt(r.interest_part)}</td>
                                    <td><span className="badge success">{r.interest_pct.toFixed(2)}%</span></td>
                                  </tr>
                                ) : (
                                  <tr key={r.pay_date}>
                                    <td>{r.pay_date}</td><td>{fmt(r.amount_paid)}</td><td>{fmt(r.principal_part)}</td>
                                    <td>{fmt(r.interest_part)}</td><td>{fmt(r.principal_after)}</td><td>{fmt(r.cum_interest)}</td>
                                    <td><span className="badge success">{r.interest_pct.toFixed(2)}%</span></td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        )}
                        {debt.skips && debt.skips.length > 0 && (
                          <div style={{ marginTop: 10 }}>
                            <strong style={{ fontSize: 13 }}>วันที่เก็บไม่ได้:</strong>
                            <ul className="list-clean">
                              {debt.skips.map((s, i) => <li key={i}><span>{s.pay_date}</span><span className="badge warning">{s.reason}</span></li>)}
                            </ul>
                          </div>
                        )}
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** Single debt card kept for compatibility if needed. */
export default function DebtCard({ debt, rules, share = 100, onEdit, onDelete }: { debt: DebtView; rules: Rules; share?: number; onEdit?: () => void; onDelete?: () => void }) {
  return (
    <DebtTable
      debts={[debt]}
      rules={rules}
      share={share}
      onEdit={onEdit ? () => onEdit() : undefined}
      onDelete={onDelete ? () => onDelete() : undefined}
    />
  );
}
