import { useCallback, useEffect, useState } from 'react';
import { History, Loader2, Pencil, Plus, Save, Trash2, X } from 'lucide-react';
import {
  deleteChangelogEntry,
  loadChangelogEntries,
  saveChangelogEntry,
} from '../lib/firestoreStore';
import { CHANGELOG_ITEMS } from './FaqAndChangelogSection';
import type { ChangelogEntryRecord } from '../types';

interface AdminChangelogEditorProps {
  isFirebaseAdmin: boolean;
  adminEmail: string;
  onConnectFirebaseAdmin: () => void;
  onNotify: (text: string) => void;
}

interface DraftForm {
  id?: string;
  isNew: boolean;
  version: string;
  date: string;
  tag: string;
  title: string;
  highlightsText: string;
  sortOrder: string;
}

const EMPTY_FORM: DraftForm = {
  isNew: true,
  version: '',
  date: new Date().toLocaleDateString('en-US', { month: 'short', year: 'numeric' }),
  tag: 'Release',
  title: '',
  highlightsText: '',
  sortOrder: '100',
};

export function AdminChangelogEditor({
  isFirebaseAdmin,
  adminEmail,
  onConnectFirebaseAdmin,
  onNotify,
}: AdminChangelogEditorProps) {
  const [entries, setEntries] = useState<ChangelogEntryRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState<DraftForm>(EMPTY_FORM);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const rows = await loadChangelogEntries();
      setEntries(rows);
    } catch {
      // Non-blocking fallback
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (isFirebaseAdmin) void refresh();
  }, [isFirebaseAdmin, refresh]);

  if (!isFirebaseAdmin) {
    return (
      <div className="p-6 bg-[#111620] border border-white/[0.08] rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-0.5">
          <h2 className="text-sm font-semibold text-[#F3F5F8] flex items-center gap-2">
            <History className="w-4 h-4 text-[#14B87A]" />
            Release Changelog Manager
          </h2>
          <p className="text-xs text-[#8E98A8]">
            Sign in with your verified Firebase Admin account to publish release notes synced to the storefront and Member Dashboard drawer.
          </p>
        </div>
        <button
          type="button"
          onClick={onConnectFirebaseAdmin}
          className="px-3.5 py-2 text-xs font-semibold text-[#06140E] bg-[#14B87A] rounded hover:bg-[#10A36C] whitespace-nowrap cursor-pointer"
        >
          Connect Admin
        </button>
      </div>
    );
  }

  const openNew = () => {
    const nextOrder =
      entries.length > 0 ? Math.max(...entries.map((e) => e.sortOrder || 0)) + 10 : 100;
    setForm({
      ...EMPTY_FORM,
      sortOrder: String(nextOrder),
    });
    setFormOpen(true);
  };

  const openEdit = (entry: ChangelogEntryRecord) => {
    setForm({
      id: entry.id,
      isNew: false,
      version: entry.version,
      date: entry.date,
      tag: entry.tag,
      title: entry.title,
      highlightsText: entry.highlights.join('\n'),
      sortOrder: String(entry.sortOrder),
    });
    setFormOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const highlights = form.highlightsText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    setSaving(true);
    try {
      await saveChangelogEntry({
        id: form.id,
        isNew: form.isNew,
        version: form.version,
        date: form.date,
        tag: form.tag,
        title: form.title,
        highlights,
        sortOrder: Number(form.sortOrder) || 0,
        updatedBy: adminEmail,
      });
      await refresh();
      setFormOpen(false);
      onNotify(
        form.isNew
          ? `Published release note ${form.version}.`
          : `Updated release note ${form.version}.`,
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to save changelog entry.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (entry: ChangelogEntryRecord) => {
    setBusyId(entry.id);
    try {
      await deleteChangelogEntry(entry.id);
      await refresh();
      onNotify(`Removed release note ${entry.version}.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to delete changelog entry.');
    } finally {
      setBusyId(null);
    }
  };

  const handleSeedDefaults = async () => {
    setSaving(true);
    try {
      for (let i = 0; i < CHANGELOG_ITEMS.length; i += 1) {
        const item = CHANGELOG_ITEMS[i];
        await saveChangelogEntry({
          id: `seed-${item.version.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
          isNew: true,
          version: item.version,
          date: item.date,
          tag: item.tag,
          title: item.title,
          highlights: item.highlights,
          sortOrder: (CHANGELOG_ITEMS.length - i) * 10,
          updatedBy: adminEmail,
        });
      }
      await refresh();
      onNotify(`Imported ${CHANGELOG_ITEMS.length} default release notes into Firestore.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to import default release notes.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="p-5 bg-[#111620] border border-white/[0.08] rounded-lg space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-[#F3F5F8] flex items-center gap-2">
            <History className="w-4 h-4 text-[#14B87A]" />
            Release Changelog Editor
          </h2>
          <p className="text-xs text-[#8E98A8] mt-0.5">
            Changes sync immediately to the storefront Changelog tab and the Member Dashboard Release Notes drawer.
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap shrink-0">
          {entries.length === 0 && !loading && (
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSeedDefaults()}
              className="px-3 py-1.5 text-xs font-medium text-[#D6DCE6] bg-[#0B0E14] border border-white/[0.12] rounded hover:border-[#14B87A] cursor-pointer disabled:opacity-50"
            >
              Load Current Defaults
            </button>
          )}
          <button
            type="button"
            onClick={openNew}
            className="px-3 py-1.5 text-xs font-semibold text-[#06140E] bg-[#14B87A] rounded hover:bg-[#10A36C] inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            New Release
          </button>
        </div>
      </div>

      {formOpen && (
        <form
          onSubmit={(e) => void handleSave(e)}
          className="p-4 bg-[#0B0E14] border border-[#14B87A]/35 rounded-md space-y-3 text-xs"
        >
          <div className="flex items-center justify-between">
            <span className="font-mono uppercase text-[11px] text-[#14B87A]">
              {form.isNew ? 'Publish Release Note' : `Edit ${form.version}`}
            </span>
            <button
              type="button"
              onClick={() => setFormOpen(false)}
              className="text-[#8E98A8] hover:text-white cursor-pointer"
              aria-label="Cancel release edit"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <label className="space-y-1">
              <span className="text-[10px] text-[#8E98A8] uppercase">Version</span>
              <input
                type="text"
                required
                maxLength={24}
                placeholder="v3.5.0"
                value={form.version}
                onChange={(e) => setForm((p) => ({ ...p, version: e.target.value }))}
                className="w-full px-2.5 py-1.5 font-mono bg-[#111620] border border-white/[0.1] rounded text-[#F3F5F8]"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[10px] text-[#8E98A8] uppercase">Date Label</span>
              <input
                type="text"
                required
                maxLength={32}
                placeholder="Jan 2027"
                value={form.date}
                onChange={(e) => setForm((p) => ({ ...p, date: e.target.value }))}
                className="w-full px-2.5 py-1.5 bg-[#111620] border border-white/[0.1] rounded text-[#F3F5F8]"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[10px] text-[#8E98A8] uppercase">Tag</span>
              <input
                type="text"
                required
                maxLength={24}
                placeholder="Latest"
                value={form.tag}
                onChange={(e) => setForm((p) => ({ ...p, tag: e.target.value }))}
                className="w-full px-2.5 py-1.5 bg-[#111620] border border-white/[0.1] rounded text-[#F3F5F8]"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[10px] text-[#8E98A8] uppercase">Priority</span>
              <input
                type="number"
                min={0}
                max={10000}
                value={form.sortOrder}
                onChange={(e) => setForm((p) => ({ ...p, sortOrder: e.target.value }))}
                className="w-full px-2.5 py-1.5 font-mono bg-[#111620] border border-white/[0.1] rounded text-[#F3F5F8]"
              />
            </label>
          </div>
          <label className="block space-y-1">
            <span className="text-[10px] text-[#8E98A8] uppercase">Headline Title</span>
            <input
              type="text"
              required
              maxLength={120}
              placeholder="Admin CRM Tags, Canned Replies & Certificate PDFs"
              value={form.title}
              onChange={(e) => setForm((p) => ({ ...p, title: e.target.value }))}
              className="w-full px-2.5 py-1.5 bg-[#111620] border border-white/[0.1] rounded text-[#F3F5F8]"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-[10px] text-[#8E98A8] uppercase">
              Highlights (one bullet per line, max 8)
            </span>
            <textarea
              rows={3}
              required
              value={form.highlightsText}
              onChange={(e) => setForm((p) => ({ ...p, highlightsText: e.target.value }))}
              placeholder="Added internal CRM notes and VIP tags on customer rows.&#10;Added printable PDF license certificate cards."
              className="w-full px-2.5 py-1.5 bg-[#111620] border border-white/[0.1] rounded text-[#F3F5F8]"
            />
          </label>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setFormOpen(false)}
              className="px-3 py-1.5 text-xs text-[#A5AEBD] border border-white/[0.1] rounded hover:text-white cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-3.5 py-1.5 text-xs font-semibold text-[#06140E] bg-[#14B87A] rounded hover:bg-[#10A36C] inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
            >
              {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
              {form.isNew ? 'Publish' : 'Save Changes'}
            </button>
          </div>
        </form>
      )}

      {loading ? (
        <div className="py-6 text-center text-xs text-[#8E98A8] inline-flex items-center justify-center gap-2 w-full">
          <Loader2 className="w-3.5 h-3.5 animate-spin text-[#14B87A]" />
          Loading published release notes...
        </div>
      ) : entries.length === 0 ? (
        <p className="text-xs text-[#8E98A8] bg-[#0B0E14] border border-white/[0.06] p-4 rounded">
          No custom Firestore release notes yet — storefront and Member Dashboard are currently displaying the built-in default notes. Click <strong>Load Current Defaults</strong> or <strong>New Release</strong> to start editing live.
        </p>
      ) : (
        <div className="divide-y divide-white/[0.06] border border-white/[0.08] rounded bg-[#0B0E14]">
          {entries.map((entry) => (
            <div key={entry.id} className="p-3.5 flex flex-col sm:flex-row sm:items-start justify-between gap-3">
              <div className="space-y-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-mono text-xs font-semibold text-[#14B87A]">
                    {entry.version}
                  </span>
                  <span className="font-mono text-[10px] uppercase px-1.5 py-0.5 border border-white/[0.1] text-[#A5AEBD]">
                    {entry.tag} · {entry.date}
                  </span>
                  <span className="font-mono text-[10px] text-[#6E788A]">
                    order {entry.sortOrder}
                  </span>
                </div>
                <p className="text-xs font-medium text-[#F3F5F8]">{entry.title}</p>
                <p className="text-[11px] text-[#8E98A8] truncate">
                  {entry.highlights.length} highlight{entry.highlights.length === 1 ? '' : 's'} · updated by {entry.updatedBy}
                </p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => openEdit(entry)}
                  className="px-2.5 py-1 text-[11px] text-[#D6DCE6] bg-[#111620] border border-white/[0.1] rounded hover:border-[#14B87A] inline-flex items-center gap-1 cursor-pointer"
                >
                  <Pencil className="w-3 h-3" />
                  Edit
                </button>
                <button
                  type="button"
                  disabled={busyId === entry.id}
                  onClick={() => void handleDelete(entry)}
                  aria-label={`Delete ${entry.version}`}
                  className="p-1.5 text-[#8E98A8] hover:text-[#E05260] cursor-pointer disabled:opacity-50"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
