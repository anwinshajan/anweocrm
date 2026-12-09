'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  Search, Send, Check, CheckCheck, AlertCircle, Clock, Loader2, Lock, UserPlus,
  FileText, X, MessageCirclePlus, Ban,
} from 'lucide-react';
import type { WaConversation, WaMessage } from '@/lib/types';
import type { WaAccess } from '@/lib/wa-access';

type Conv = WaConversation & { can_reply_free?: boolean };
interface Tpl { name: string; language: string; body: string; variableCount: number; headerFormat: string; category: string }
interface Props { me: string; access: WaAccess; users: { id: string; username: string }[] }

type View = 'mine' | 'unassigned' | 'all';

export default function InboxClient({ me, access, users }: Props) {
  const [convs, setConvs] = useState<Conv[]>([]);
  const [configured, setConfigured] = useState(true);
  const [loadingList, setLoadingList] = useState(true);
  const [view, setView] = useState<View>(access.viewAll ? 'all' : 'mine');
  const [showClosed, setShowClosed] = useState(false);
  const [q, setQ] = useState('');
  const [active, setActive] = useState<string | null>(null);
  const [thread, setThread] = useState<WaMessage[]>([]);
  const [activeConv, setActiveConv] = useState<Conv | null>(null);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [tplOpen, setTplOpen] = useState(false);
  const [newChatOpen, setNewChatOpen] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);

  const userName = useCallback((id: string) => users.find((u) => u.id === id)?.username || (id ? 'Unknown' : 'Unassigned'), [users]);

  const loadList = useCallback(async () => {
    const r = await fetch('/api/whatsapp/conversations', { cache: 'no-store' });
    const d = await r.json();
    if (d.success) {
      setConvs(d.data.conversations);
      setConfigured(d.data.configured);
    }
    setLoadingList(false);
  }, []);

  const loadThread = useCallback(async (waId: string) => {
    const r = await fetch(`/api/whatsapp/conversations/${waId}`, { cache: 'no-store' });
    const d = await r.json();
    if (d.success) {
      setThread(d.data.messages);
      setActiveConv(d.data.conversation);
    }
  }, []);

  // Poll: list every 10 s, open chat every 5 s.
  useEffect(() => {
    const first = setTimeout(loadList, 0);
    const t = setInterval(loadList, 10_000);
    return () => { clearTimeout(first); clearInterval(t); };
  }, [loadList]);

  useEffect(() => {
    if (!active) return;
    const first = setTimeout(() => loadThread(active), 0);
    const t = setInterval(() => loadThread(active), 5_000);
    return () => { clearTimeout(first); clearInterval(t); };
  }, [active, loadThread]);

  useEffect(() => { endRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [thread.length]);

  const list = useMemo(() => {
    const s = q.trim().toLowerCase();
    return convs.filter((c) => {
      if ((c.status === 'closed') !== showClosed) return false;
      if (view === 'mine' && c.assigned_to !== me) return false;
      if (view === 'unassigned' && c.assigned_to) return false;
      if (s && !(`${c.contact_name} ${c.wa_id} ${c.last_preview}`.toLowerCase().includes(s))) return false;
      return true;
    });
  }, [convs, view, showClosed, q, me]);

  const counts = useMemo(() => ({
    mine: convs.filter((c) => c.status === 'open' && c.assigned_to === me).length,
    unassigned: convs.filter((c) => c.status === 'open' && !c.assigned_to).length,
    all: convs.filter((c) => c.status === 'open').length,
  }), [convs, me]);

  async function patch(updates: Record<string, string>) {
    if (!active) return;
    setError('');
    const r = await fetch(`/api/whatsapp/conversations/${active}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(updates),
    });
    const d = await r.json();
    if (!d.success) { setError(d.error); return; }
    await Promise.all([loadList(), loadThread(active)]);
  }

  async function send(payload: Record<string, unknown>) {
    setSending(true);
    setError('');
    try {
      const r = await fetch('/api/whatsapp/send', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
      });
      const d = await r.json();
      if (!d.success) { setError(d.error); return false; }
      const waId = d.data.message.wa_id as string;
      setText('');
      setActive(waId);
      await Promise.all([loadList(), loadThread(waId)]);
      return true;
    } finally {
      setSending(false);
    }
  }

  const canFree = !!activeConv?.can_reply_free;

  return (
    <div className="flex h-dvh">
      {/* ── Chat list ── */}
      <aside className="w-[340px] shrink-0 border-r border-[var(--border)] flex flex-col bg-[var(--surface-1)]">
        <div className="p-4 space-y-3 border-b border-[var(--border)]">
          <div className="flex items-center justify-between">
            <h1 className="text-lg font-bold text-white">WhatsApp Inbox</h1>
            <button className="btn-icon" title="Start a chat with a lead" onClick={() => setNewChatOpen(true)}>
              <MessageCirclePlus className="w-4 h-4" />
            </button>
          </div>
          <div className="flex gap-1 text-xs">
            {(['mine', 'unassigned', ...(access.viewAll ? ['all'] : [])] as View[]).map((v) => (
              <button
                key={v}
                onClick={() => setView(v)}
                className={`flex-1 px-2 py-1.5 rounded-lg font-semibold capitalize transition ${view === v ? 'bg-[var(--brand-500)] text-black' : 'bg-[var(--surface-3)] text-[var(--text-secondary)] hover:text-white'}`}
              >
                {v} <span className="opacity-70">{counts[v]}</span>
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search chats" className="input w-full text-xs pl-8 py-2" />
            </div>
            <button
              onClick={() => setShowClosed(!showClosed)}
              className={`text-[11px] px-2 py-2 rounded-lg ${showClosed ? 'bg-[var(--surface-4)] text-white' : 'text-[var(--text-muted)] hover:text-white'}`}
            >
              {showClosed ? 'Closed' : 'Open'}
            </button>
          </div>
        </div>

        {!configured && (
          <div className="m-3 p-3 rounded-xl bg-amber-500/10 border border-amber-500/20 text-amber-200 text-xs">
            WhatsApp Business isn&apos;t connected yet. An admin needs to add the WA_* keys (see WHATSAPP_SETUP.md).
          </div>
        )}

        <div className="flex-1 overflow-y-auto">
          {loadingList && <div className="p-6 text-center text-[var(--text-muted)] text-sm"><Loader2 className="w-4 h-4 animate-spin inline" /></div>}
          {!loadingList && list.length === 0 && <div className="p-6 text-center text-[var(--text-muted)] text-sm">No chats here.</div>}
          {list.map((c) => (
            <button
              key={c.wa_id}
              onClick={() => setActive(c.wa_id)}
              className={`w-full text-left px-4 py-3 border-b border-[var(--border)] transition ${active === c.wa_id ? 'bg-[var(--surface-3)]' : 'hover:bg-[var(--surface-2)]'}`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-sm text-white truncate">{c.contact_name || `+${c.wa_id}`}</span>
                <span className="text-[10px] text-[var(--text-muted)] shrink-0">{shortTime(c.last_message_at)}</span>
              </div>
              <div className="flex items-center justify-between gap-2 mt-0.5">
                <span className="text-xs text-[var(--text-secondary)] truncate">{c.last_preview || '—'}</span>
                {Number(c.unread_count) > 0 && (
                  <span className="shrink-0 min-w-5 h-5 px-1.5 rounded-full bg-[var(--wa-green)] text-black text-[10px] font-bold flex items-center justify-center">{c.unread_count}</span>
                )}
              </div>
              <div className="flex items-center gap-2 mt-1 text-[10px] text-[var(--text-muted)]">
                <span>{userName(c.assigned_to)}</span>
                {c.can_reply_free && <span className="text-[var(--wa-green)]">● reply window open</span>}
                {c.opted_out === 'TRUE' && <span className="text-red-400">opted out</span>}
              </div>
            </button>
          ))}
        </div>
      </aside>

      {/* ── Thread ── */}
      <section className="flex-1 min-w-0 flex flex-col">
        {!activeConv ? (
          <div className="flex-1 flex items-center justify-center text-[var(--text-muted)] text-sm">Pick a chat on the left.</div>
        ) : (
          <>
            <header className="px-6 py-3 border-b border-[var(--border)] flex flex-wrap items-center gap-3 bg-[var(--surface-1)]">
              <div className="min-w-0 flex-1">
                <div className="font-bold text-white truncate">{activeConv.contact_name || `+${activeConv.wa_id}`}</div>
                <div className="text-xs text-[var(--text-muted)] flex gap-3">
                  <span>+{activeConv.wa_id}</span>
                  {activeConv.lead_id && <Link href={`/leads/${activeConv.lead_id}`} className="text-[var(--brand-400)] hover:underline">Open lead</Link>}
                </div>
              </div>
              {access.viewAll ? (
                <select
                  className="select text-xs py-1.5"
                  value={activeConv.assigned_to}
                  onChange={(e) => patch({ assigned_to: e.target.value })}
                >
                  <option value="">Unassigned</option>
                  {users.map((u) => <option key={u.id} value={u.id}>{u.username}</option>)}
                </select>
              ) : !activeConv.assigned_to ? (
                <button className="btn-secondary btn-sm flex items-center gap-1.5" onClick={() => patch({ assigned_to: me })}>
                  <UserPlus className="w-3.5 h-3.5" /> Take this chat
                </button>
              ) : (
                <span className="text-xs text-[var(--text-secondary)]">Assigned to {userName(activeConv.assigned_to)}</span>
              )}
              <button
                className="btn-secondary btn-sm"
                onClick={() => patch({ status: activeConv.status === 'closed' ? 'open' : 'closed' })}
              >
                {activeConv.status === 'closed' ? 'Reopen' : 'Close chat'}
              </button>
            </header>

            <div className="flex-1 overflow-y-auto px-6 py-4 space-y-2 bg-[var(--surface-0)]">
              {thread.map((m) => (
                <div key={m.id} className={`flex ${m.direction === 'out' ? 'justify-end' : 'justify-start'}`}>
                  <div className={`max-w-[70%] rounded-2xl px-3.5 py-2 text-sm whitespace-pre-wrap break-words ${m.direction === 'out' ? 'bg-[var(--wa-dark)] text-white rounded-br-sm' : 'bg-[var(--surface-3)] text-white rounded-bl-sm'}`}>
                    {m.template_name && <div className="text-[10px] uppercase tracking-wide opacity-60 mb-0.5 flex items-center gap-1"><FileText className="w-3 h-3" />{m.template_name}{m.campaign_id ? ' · campaign' : ''}</div>}
                    {m.body}
                    <div className="flex items-center justify-end gap-1.5 mt-1 text-[10px] opacity-70">
                      {m.direction === 'out' && m.sent_by && <span>{userName(m.sent_by)}</span>}
                      <span>{shortTime(m.timestamp, true)}</span>
                      {m.direction === 'out' && <Tick status={m.status} />}
                    </div>
                    {m.status === 'failed' && m.error && <div className="text-[11px] text-red-300 mt-1">{m.error}</div>}
                  </div>
                </div>
              ))}
              <div ref={endRef} />
            </div>

            {error && (
              <div className="mx-6 mt-2 px-3 py-2 rounded-lg bg-red-500/10 border border-red-500/20 text-red-300 text-xs flex items-center gap-2">
                <AlertCircle className="w-3.5 h-3.5 shrink-0" /> {error}
                <button className="ml-auto" onClick={() => setError('')}><X className="w-3.5 h-3.5" /></button>
              </div>
            )}

            <footer className="p-4 border-t border-[var(--border)] bg-[var(--surface-1)]">
              {activeConv.opted_out === 'TRUE' && (
                <div className="text-xs text-red-300 mb-2 flex items-center gap-1.5"><Ban className="w-3.5 h-3.5" /> This contact opted out. You can still reply while their 24-hour window is open, but not send templates.</div>
              )}
              {canFree ? (
                <form
                  className="flex items-end gap-2"
                  onSubmit={(e) => { e.preventDefault(); if (text.trim()) send({ wa_id: activeConv.wa_id, text }); }}
                >
                  <textarea
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); if (text.trim()) send({ wa_id: activeConv.wa_id, text }); } }}
                    rows={2}
                    placeholder="Type a reply… (Enter to send, Shift+Enter for a new line)"
                    className="textarea flex-1 text-sm resize-none"
                  />
                  <button type="button" className="btn-secondary btn-sm" title="Send a template" onClick={() => setTplOpen(true)}><FileText className="w-4 h-4" /></button>
                  <button type="submit" disabled={sending || !text.trim()} className="btn-wa btn-sm flex items-center gap-1.5">
                    {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />} Send
                  </button>
                </form>
              ) : (
                <div className="flex items-center gap-3">
                  <Lock className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
                  <p className="text-xs text-[var(--text-secondary)] flex-1">
                    The customer hasn&apos;t written in the last 24 hours, so WhatsApp only allows an approved template. Free replies open again when they answer.
                  </p>
                  <button className="btn-wa btn-sm flex items-center gap-1.5" disabled={activeConv.opted_out === 'TRUE'} onClick={() => setTplOpen(true)}>
                    <FileText className="w-4 h-4" /> Send template
                  </button>
                </div>
              )}
            </footer>
          </>
        )}
      </section>

      {tplOpen && activeConv && (
        <TemplateModal
          title={`Template to ${activeConv.contact_name || '+' + activeConv.wa_id}`}
          sending={sending}
          onClose={() => setTplOpen(false)}
          onSend={async (template) => { if (await send({ wa_id: activeConv.wa_id, template })) setTplOpen(false); }}
        />
      )}
      {newChatOpen && (
        <NewChatModal
          sending={sending}
          error={error}
          onClose={() => { setNewChatOpen(false); setError(''); }}
          onSend={async (leadId, template) => { if (await send({ lead_id: leadId, template })) setNewChatOpen(false); }}
        />
      )}
    </div>
  );
}

// ─── Bits ────────────────────────────────────────────────────

function Tick({ status }: { status: string }) {
  if (status === 'read') return <CheckCheck className="w-3.5 h-3.5 text-sky-300" />;
  if (status === 'delivered') return <CheckCheck className="w-3.5 h-3.5" />;
  if (status === 'failed') return <AlertCircle className="w-3.5 h-3.5 text-red-300" />;
  if (status === 'sent') return <Check className="w-3.5 h-3.5" />;
  return <Clock className="w-3 h-3" />;
}

function shortTime(iso: string, timeOnly = false) {
  if (!iso) return '';
  const d = new Date(iso);
  const today = new Date().toDateString() === d.toDateString();
  if (timeOnly || today) return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return d.toLocaleDateString([], { day: 'numeric', month: 'short' });
}

export function useTemplates() {
  const [templates, setTemplates] = useState<Tpl[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  useEffect(() => {
    fetch('/api/whatsapp/templates')
      .then((r) => r.json())
      .then((d) => { if (d.success) setTemplates(d.data); else setError(d.error); })
      .catch(() => setError('Could not load templates'))
      .finally(() => setLoading(false));
  }, []);
  return { templates, loading, error };
}

function renderPreview(body: string, params: string[]) {
  return body.replace(/\{\{(\d+)\}\}/g, (_, n) => params[Number(n) - 1] || `{{${n}}}`);
}

function TemplatePicker({ onChange }: { onChange: (t: { name: string; language: string; body: string; params: string[] } | null) => void }) {
  const { templates, loading, error } = useTemplates();
  const [key, setKey] = useState('');
  const [params, setParams] = useState<string[]>([]);
  const tpl = templates.find((t) => `${t.name}|${t.language}` === key);

  useEffect(() => {
    if (!tpl) { onChange(null); return; }
    onChange({ name: tpl.name, language: tpl.language, body: tpl.body, params: params.slice(0, tpl.variableCount) });
  }, [tpl, params, onChange]);

  if (loading) return <div className="text-sm text-[var(--text-muted)]"><Loader2 className="w-4 h-4 animate-spin inline" /> Loading templates…</div>;
  if (error) return <div className="text-sm text-red-300">{error}</div>;
  const usable = templates.filter((t) => !t.headerFormat || t.headerFormat === 'TEXT');
  return (
    <div className="space-y-3">
      <select className="select w-full text-sm" value={key} onChange={(e) => { setKey(e.target.value); setParams([]); }}>
        <option value="">Choose an approved template</option>
        {usable.map((t) => <option key={`${t.name}|${t.language}`} value={`${t.name}|${t.language}`}>{t.name} ({t.language}) · {t.category.toLowerCase()}</option>)}
      </select>
      {tpl && Array.from({ length: tpl.variableCount }).map((_, i) => (
        <input
          key={i}
          className="input w-full text-sm"
          placeholder={`Value for {{${i + 1}}}`}
          value={params[i] || ''}
          onChange={(e) => { const p = [...params]; p[i] = e.target.value; setParams(p); }}
        />
      ))}
      {tpl && <div className="p-3 rounded-xl bg-[var(--surface-3)] text-sm text-white whitespace-pre-wrap">{renderPreview(tpl.body, params)}</div>}
      {templates.length > usable.length && <p className="text-[11px] text-[var(--text-muted)]">Templates with an image, video or document header aren&apos;t listed yet.</p>}
    </div>
  );
}

function TemplateModal({ title, sending, onClose, onSend }: {
  title: string; sending: boolean; onClose: () => void;
  onSend: (t: { name: string; language: string; body: string; params: string[] }) => void;
}) {
  const [tpl, setTpl] = useState<{ name: string; language: string; body: string; params: string[] } | null>(null);
  const ready = !!tpl && tpl.params.every((p) => p && p.trim());
  return (
    <Modal title={title} onClose={onClose}>
      <TemplatePicker onChange={setTpl} />
      <div className="flex justify-end gap-2 pt-4">
        <button className="btn-secondary btn-sm" onClick={onClose}>Cancel</button>
        <button className="btn-wa btn-sm flex items-center gap-1.5" disabled={!ready || sending} onClick={() => tpl && onSend(tpl)}>
          {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />} Send template
        </button>
      </div>
    </Modal>
  );
}

function NewChatModal({ sending, error, onClose, onSend }: {
  sending: boolean; error: string; onClose: () => void;
  onSend: (leadId: string, t: { name: string; language: string; body: string; params: string[] }) => void;
}) {
  const [search, setSearch] = useState('');
  const [results, setResults] = useState<{ id: string; business_name: string; phone: string; whatsapp_number: string; city: string }[]>([]);
  const [lead, setLead] = useState<{ id: string; business_name: string } | null>(null);
  const [tpl, setTpl] = useState<{ name: string; language: string; body: string; params: string[] } | null>(null);

  useEffect(() => {
    if (search.trim().length < 2) return;
    const t = setTimeout(async () => {
      const r = await fetch(`/api/leads?search=${encodeURIComponent(search.trim())}&pageSize=8`);
      const d = await r.json();
      if (d.success) setResults(d.data.items);
    }, 300);
    return () => clearTimeout(t);
  }, [search]);

  const ready = !!lead && !!tpl && tpl.params.every((p) => p && p.trim());
  return (
    <Modal title="Start a WhatsApp chat" onClose={onClose}>
      {!lead ? (
        <div className="space-y-2">
          <input autoFocus className="input w-full text-sm" placeholder="Search a lead by name or number" value={search} onChange={(e) => setSearch(e.target.value)} />
          {(search.trim().length < 2 ? [] : results).map((l) => (
            <button key={l.id} onClick={() => setLead(l)} className="w-full text-left px-3 py-2 rounded-lg hover:bg-[var(--surface-3)] text-sm">
              <div className="text-white font-medium">{l.business_name}</div>
              <div className="text-xs text-[var(--text-muted)]">{l.whatsapp_number || l.phone || 'no number'} · {l.city}</div>
            </button>
          ))}
        </div>
      ) : (
        <div className="space-y-3">
          <div className="flex items-center justify-between text-sm">
            <span className="text-white font-medium">{lead.business_name}</span>
            <button className="text-xs text-[var(--text-muted)] hover:text-white" onClick={() => setLead(null)}>Change</button>
          </div>
          <p className="text-[11px] text-[var(--text-muted)]">A new chat must start with an approved template. Only message people who agreed to hear from Anweo on WhatsApp.</p>
          <TemplatePicker onChange={setTpl} />
        </div>
      )}
      {error && <div className="text-xs text-red-300 mt-3">{error}</div>}
      <div className="flex justify-end gap-2 pt-4">
        <button className="btn-secondary btn-sm" onClick={onClose}>Cancel</button>
        <button className="btn-wa btn-sm flex items-center gap-1.5" disabled={!ready || sending} onClick={() => lead && tpl && onSend(lead.id, tpl)}>
          {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />} Send
        </button>
      </div>
    </Modal>
  );
}

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4" onClick={onClose}>
      <div className="card w-full max-w-lg p-6" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-4">
          <h2 className="font-bold text-white">{title}</h2>
          <button onClick={onClose} className="text-[var(--text-muted)] hover:text-white"><X className="w-4 h-4" /></button>
        </div>
        {children}
      </div>
    </div>
  );
}
