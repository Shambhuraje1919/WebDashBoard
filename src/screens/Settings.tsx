// Settings: owner profile, orb look (colour, size, ring, voice), and language. All also by voice.
import { useEffect, useRef, useState } from 'react';
import { Check, Camera, Trash2, MessageCircle } from 'lucide-react';
import { useStore, type SettingsTab } from '../utils/store';
import { api, auth, refreshProfile, type UploadRow, type WAStatus , type StaffRow } from '../utils/api';
import { useT } from '../utils/i18n';
import { LANGS, ORB_COLORS, VOICES, SHOP_TYPES, LICENSE_TYPES, STATES, type Profile } from '../domain/profile';
import { Orb } from '../components/Orb';
import { VoiceStyle } from '../components/VoiceStyle';

const TABS: SettingsTab[] = ['Profile', 'WhatsApp', 'Orb', 'Bhasha', 'Uploads', 'Staff'];

export function Settings({ toast }: { toast: (m: string) => void }) {
  const t = useT();
  const tab = useStore(s => s.settingsTab);
  const pr = useStore(s => s.profile);
  const owner = useStore(s => s.role) === 'Owner';
  useEffect(() => { refreshProfile().catch(() => {}); }, []);
  const save = async (p: Parameters<typeof api.profile.set>[0], msg = true) => {
    useStore.setState({ profile: await api.profile.set(p) });
    if (msg) toast(t('Save ho gaya'));
  };
  return (
    <div className="settings">
      <nav className="sheet-tabs" role="tablist">
        {TABS.filter(x => owner || x !== 'Staff').map(x => <button key={x} data-label={x} role="tab" aria-selected={tab === x} className={tab === x ? 'on' : ''} onClick={() => useStore.setState({ settingsTab: x })}>{t(x)}</button>)}
      </nav>
      {tab === 'Profile' && <ProfileForm pr={pr} save={save} />}
      {tab === 'WhatsApp' && <WaForm pr={pr} save={save} />}
      {tab === 'Orb' && <OrbForm pr={pr} save={save} />}
      {tab === 'Bhasha' && <LangForm pr={pr} save={save} />}
      {tab === 'Staff' && owner && <StaffForm toast={toast} />}
      {tab === 'Uploads' && <UploadsList />}
    </div>
  );
}

type Save = (p: Parameters<typeof api.profile.set>[0], msg?: boolean) => Promise<void>;

const PROFILE_KEYS = ['owner_name', 'phone', 'whatsapp', 'email', 'shop_name', 'shop_type', 'address', 'pincode', 'city', 'state',
  'open_time', 'close_time', 'license_type', 'gstin', 'pan', 'upi'] as const;
type PF = Record<(typeof PROFILE_KEYS)[number], string> & { license_no: string; license_expiry: string };
const pick = (pr: Profile, info?: { license_no?: string; license_expiry?: string }): PF =>
  ({ ...Object.fromEntries(PROFILE_KEYS.map(k => [k, pr[k] ?? ''])), license_no: info?.license_no ?? '', license_expiry: info?.license_expiry ?? '' }) as PF;

/** Shrink a photo to 256 px JPEG so it fits in the profile. */
async function smallPhoto(file: File): Promise<string> {
  const img = await createImageBitmap(file);
  const k = 256 / Math.max(img.width, img.height), c = document.createElement('canvas');
  c.width = Math.round(img.width * Math.min(1, k)); c.height = Math.round(img.height * Math.min(1, k));
  c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.82);
}

