'use client';

import { useCallback, useEffect, useState } from 'react';
import { Loader2, Send, Users, AlertCircle, CheckCircle2, RefreshCw } from 'lucide-react';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, Legend, CartesianGrid } from 'recharts';
import type { WaAccess } from '@/lib/wa-access';
import type { CampaignStats, MemberStats } from '@/lib/data/whatsapp';

interface Tpl { name: string; language: string; body: string; variableCount: number; headerFormat: string; category: string }
interface Variable { source: 'field' | 'text'; value: string }
interface Preview { count: number; capped: boolean; max: number; skipped_opt_out: number; sample: { name: string; wa_id: string; text: string }[] }
interface Analytics {
  campaigns: CampaignStats[];
  members: (MemberStats & { username: string })[];
  daily: { day: string; sent: number; received: number }[];
  totals: { chats: number; open_chats: number; unassigned: number; opted_out: number; sent_30d: number; received_30d: number };
}

const FIELDS = [
  { value: 'business_name', label: 'Business name' },
  { value: 'city', label: 'City' },
  { value: 'category', label: 'Category' },
  { value: 'website', label: 'Website' },
];

type Tab = 'new' | 'results' | 'team';

export default function CampaignsClient({ access, statuses }: { access: WaAccess; statuses: string[] }) {
  const [tab, setTab] = useState<Tab>(access.campaigns ? 'new' : 'results');
  const tabs: { id: Tab; label: string }[] = [
    ...(access.campaigns ? [{ id: 'new' as Tab, label: 'New campaign' }] : []),
    { id: 'results', label: 'Campaign results' },
    ...(access.analytics ? [{ id: 'team' as Tab, label: 'Team analytics' }] : []),
  ];
  return (
    <div className="p-8 max-w-6xl mx-auto w-full space-y-6">
      <header>
        <h1 className="text-3xl font-extrabold tracking-tight text-white">WhatsApp Campaigns</h1>
        <p className="text-[var(--text-muted)] mt-1">Send approved templates to a group of leads and see how they perform.</p>
      </header>
      <div className="flex gap-2">
        {tabs.map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            className={`px-4 py-2 rounded-xl text-sm font-semibold transition ${tab === t.id ? 'bg-[var(--brand-500)] text-black' : 'bg-[var(--surface-3)] text-[var(--text-secondary)] hover:text-white'}`}
          >
            {t.label}
          </button>
        ))}
      </div>
      {tab === 'new' && <NewCampaign statuses={statuses} viewAll={access.viewAll} onDone={() => setTab('results')} />}
      {tab === 'results' && <Results />}
      {tab === 'team' && <TeamAnalytics />}
    </div>
  );
}

// ─── New campaign ────────────────────────────────────────────

