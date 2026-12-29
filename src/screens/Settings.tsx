// Settings: owner profile, orb look (colour, size, ring, voice), and language. All also by voice.
import { useEffect, useState } from 'react';
import { Check, Camera } from 'lucide-react';
import { useStore, type SettingsTab } from '../utils/store';
import { api, refreshProfile } from '../utils/api';
import { useT } from '../utils/i18n';
import { LANGS, ORB_COLORS, VOICES, SHOP_TYPES, LICENSE_TYPES, STATES, type Profile } from '../domain/profile';
import { Orb } from '../components/Orb';

const TABS: SettingsTab[] = ['Profile', 'Orb', 'Bhasha'];

export function Settings({ toast }: { toast: (m: string) => void }) {
  const t = useT();
  const tab = useStore(s => s.settingsTab);
  const pr = useStore(s => s.profile);
  useEffect(() => { refreshProfile().catch(() => {}); }, []);
  const save = async (p: Parameters<typeof api.profile.set>[0], msg = true) => {
    useStore.setState({ profile: await api.profile.set(p) });
    if (msg) toast(t('Save ho gaya'));
  };
  return (
    <div className="settings">
      <nav className="sheet-tabs" role="tablist">
        {TABS.map(x => <button key={x} role="tab" aria-selected={tab === x} className={tab === x ? 'on' : ''} onClick={() => useStore.setState({ settingsTab: x })}>{t(x)}</button>)}
      </nav>
      {tab === 'Profile' && <ProfileForm pr={pr} save={save} />}
      {tab === 'Orb' && <OrbForm pr={pr} save={save} />}
      {tab === 'Bhasha' && <LangForm pr={pr} save={save} />}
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
        <select className="inp" value={pr.voice} onChange={e => save({ voice: e.target.value })}>
          {VOICES.map(v => <option key={v.id} value={v.id}>{v.label}</option>)}
        </select>
        <p className="muted small">{t('Agli baat se nayi bhasha').replace('bhasha', 'awaaz')}</p>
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