function ProfileForm({ pr, save }: { pr: Profile; save: Save }) {
  const t = useT();
  const info = useStore(s => s.shop?.info);
  const [f, setF] = useState<PF>(pick(pr, info));
  const [dirty, setDirty] = useState(false);
  useEffect(() => { if (!dirty) setF(pick(pr, info)); }, [pr, info]);
  const upd = (k: keyof PF, v: string) => { setF(x => ({ ...x, [k]: v })); setDirty(true); };
  const txt = (k: keyof PF, label: string, ph: string, o: { mode?: 'tel' | 'email' | 'numeric'; type?: string; wide?: boolean } = {}) => (
    <label className={`set-field ${o.wide ? 'wide' : ''}`}><span className="lbl">{t(label)}</span>
      <input className="inp" type={o.type ?? 'text'} inputMode={o.mode} placeholder={ph} value={f[k]} onChange={e => upd(k, e.target.value)} /></label>
  );
  const sel = (k: keyof PF, label: string, opts: string[]) => (
    <label className="set-field"><span className="lbl">{t(label)}</span>
      <select className="inp" value={f[k]} onChange={e => upd(k, e.target.value)}><option value="">—</option>{opts.map(o => <option key={o}>{o}</option>)}</select></label>
  );
  const submit = async () => {
    const { license_no, license_expiry, ...rest } = f;
    await save(rest);
    await api.shop.setInfo({ license_no, license_expiry });
    setDirty(false);
  };
  const photo = async (file?: File) => { if (file) await save({ photo: await smallPhoto(file) }); };
  return (
    <div className="set-stack">
      <section className="card set-card">
        <div className="profile-head">
          <label className="avatar big photo-pick" title={t('Photo badlo')}>
            {pr.photo ? <img src={pr.photo} alt="" /> : (pr.owner_name || 'F').slice(0, 1).toUpperCase()}
            <span className="photo-cam"><Camera size={14} /></span>
            <input type="file" accept="image/*" hidden onChange={e => photo(e.target.files?.[0])} />
          </label>
          <div><strong className="profile-name">{pr.owner_name || t('Aapka naam')}</strong>
            <div className="muted small">{[pr.shop_name, pr.city].filter(Boolean).join(', ') || t('Dukaan ka naam')}</div>
            {pr.photo && <button className="link-btn small" onClick={() => save({ photo: '' })}>{t('Photo hatao')}</button>}</div>
        </div>
        <h3 className="set-h">{t('Aapke baare mein')}</h3>
        <div className="set-grid">
          {txt('owner_name', 'Aapka naam', 'jaise Ramesh Patil')}
          {txt('phone', 'Mobile', '98XXXXXXXX', { mode: 'tel' })}
          {txt('whatsapp', 'WhatsApp number', 'agar alag hai', { mode: 'tel' })}
          {txt('email', 'Email', 'naam@gmail.com', { mode: 'email', type: 'email' })}
        </div>
      </section>
      <section className="card set-card">
        <h3 className="set-h">{t('Dukaan')}</h3>
        <div className="set-grid">
          {txt('shop_name', 'Dukaan ka naam', 'jaise Patil Wines')}
          {sel('shop_type', 'Dukaan ka prakar', SHOP_TYPES)}
          {txt('address', 'Pata', 'Dukaan no, road, area', { wide: true })}
          {txt('pincode', 'Pincode', '411001', { mode: 'numeric' })}
          {txt('city', 'Shehar', 'jaise Pune')}
          {sel('state', 'Rajya', STATES)}
          {txt('open_time', 'Khulne ka time', '', { type: 'time' })}
          {txt('close_time', 'Band hone ka time', '', { type: 'time' })}
        </div>
      </section>
      <section className="card set-card">
        <h3 className="set-h">{t('License aur tax')}</h3>
        <div className="set-grid">
          {sel('license_type', 'License type', LICENSE_TYPES)}
          {txt('license_no', 'License number', 'jaise FL-II/123/2024')}
          {txt('license_expiry', 'License kab tak', '', { type: 'date' })}
          {txt('gstin', 'GSTIN', '27ABCDE1234F1Z5')}
          {txt('pan', 'PAN', 'ABCDE1234F')}
        </div>
      </section>
      <section className="card set-card">
        <h3 className="set-h">{t('Paisa lene ke liye')}</h3>
        <div className="set-grid">
          {txt('upi', 'UPI ID', 'jaise patilwines@ybl')}
        </div>
        <p className="muted small">{t('Udhaar ki yaad dilane wale WhatsApp mein ye UPI ID jayega.')}</p>
      </section>
      <div className="set-save"><button className="btn primary big-btn" disabled={!dirty} onClick={submit}>{t('Save')}</button>
        <span className="muted small">{t('Bolo: "Mera UPI patilwines@ybl hai"')}</span></div>
    </div>
  );
}

