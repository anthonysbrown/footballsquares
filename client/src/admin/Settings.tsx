import { useState } from 'react';
import { showPhone, venmoLink } from '../../../shared/logic.ts';
import type { Overview, Team } from '../../../shared/types.ts';
import { Logo, Modal, Notice, useConfirm } from '../components/ui.tsx';
import { api, ApiError } from '../lib.ts';

const BLANK = { id: 0, name: '', abbr: '', logoUrl: '' as string | null, color: '#1d4f9e', altColor: '#ffffff' };

export function Settings({ data, reload }: { data: Overview; reload: () => Promise<void> }) {
  const [f, setF] = useState({ ...data.settings, cashPhone: showPhone(data.settings.cashPhone) });
  const [message, setMessage] = useState<{ text: string; tone?: 'bad' } | null>(null);
  const [team, setTeam] = useState<Team | null>(null);
  const [dialog, ask] = useConfirm();
  return (
    <main className="space-y-10">
      {dialog}
      <section className="max-w-xl">
        <h1 className="mb-4 text-5xl">Setup</h1>
        <form className="card space-y-4 p-4" onSubmit={async (e) => {
          e.preventDefault();
          try { await api('PUT', '/admin/settings', f); setMessage({ text: 'Saved.' }); await reload(); } catch (err) { setMessage({ text: (err as ApiError).message, tone: 'bad' }); }
        }}>
          <label className="block"><span className="label">Site name</span><input className="field" required maxLength={60} value={f.siteName} onChange={(e) => setF({ ...f, siteName: e.target.value })} /></label>
          <label className="block"><span className="label">How to pay you (shown on every board and after claiming)</span><input className="field" maxLength={300} placeholder="Venmo me by Friday, or bring cash" value={f.paymentNote} onChange={(e) => setF({ ...f, paymentNote: e.target.value })} /></label>
          <fieldset className="space-y-3 rounded-md border border-line p-3">
            <label className="flex min-h-9 items-center gap-3 font-semibold"><input type="checkbox" className="size-5 accent-flag" checked={f.venmoEnabled} onChange={(e) => setF({ ...f, venmoEnabled: e.target.checked })} />Show a “Pay with Venmo” button</label>
            <label className="block"><span className="label">Your Venmo username</span><input className="field" maxLength={31} autoCapitalize="none" autoCorrect="off" spellCheck={false} placeholder="@Anna-Smith" value={f.venmoUsername} onChange={(e) => setF({ ...f, venmoUsername: e.target.value })} /></label>
            {f.venmoUsername.trim() && <a className="btn btn-sm" target="_blank" rel="noreferrer" href={venmoLink(f.venmoUsername.trim().replace(/^@/, ''), 100, 'Test')}>Try the link ($1)</a>}
            <p className="text-sm text-muted">It's always on the board. Tapping a name fills in what that person owes. Venmo doesn't tell this site who paid, so check Venmo and mark people paid yourself.</p>
          </fieldset>
          <label className="block"><span className="label">Phone number for cash (optional)</span><input className="field" type="tel" maxLength={30} placeholder="555-123-4567" value={f.cashPhone} onChange={(e) => setF({ ...f, cashPhone: e.target.value })} /></label>
          <p className="text-sm text-muted">After claiming, players get a “Pay with cash” button that texts you their name, squares and total. Anyone with a board link can see this number. Leave it empty to turn the button off.</p>
          {message && <Notice tone={message.tone}>{message.text}</Notice>}
          <button className="btn btn-go">Save</button>
        </form>
      </section>
      <section>
        <div className="mb-4 flex items-center justify-between"><h2 className="text-4xl">Teams</h2><button className="btn" onClick={() => setTeam({ ...BLANK })}>Add team</button></div>
        <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {data.teams.map((t) => (
            <li key={t.id}><button className="card flex w-full items-center gap-3 p-2 text-left hover:border-chalk/60" onClick={() => setTeam(t)}>
              <Logo team={t} /><span className="min-w-0 flex-1 truncate font-semibold">{t.name}</span>
              <span className="flex overflow-hidden rounded border border-line" aria-hidden><span className="size-5" style={{ background: t.color }} /><span className="size-5" style={{ background: t.altColor }} /></span>
            </button></li>
          ))}
        </ul>
      </section>
      {team && <TeamDialog team={team} onClose={() => setTeam(null)} onSaved={async () => { setTeam(null); await reload(); }}
        onDelete={() => { const t = team; setTeam(null); ask({ title: `Delete ${t.name}?`, body: 'You can add the team again later.', action: 'Delete team', run: async () => { try { await api('DELETE', `/admin/teams/${t.id}`); await reload(); } catch (e) { setMessage({ text: (e as ApiError).message, tone: 'bad' }); scrollTo(0, 0); } } }); }} />}
    </main>
  );
}

function TeamDialog({ team, onClose, onSaved, onDelete }: { team: Team; onClose: () => void; onSaved: () => void; onDelete: () => void }) {
  const [t, setT] = useState(team);
  const [error, setError] = useState('');
  return (
    <Modal title={team.id ? 'Edit team' : 'Add team'} onClose={onClose}>
      <form className="space-y-4" onSubmit={async (e) => {
        e.preventDefault();
        const { id, ...body } = t;
        try { await api(id ? 'PUT' : 'POST', `/admin/teams${id ? `/${id}` : ''}`, body); onSaved(); } catch (err) { setError((err as ApiError).message); }
      }}>
        <div className="grid grid-cols-[1fr_6rem] gap-3">
          <label><span className="label">Name</span><input className="field" required maxLength={60} value={t.name} onChange={(e) => setT({ ...t, name: e.target.value })} /></label>
          <label><span className="label">Short</span><input className="field uppercase" required maxLength={5} value={t.abbr} onChange={(e) => setT({ ...t, abbr: e.target.value })} /></label>
          <label><span className="label">Main color</span><input type="color" className="field p-1" value={t.color} onChange={(e) => setT({ ...t, color: e.target.value })} /></label>
          <label><span className="label">Second</span><input type="color" className="field p-1" value={t.altColor} onChange={(e) => setT({ ...t, altColor: e.target.value })} /></label>
        </div>
        <label className="block"><span className="label">Logo image address (optional)</span><input className="field" type="url" placeholder="https://" value={t.logoUrl ?? ''} onChange={(e) => setT({ ...t, logoUrl: e.target.value })} /></label>
        {error && <Notice tone="bad">{error}</Notice>}
        <div className="flex gap-2">{team.id > 0 && <button type="button" className="btn btn-danger" onClick={onDelete}>Delete</button>}<span className="flex-1" /><button className="btn btn-go">Save team</button></div>
      </form>
    </Modal>
  );
}
