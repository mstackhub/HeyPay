import { useEffect, useState, type ReactNode } from 'react';
import { IconTrash } from './Icons';

export default function ConfirmDeleteModal({
  message,
  children,
  onConfirm,
  onCancel,
}: {
  message: string | null;
  children?: ReactNode;
  onConfirm: () => Promise<void> | void;
  onCancel: () => void;
}) {
  const [left, setLeft] = useState(120);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!message) return;
    setLeft(120);
    setBusy(false);
    const id = setInterval(() => {
      setLeft((prev) => {
        if (prev <= 1) {
          clearInterval(id);
          onCancel();
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(id);
  }, [message, onCancel]);

  if (!message) return null;

  const mins = Math.floor(left / 60);
  const secs = String(left % 60).padStart(2, '0');

  async function handleConfirm() {
    setBusy(true);
    await onConfirm();
    setBusy(false);
  }

  return (
    <div className="overlay" onClick={onCancel}>
      <div className="modal" style={{ maxWidth: 420 }} onClick={(e) => e.stopPropagation()}>
        <div className="head">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span className="badge" style={{ background: 'var(--danger-soft)', color: 'var(--danger)', padding: 8 }}>
              <IconTrash width={18} height={18} />
            </span>
            <h3 style={{ margin: 0 }}>ยืนยันการลบข้อมูล</h3>
          </div>
          <span className="badge warning">{mins}:{secs}</span>
        </div>
        <p style={{ margin: '10px 0 4px', fontSize: 15 }}>{message}</p>
        {children}
        <p className="muted" style={{ margin: '8px 0 0', fontSize: 12.5 }}>
          หน้าต่างนี้จะปิดอัตโนมัติภายใน {mins}:{secs} นาที หากไม่มีการยืนยัน
        </p>
        <div className="row end">
          <button onClick={onCancel} disabled={busy}>ยกเลิก</button>
          <button className="danger" onClick={handleConfirm} disabled={busy}>
            {busy ? 'กำลังลบ…' : 'ยืนยันการลบ'}
          </button>
        </div>
      </div>
    </div>
  );
}