function OrbForm({ pr, save }: { pr: Profile; save: Save }) {
  const t = useT();
  return (
    <div className="set-two">
      <section className="card set-card">
        <p className="muted small">{t('Bolo: "Orb ka rang hara karo"')}</p>
        <h3 className="lbl">{t('Rang')}</h3>
        <div className="swatches">{ORB_COLORS.map(c => (
          <button key={c.id} className={`swatch ${pr.orb.color === c.id ? 'on' : ''}`} style={{ filter: `hue-rotate(${c.hue}deg)` }}
            onClick={() => save({ orb: { color: c.id } }, false)} aria-label={c.label} aria-pressed={pr.orb.color === c.id}>
            <span className="swatch-dot" />{pr.orb.color === c.id && <Check size={16} className="swatch-tick" />}<span className="swatch-name">{c.label}</span>
          </button>))}</div>
        <h3 className="lbl">{t('Size')}</h3>
        <div className="seg">{(['s', 'm', 'l'] as const).map(s => (
          <button key={s} className={pr.orb.size === s ? 'on' : ''} onClick={() => save({ orb: { size: s } }, false)}>{t(s === 's' ? 'Chhota' : s === 'm' ? 'Beech' : 'Bada')}</button>))}</div>
        <h3 className="lbl">{t('Awaaz ki lehar (ring)')}</h3>
        <div className="seg">{[true, false].map(v => (
          <button key={String(v)} className={pr.orb.ring === v ? 'on' : ''} onClick={() => save({ orb: { ring: v } }, false)}>{t(v ? 'Chalu' : 'Band')}</button>))}</div>
        <h3 className="lbl">{t('Uski awaaz')}</h3>
        <VoiceStyle />
        <select className="inp" value={pr.voice} onChange={async e => { const v = e.target.value; await save({ voice: v }); const { rt } = await import('../utils/realtime'); void rt.switchVoice(); }}>
          {VOICES.map(v => <option key={v.id} value={v.id}>{v.label}</option>)}
        </select>
        <p className="muted small">Baat karte hue bhi badal sakte hain: robot turant, nayi awaaz ek second mein.</p>
      </section>
      <section className="card set-card orb-preview"><Orb /></section>
    </div>
  );
}

function LangForm({ pr, save }: { pr: Profile; save: Save }) {
  const t = useT();
  return (
    <section className="card set-card">
      <h3 className="lbl">{t('Wo kis bhasha mein bole?')}</h3>
      <div className="lang-tiles">{LANGS.map(l => (
        <button key={l.id} className={`lang-tile ${pr.lang === l.id ? 'on' : ''}`} onClick={() => save({ lang: l.id })} aria-pressed={pr.lang === l.id}>
          <strong>{l.native}</strong><span className="muted small">{l.label}</span>{pr.lang === l.id && <Check size={18} />}
        </button>))}</div>
      <p className="muted small">{t('Agli baat se nayi bhasha')}. {t('Bolo: "Marathi mein bolo"')}</p>
    </section>
  );
}

