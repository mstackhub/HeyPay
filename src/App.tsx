import { useEffect, useState } from 'react';
import { NavLink, Navigate, Route, Routes } from 'react-router-dom';
import type { Session } from '@supabase/supabase-js';
import { configured, supabase } from './lib/supabase';
import { useData } from './lib/useData';
import Dashboard from './pages/Dashboard';
import Debtors from './pages/Debtors';
import Agents from './pages/Agents';
import { InvestorDetail, Investors } from './pages/Investors';
import Settings from './pages/Settings';
import InvestorPublic from './pages/InvestorPublic';
import { IconCheckCircle, IconLogout, IconSettings, IconTrending, IconUsers, IconWallet } from './components/Icons';

function Login() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setMsg('');
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    setBusy(false);
    if (error) setMsg('อีเมลหรือรหัสผ่านไม่ถูกต้อง');
  }

  return (
    <div className="login-page">
      <form className="login-card" onSubmit={submit}>
        <div className="login-head">
          <div className="brand-mark">H</div>
          <h2>เข้าสู่ระบบ HeyPay</h2>
          <p className="muted" style={{ margin: 0, fontSize: 13.5 }}>ระบบจัดการสายเก็บเงินและพอร์ตนักลงทุน</p>
        </div>
        {!configured && <div className="alert">ยังไม่ได้ตั้งค่า VITE_SUPABASE_URL / ANON_KEY ใน .env</div>}
        <label>อีเมล<input type="email" required placeholder="admin@example.com" value={email} onChange={(e) => setEmail(e.target.value)} /></label>
        <label>รหัสผ่าน<input type="password" required placeholder="••••••••" value={password} onChange={(e) => setPassword(e.target.value)} /></label>
        <button className="primary" type="submit" disabled={busy} style={{ width: '100%', padding: '11px 16px' }}>
          {busy ? 'กำลังเข้าสู่ระบบ…' : 'เข้าสู่ระบบ'}
        </button>
        {msg && <div className="alert">{msg}</div>}
      </form>
    </div>
  );
}

function Admin() {
  const data = useData();
  return (
    <div className="layout">
      <nav className="sidebar">
        <div className="brand">
          <div className="brand-mark">H</div>
          <div className="brand-text">
            <strong>HeyPay</strong>
            <span>ระบบจัดการแอดมิน</span>
          </div>
        </div>
        <NavLink to="/dashboard"><IconCheckCircle /> เช็คยอดรายวัน</NavLink>
        <NavLink to="/debtors"><IconTrending /> ลูกหนี้ &amp; สัญญา</NavLink>
        <NavLink to="/investors"><IconWallet /> นักลงทุน</NavLink>
        <NavLink to="/agents"><IconUsers /> พนักงานเขต</NavLink>
        <NavLink to="/settings"><IconSettings /> ตั้งค่าระบบ</NavLink>
        <button className="logout-btn" onClick={() => supabase.auth.signOut()}>
          <IconLogout width={16} height={16} /> ออกจากระบบ
        </button>
      </nav>
      <main>
        <Routes>
          <Route path="/dashboard" element={<Dashboard data={data} />} />
          <Route path="/collections" element={<Navigate to="/dashboard?tab=history" replace />} />
          <Route path="/debtors" element={<Debtors data={data} />} />
          <Route path="/investors" element={<Investors data={data} />} />
          <Route path="/investors/:id" element={<InvestorDetail data={data} />} />
          <Route path="/agents" element={<Agents data={data} />} />
          <Route path="/settings" element={<Settings data={data} />} />
          <Route path="*" element={<Navigate to="/dashboard" replace />} />
        </Routes>
      </main>
    </div>
  );
}

export default function App() {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, []);
  return (
    <Routes>
      <Route path="/i/:token" element={<InvestorPublic />} />
      <Route path="*" element={session === undefined ? <div className="login-page"><p className="muted">กำลังโหลด…</p></div> : session ? <Admin /> : <Login />} />
    </Routes>
  );
}