function NewCampaign({ statuses, viewAll, onDone }: { statuses: string[]; viewAll: boolean; onDone: () => void }) {
  const [templates, setTemplates] = useState<Tpl[]>([]);
  const [tplError, setTplError] = useState('');
  const [loadingTpl, setLoadingTpl] = useState(true);
  const [name, setName] = useState('');
  const [key, setKey] = useState('');
  const [vars, setVars] = useState<Variable[]>([]);
  const [selStatuses, setSelStatuses] = useState<string[]>([]);
  const [tags, setTags] = useState('');
  const [city, setCity] = useState('');
  const [mineOnly, setMineOnly] = useState(!viewAll);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState<'preview' | 'send' | null>(null);
  const [error, setError] = useState('');
  const [result, setResult] = useState<{ sent: number; failed: number; first_error: string; left_out: number } | null>(null);
  const [confirm, setConfirm] = useState(false);

  useEffect(() => {
    fetch('/api/whatsapp/templates')
      .then((r) => r.json())
      .then((d) => (d.success ? setTemplates(d.data) : setTplError(d.error)))
      .catch(() => setTplError('Could not load templates'))
      .finally(() => setLoadingTpl(false));
  }, []);

  const tpl = templates.find((t) => `${t.name}|${t.language}` === key);
  const usable = templates.filter((t) => !t.headerFormat || t.headerFormat === 'TEXT');

  const body = useCallback(() => ({
    name: name || tpl?.name,
    template: tpl ? { name: tpl.name, language: tpl.language, body: tpl.body, variableCount: tpl.variableCount } : undefined,
    audience: {
      statuses: selStatuses,
      tags: tags.split(',').map((t) => t.trim()).filter(Boolean),
      city,
      mine_only: mineOnly,
    },
    variables: vars,
  }), [name, tpl, selStatuses, tags, city, mineOnly, vars]);

  // Refresh the audience count whenever the filters change.
  useEffect(() => {
    if (!tpl) return;
    const t = setTimeout(async () => {
      setBusy('preview');
      const r = await fetch('/api/whatsapp/campaigns', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...body(), variables: padVars(vars, tpl.variableCount), dry_run: true }),
      });
      const d = await r.json();
      setBusy(null);
      if (d.success) setPreview(d.data); else setError(d.error);
    }, 400);
    return () => clearTimeout(t);
  }, [tpl, body, vars]);

  const varsReady = !!tpl && Array.from({ length: tpl.variableCount }).every((_, i) => vars[i]?.value?.trim());

  async function send() {
    setConfirm(false);
    setBusy('send');
    setError('');
    const r = await fetch('/api/whatsapp/campaigns', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body()),
    });
    const d = await r.json();
    setBusy(null);
    if (d.success) setResult(d.data); else setError(d.error);
  }

  if (loadingTpl) return <div className="card p-6 text-[var(--text-muted)]"><Loader2 className="w-4 h-4 animate-spin inline" /> Loading templates…</div>;
  if (tplError) return <div className="card p-6 text-red-300 text-sm">{tplError}</div>;

  if (result) {
    return (
      <div className="card p-6 space-y-3">
        <div className="flex items-center gap-2 text-white font-bold"><CheckCircle2 className="w-5 h-5 text-[var(--wa-green)]" /> Campaign sent</div>
        <p className="text-sm text-[var(--text-secondary)]">{result.sent} sent, {result.failed} failed.{result.left_out > 0 && ` ${result.left_out} leads were left out because one run sends at most 250; run it again to reach them.`}</p>
        {result.first_error && <p className="text-xs text-red-300">First error: {result.first_error}</p>}
        <p className="text-xs text-[var(--text-muted)]">Delivered and read counts fill in over the next minutes as WhatsApp reports back. Replies land in the WhatsApp Inbox.</p>
        <div className="flex gap-2">
          <button className="btn-primary btn-sm" onClick={onDone}>See results</button>
          <button className="btn-secondary btn-sm" onClick={() => { setResult(null); setPreview(null); }}>New campaign</button>
        </div>
      </div>
    );
  }

  return (
    <div className="grid lg:grid-cols-5 gap-6">
      <div className="lg:col-span-3 space-y-5">
        <section className="card p-5 space-y-3">
          <h2 className="font-bold text-white text-sm">1. Message</h2>
          <input className="input w-full text-sm" placeholder="Campaign name (e.g. December offer — Kochi dentists)" value={name} onChange={(e) => setName(e.target.value)} />
          <select className="select w-full text-sm" value={key} onChange={(e) => { setKey(e.target.value); setVars([]); }}>
            <option value="">Choose an approved template</option>
            {usable.map((t) => <option key={`${t.name}|${t.language}`} value={`${t.name}|${t.language}`}>{t.name} ({t.language}) · {t.category.toLowerCase()}</option>)}
          </select>
          {templates.length === 0 && <p className="text-xs text-[var(--text-muted)]">No approved templates yet. Create one in WhatsApp Manager; approval usually takes minutes to a day.</p>}
          {tpl && tpl.variableCount > 0 && (
            <div className="space-y-2">
              {Array.from({ length: tpl.variableCount }).map((_, i) => {
                const v = vars[i] || { source: 'field', value: '' };
                const set = (nv: Variable) => { const a = padVars(vars, tpl.variableCount); a[i] = nv; setVars(a); };
                return (
                  <div key={i} className="flex gap-2 items-center">
                    <span className="text-xs text-[var(--text-muted)] w-10">{`{{${i + 1}}}`}</span>
                    <select className="select text-xs" value={v.source} onChange={(e) => set({ source: e.target.value as Variable['source'], value: '' })}>
                      <option value="field">Lead field</option>
                      <option value="text">Same text for all</option>
                    </select>
                    {v.source === 'field' ? (
                      <select className="select text-xs flex-1" value={v.value} onChange={(e) => set({ ...v, value: e.target.value })}>
                        <option value="">Pick a field</option>
                        {FIELDS.map((f) => <option key={f.value} value={f.value}>{f.label}</option>)}
                      </select>
                    ) : (
                      <input className="input text-xs flex-1" value={v.value} onChange={(e) => set({ ...v, value: e.target.value })} placeholder="Text" />
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <section className="card p-5 space-y-3">
          <h2 className="font-bold text-white text-sm">2. Who gets it</h2>
          <div className="flex flex-wrap gap-1.5">
            {statuses.map((s) => {
              const on = selStatuses.includes(s);
              return (
                <button key={s} onClick={() => setSelStatuses(on ? selStatuses.filter((x) => x !== s) : [...selStatuses, s])}
                  className={`px-2.5 py-1 rounded-lg text-xs ${on ? 'bg-[var(--brand-500)] text-black font-semibold' : 'bg-[var(--surface-3)] text-[var(--text-secondary)]'}`}>
                  {s}
                </button>
              );
            })}
          </div>
          <p className="text-[11px] text-[var(--text-muted)]">No status picked = every status.</p>
          <div className="grid grid-cols-2 gap-2">
            <input className="input text-sm" placeholder="Tags, comma separated" value={tags} onChange={(e) => setTags(e.target.value)} />
            <input className="input text-sm" placeholder="City" value={city} onChange={(e) => setCity(e.target.value)} />
          </div>
          {viewAll ? (
            <label className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
              <input type="checkbox" checked={mineOnly} onChange={(e) => setMineOnly(e.target.checked)} /> Only my leads
            </label>
          ) : (
            <p className="text-[11px] text-[var(--text-muted)]">You can send to leads assigned to you or added by you.</p>
          )}
        </section>
      </div>

      <aside className="lg:col-span-2 space-y-4">
        <div className="card p-5 space-y-3 sticky top-6">
          <h2 className="font-bold text-white text-sm flex items-center gap-2"><Users className="w-4 h-4" /> Audience</h2>
          {!tpl ? (
            <p className="text-xs text-[var(--text-muted)]">Pick a template to see who will get it.</p>
          ) : busy === 'preview' && !preview ? (
            <Loader2 className="w-4 h-4 animate-spin text-[var(--text-muted)]" />
          ) : preview && tpl ? (
            <>
              <div className="text-3xl font-black text-white">{preview.count}</div>
              <p className="text-xs text-[var(--text-muted)]">
                leads with a WhatsApp number{preview.skipped_opt_out > 0 && `, ${preview.skipped_opt_out} opted-out left out`}.
                {preview.capped && ` This run sends to the first ${preview.max}.`}
              </p>
              {varsReady && preview.sample.map((s) => (
                <div key={s.wa_id} className="p-3 rounded-xl bg-[var(--surface-3)] text-xs">
                  <div className="text-[var(--text-muted)] mb-1">{s.name}</div>
                  <div className="text-white whitespace-pre-wrap">{s.text}</div>
                </div>
              ))}
            </>
          ) : null}
          <p className="text-[11px] text-amber-200/80 bg-amber-500/10 rounded-lg p-2">
            Only send marketing to people who agreed to get WhatsApp messages from Anweo. Messaging scraped numbers that never opted in gets the number blocked or restricted by Meta.
          </p>
          {error && <div className="text-xs text-red-300 flex gap-1.5"><AlertCircle className="w-3.5 h-3.5 shrink-0" />{error}</div>}
          {!confirm ? (
            <button className="btn-wa w-full flex items-center justify-center gap-2" disabled={!tpl || !varsReady || !preview?.count || busy !== null} onClick={() => setConfirm(true)}>
              {busy === 'send' ? <><Loader2 className="w-4 h-4 animate-spin" /> Sending…</> : <><Send className="w-4 h-4" /> Send campaign</>}
            </button>
          ) : (
            <div className="space-y-2">
              <p className="text-xs text-white">Send &quot;{tpl?.name}&quot; to {Math.min(preview?.count || 0, preview?.max || 250)} leads now? Meta bills each marketing conversation.</p>
              <div className="flex gap-2">
                <button className="btn-secondary btn-sm flex-1" onClick={() => setConfirm(false)}>Cancel</button>
                <button className="btn-wa btn-sm flex-1" onClick={send}>Yes, send</button>
              </div>
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}

function padVars(vars: Variable[], n: number): Variable[] {
  return Array.from({ length: n }).map((_, i) => vars[i] || { source: 'field', value: '' });
}

// ─── Results ─────────────────────────────────────────────────

function pct(n: number, d: number) { return d ? `${Math.round((n / d) * 100)}%` : '—'; }

function Results() {
  const [rows, setRows] = useState<CampaignStats[] | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(() => {
    fetch('/api/whatsapp/campaigns', { cache: 'no-store' })
      .then((r) => r.json())
      .then((d) => (d.success ? setRows(d.data) : setError(d.error)));
  }, []);
  useEffect(() => { load(); }, [load]);

  if (error) return <div className="card p-6 text-red-300 text-sm">{error}</div>;
  if (!rows) return <div className="card p-6"><Loader2 className="w-4 h-4 animate-spin text-[var(--text-muted)]" /></div>;
  if (!rows.length) return <div className="card p-6 text-sm text-[var(--text-muted)]">No campaigns yet.</div>;
  return (
    <div className="card p-0 overflow-x-auto">
      <div className="flex justify-end p-3"><button className="btn-icon" onClick={load} title="Refresh"><RefreshCw className="w-4 h-4" /></button></div>
      <table className="w-full text-sm">
        <thead className="text-xs text-[var(--text-muted)] text-left">
          <tr>
            <th className="px-4 py-2">Campaign</th><th className="px-3">Date</th><th className="px-3 text-right">Sent</th>
            <th className="px-3 text-right">Delivered</th><th className="px-3 text-right">Read</th>
            <th className="px-3 text-right">Replied</th><th className="px-3 text-right">Failed</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((c) => (
            <tr key={c.id} className="border-t border-[var(--border)]">
              <td className="px-4 py-3"><div className="text-white font-medium">{c.name}</div><div className="text-xs text-[var(--text-muted)]">{c.template_name}</div></td>
              <td className="px-3 text-xs text-[var(--text-secondary)]">{new Date(c.created_at).toLocaleDateString()}</td>
              <td className="px-3 text-right text-white">{c.sent}</td>
              <td className="px-3 text-right">{c.delivered} <span className="text-[var(--text-muted)] text-xs">{pct(c.delivered, c.sent)}</span></td>
              <td className="px-3 text-right">{c.read} <span className="text-[var(--text-muted)] text-xs">{pct(c.read, c.sent)}</span></td>
              <td className="px-3 text-right text-[var(--wa-green)]">{c.replied} <span className="text-[var(--text-muted)] text-xs">{pct(c.replied, c.sent)}</span></td>
              <td className="px-3 text-right text-red-300">{c.failed}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ─── Team analytics ──────────────────────────────────────────

function TeamAnalytics() {
  const [data, setData] = useState<Analytics | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    fetch('/api/whatsapp/analytics', { cache: 'no-store' })
      .then((r) => r.json())
      .then((d) => (d.success ? setData(d.data) : setError(d.error)));
  }, []);
  if (error) return <div className="card p-6 text-red-300 text-sm">{error}</div>;
  if (!data) return <div className="card p-6"><Loader2 className="w-4 h-4 animate-spin text-[var(--text-muted)]" /></div>;

  const t = data.totals;
  const sentAll = data.campaigns.reduce((a, c) => a + c.sent, 0);
  const repliedAll = data.campaigns.reduce((a, c) => a + c.replied, 0);
  const tiles = [
    { label: 'Messages sent (30 days)', value: t.sent_30d },
    { label: 'Messages received (30 days)', value: t.received_30d },
    { label: 'Campaign reply rate', value: pct(repliedAll, sentAll) },
    { label: 'Open chats', value: t.open_chats },
    { label: 'Unassigned chats', value: t.unassigned },
    { label: 'Opted out', value: t.opted_out },
  ];

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
        {tiles.map((x) => (
          <div key={x.label} className="card p-4">
            <div className="text-2xl font-black text-white">{x.value}</div>
            <div className="text-xs text-[var(--text-muted)] mt-1">{x.label}</div>
          </div>
        ))}
      </div>

      <div className="card p-5">
        <h3 className="text-sm font-bold text-white mb-3">Messages per day, last 30 days</h3>
        {data.daily.length ? (
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.daily}>
                <CartesianGrid stroke="rgba(255,255,255,0.05)" vertical={false} />
                <XAxis dataKey="day" tick={{ fill: '#71717a', fontSize: 10 }} tickFormatter={(d: string) => d.slice(5)} />
                <YAxis tick={{ fill: '#71717a', fontSize: 10 }} allowDecimals={false} width={30} />
                <Tooltip contentStyle={{ background: '#12121a', border: '1px solid rgba(255,255,255,0.1)', borderRadius: 12, fontSize: 12 }} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Bar dataKey="sent" name="Sent" fill="#25d366" radius={[4, 4, 0, 0]} />
                <Bar dataKey="received" name="Received" fill="#cbf851" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        ) : <p className="text-sm text-[var(--text-muted)]">No messages yet.</p>}
      </div>

      <div className="card p-0 overflow-x-auto">
        <h3 className="text-sm font-bold text-white px-5 pt-5 pb-2">By team member</h3>
        <table className="w-full text-sm">
          <thead className="text-xs text-[var(--text-muted)] text-left">
            <tr>
              <th className="px-5 py-2">Member</th><th className="px-3 text-right">Messages sent</th>
              <th className="px-3 text-right">Via campaigns</th><th className="px-3 text-right">Campaigns</th>
              <th className="px-3 text-right">Chats assigned</th><th className="px-3 text-right">Chats replied</th>
            </tr>
          </thead>
          <tbody>
            {data.members.map((m) => (
              <tr key={m.user_id} className="border-t border-[var(--border)]">
                <td className="px-5 py-3 text-white">{m.username}</td>
                <td className="px-3 text-right">{m.messages_sent}</td>
                <td className="px-3 text-right">{m.campaign_messages}</td>
                <td className="px-3 text-right">{m.campaigns}</td>
                <td className="px-3 text-right">{m.chats_assigned}</td>
                <td className="px-3 text-right">{m.chats_replied}</td>
              </tr>
            ))}
            {!data.members.length && <tr><td colSpan={6} className="px-5 py-4 text-[var(--text-muted)]">No activity yet.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