/** Who may chat with the AI on WhatsApp. The owner's own mobile is always allowed. */
/** Top of the WhatsApp tab: is the phone linked? One button opens the QR window. */
/** Owner only: employees who use the mobile app (sales, stock, deliveries, udhaar). */
function StaffForm({ toast }: { toast: (m: string) => void }) {
  const t = useT();
  const [list, setList] = useState<StaffRow[] | null>(null);
  const [name, setName] = useState(''), [username, setUsername] = useState(''), [password, setPassword] = useState('');
  const [err, setErr] = useState('');
  const refresh = () => auth.staff().then(setList).catch(e => setErr(e.message));
  useEffect(() => { refresh(); const f = () => refresh(); window.addEventListener('staff-changed', f); return () => window.removeEventListener('staff-changed', f); }, []);
  const add = async () => {
    setErr('');
    try { setList(await auth.addStaff({ name, username, password })); toast(t('Staff jud gaya')); setName(''); setUsername(''); setPassword(''); }
    catch (e) { setErr((e as Error).message); }
  };
  const remove = async (s: StaffRow) => {
    if (!confirm(`${s.name} (${s.username}) ko hata dein? Woh turant sign out ho jayenge.`)) return;
    try { setList(await auth.removeStaff(s.username)); toast(t('Staff hata diya')); } catch (e) { setErr((e as Error).message); }
  };
  return (
    <div className="set-stack">
      <section className="card set-card">
        <h3 className="set-h">{t('Staff')}</h3>
        <p className="muted small">{t('Staff sirf mobile app chalate hain: bikri, stock, maal aana, udhaar. Settings, scheme, rate, delete aur WhatsApp sirf aap.')}</p>
        {list === null ? <p className="muted small">Loading…</p> : !list.length ? <p className="muted small">{t('Abhi koi staff nahi.')}</p> : (
          <ul className="staff-list">
            {list.map(s => (
              <li key={s.username}><div><strong>{s.name}</strong><span className="muted small"> · {s.username}</span></div>
                <button className="icon-btn" aria-label={`Remove ${s.name}`} title={t('Hatao')} onClick={() => remove(s)}><Trash2 size={16} /></button></li>
            ))}
          </ul>
        )}
      </section>
      <section className="card set-card">
        <h3 className="set-h">{t('Naya staff')}</h3>
        <div className="staff-form">
          <input className="input" placeholder={t('Naam')} value={name} onChange={e => setName(e.target.value)} aria-label="Staff name" />
          <input className="input" placeholder={t('Username (ya mobile number)')} value={username} autoCapitalize="none" onChange={e => setUsername(e.target.value)} aria-label="Staff username" />
          <input className="input" placeholder={t('Password (6+ akshar)')} type="password" value={password} onChange={e => setPassword(e.target.value)} aria-label="Staff password" />
          <button className="btn primary" onClick={add} disabled={!name.trim() || !username.trim() || password.length < 6}>{t('Staff jodo')}</button>
        </div>
        {err && <p className="err small">{err}</p>}
        <p className="muted small">{t('Bolo: "Raju ko staff mein jodo, username raju, password raju123"')}</p>
      </section>
    </div>
  );
}

function WaLink() {
  const t = useT();
  const open = useStore(s => s.waOpen);
  const [st, setSt] = useState<WAStatus | null>(null);
  useEffect(() => { api.wa.status().then(setSt).catch(() => {}); }, [open]);
  const on = st?.state === 'open';
  return (
    <section className="card set-card wa-link">
      <div><strong>{on ? t('WhatsApp juda hua hai') : t('WhatsApp juda nahi hai')}</strong>
        <p className="muted small">{on ? `${st?.me ?? ''} · ${t('PO isi number se supplier ko jaate hain.')}` : t('QR scan karke apna WhatsApp jodiye. Phir PO aur AI jawab isi number se.')}</p></div>
      <button className="btn" onClick={() => useStore.setState({ waOpen: true })}>{on ? t('Dekho') : t('QR se jodo')}</button>
    </section>
  );
}

function WaForm({ pr, save }: { pr: Profile; save: Save }) {
  const t = useT();
  const [name, setName] = useState(''), [phone, setPhone] = useState(''), [role, setRole] = useState<'staff' | 'owner'>('staff');
  const [err, setErr] = useState('');
  const own = pr.whatsapp || pr.phone;
  const add = async () => {
    const d = phone.replace(/\D/g, '').replace(/^91(?=\d{10}$)/, '');
    if (!name.trim()) return setErr(t('Naam likhiye'));
    if (!/^[6-9]\d{9}$/.test(d)) return setErr(t('Number 10 digit ka chahiye'));
    if (pr.wa_allowed.some(u => u.phone === d) || d === own) return setErr(t('Ye number pehle se hai'));
    setErr('');
    await save({ wa_allowed: [...pr.wa_allowed, { name: name.trim(), phone: d, role }] });
    setName(''); setPhone('');
  };
  return (
    <div className="set-stack">
      <WaLink />
      <section className="card set-card">
        <div className="wa-ai-head">
          <MessageCircle size={28} />
          <div><strong>{t('WhatsApp pe FreeDive se baat karo')}</strong>
            <p className="muted small">{t('Site khole bina: "2 peti Kingfisher bika", "Royal Stag kitna hai?", "Aaj ki report". Voice note bhi chalega.')}</p></div>
        </div>
        <div className="seg">{[true, false].map(v => (
          <button key={String(v)} className={pr.wa_ai === v ? 'on' : ''} onClick={() => save({ wa_ai: v }, false)}>{t(v ? 'Chalu' : 'Band')}</button>))}</div>
        <p className="muted small">{t('Sirf neeche ke numbers ko jawab milega. Baaki sab (customer, dost) ko AI kabhi jawab nahi dega.')}</p>
      </section>
      <section className="card set-card">
        <h3 className="set-h">{t('Kaun baat kar sakta hai')}</h3>
        <table className="table wa-list"><thead><tr><th>{t('Naam')}</th><th>{t('Mobile')}</th><th>{t('Kya kar sakta hai')}</th><th /></tr></thead>
          <tbody>
            <tr><td>{pr.owner_name || t('Aap')}</td><td>{own ? `+91 ${own}` : <span className="muted">{t('Profile mein mobile daalo')}</span>}</td><td><span className="pill pill-ok">{t('Malik: sab kuch')}</span></td><td /></tr>
            {pr.wa_allowed.map(u => (
              <tr key={u.phone}><td>{u.name}</td><td>+91 {u.phone}</td>
                <td><span className={`pill ${u.role === 'owner' ? 'pill-ok' : ''}`}>{u.role === 'owner' ? t('Malik: sab kuch') : t('Staff: bikri, stock, maal')}</span></td>
                <td><button className="icon-btn" aria-label={`Remove ${u.name}`} onClick={() => save({ wa_allowed: pr.wa_allowed.filter(x => x.phone !== u.phone) })}><Trash2 size={15} /></button></td></tr>))}
          </tbody>
        </table>
        <div className="shop-form wa-add">
          <input className="inp" placeholder={t('Naam (jaise Raju)')} value={name} onChange={e => setName(e.target.value)} aria-label="Name" />
          <input className="inp narrow-inp" inputMode="tel" placeholder="98XXXXXXXX" value={phone} onChange={e => setPhone(e.target.value)} aria-label="Mobile" />
          <select className="inp narrow-inp" value={role} onChange={e => setRole(e.target.value as 'staff' | 'owner')}>
            <option value="staff">{t('Staff')}</option><option value="owner">{t('Malik')}</option></select>
          <button className="btn primary" onClick={add}>{t('Jodo')}</button>
        </div>
        {err && <p className="err small">{err}</p>}
        <p className="muted small">{t('WhatsApp link hona chahiye (upar QR se jodiye).')} {t('Bolo: "Raju 9876543210 ko WhatsApp AI mein jodo"')}</p>
      </section>
      <TryChat pr={pr} />
    </div>
  );
}

/** Chat with the WhatsApp AI right here (same brain, no phone needed), styled like a WhatsApp chat. */
type Msg = { me: boolean; text: string; at: Date };
const hhmm = (d: Date) => d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }).toLowerCase();
/** WhatsApp text: *bold*, _italic_, line breaks. */
function waText(t: string) {
  return t.split('\n').map((line, i) => (
    <span key={i}>{i > 0 && <br />}{line.split(/(\*[^*\n]+\*|_[^_\n]+_)/g).map((part, j) =>
      /^\*.+\*$/.test(part) ? <b key={j}>{part.slice(1, -1)}</b> : /^_.+_$/.test(part) ? <i key={j}>{part.slice(1, -1)}</i> : part)}</span>
  ));
}

function TryChat({ pr }: { pr: Profile }) {
  const t = useT();
  const [as, setAs] = useState('');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  // Stay glued to the newest message, like WhatsApp.
  useEffect(() => { const el = box.current; if (el) el.scrollTo({ top: el.scrollHeight, behavior: msgs.length > 1 ? 'smooth' : 'auto' }); }, [msgs, busy]);
  const send = async (q0?: string) => {
    const q = (q0 ?? text).trim();
    if (!q || busy) return;
    setMsgs(m => [...m, { me: true, text: q, at: new Date() }]); setText(''); setBusy(true);
    try { const { reply } = await api.wa.tryChat(q, as || undefined); setMsgs(m => [...m, { me: false, text: reply, at: new Date() }]); }
    catch (e) { setMsgs(m => [...m, { me: false, text: (e as Error).message, at: new Date() }]); }
    finally { setBusy(false); input.current?.focus(); }
  };
  const who = as ? pr.wa_allowed.find(u => u.phone === as) : null;
  return (
    <section className="card set-card">
      <div className="wa-try-top">
        <h3 className="set-h">{t('Yahan try karo')}</h3>
        <select className="inp narrow-inp" value={as} onChange={e => { setAs(e.target.value); setMsgs([]); }} aria-label="Chat as">
          <option value="">{pr.owner_name || t('Malik')} ({t('Malik')})</option>
          {pr.wa_allowed.map(u => <option key={u.phone} value={u.phone}>{u.name} ({u.role === 'owner' ? t('Malik') : t('Staff')})</option>)}
        </select>
      </div>
      <div className="wac">
        <header className="wac-head">
          <span className="wac-ava">F</span>
          <div className="wac-who"><b>FreeDive AI</b><span>{busy ? 'typing…' : 'online'}</span></div>
          {who && <span className="wac-as">{who.name}</span>}
        </header>
        <div className="wac-body" ref={box} aria-live="polite">
          <div className="wac-day"><span>{t('Aaj')}</span></div>
          <div className="wac-note">🔒 {t('Sirf aapke list wale numbers ko AI jawab deta hai.')}</div>
          {msgs.length === 0 && (
            <div className="wac-chips">{['Aaj ki report', 'Kitna udhaar baaki hai?', 'Royal Stag Quarter kitna hai?', 'Kya stock kam hai?'].map(c =>
              <button key={c} onClick={() => send(c)}>{c}</button>)}</div>
          )}
          {msgs.map((m, i) => {
            const first = i === 0 || msgs[i - 1].me !== m.me;
            return (
              <div key={i} className={`wac-msg ${m.me ? 'out' : 'in'} ${first ? 'tail' : ''}`}>
                <div className="wac-text">{waText(m.text)}</div>
                <span className="wac-meta">{hhmm(m.at)}{m.me && <span className="wac-ticks" aria-label="read">✓✓</span>}</span>
              </div>
            );
          })}
          {busy && <div className="wac-msg in tail wac-typing" aria-label="typing"><i /><i /><i /></div>}
        </div>
        <div className="wac-bar">
          <input ref={input} className="wac-input" value={text} onChange={e => setText(e.target.value)} onKeyDown={e => e.key === 'Enter' && send()} placeholder={t('Message likho…')} aria-label="Message" />
          <button className="wac-send" disabled={busy || !text.trim()} onClick={() => send()} aria-label="Send">
            <svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor"><path d="M3.4 20.4 21 12 3.4 3.6 3.4 10l12.6 2-12.6 2z" /></svg>
          </button>
        </div>
      </div>
    </section>
  );
}

/** Who uploaded which scheme photo / PDF, when, from which IP and device (last 90 days). */
function UploadsList() {
  const t = useT();
  const [rows, setRows] = useState<UploadRow[] | null>(null);
  useEffect(() => { api.uploads().then(setRows).catch(() => setRows([])); }, []);
  const when = (iso: string) => new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  return (
    <section className="card set-card">
      <h3 className="lbl">{t('Upload history')}</h3>
      <p className="muted small">{t('Kisne kab kya upload kiya: IP aur device ke saath. 90 din tak rakha jaata hai.')}</p>
      {rows === null ? <p className="muted small">…</p> : !rows.length ? <p className="muted small">{t('Abhi koi upload nahi.')}</p> : (
        <div className="up-list">
          {rows.map(r => (
            <div key={r.id} className={`up-row${r.ok ? '' : ' fail'}`}>
              <div className="up-top"><b>{when(r.at)}</b><span className="muted">{r.kind === 'po-pdf' ? 'PO PDF' : 'Scheme'} · {r.kb} KB{r.ok ? '' : ` · ${t('fail')}`}</span></div>
              <div className="up-file">{r.file}{r.note ? <span className="muted"> — {r.note}</span> : null}</div>
              <div className="muted small">{r.user} · {r.device} · IP {r.ip}</div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
