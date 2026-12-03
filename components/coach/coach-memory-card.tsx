'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { Brain, Trash2 } from 'lucide-react';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { COACH_MEMORY_TEXT_MAX } from '@/lib/schemas/coach-memory';

const KINDS = ['INJURY', 'EXERCISE', 'PREFERENCE', 'MUSIC', 'OTHER'] as const;
type Kind = (typeof KINDS)[number];

export interface CoachMemoryItem {
  id: string;
  kind: Kind;
  text: string;
}

interface Props {
  initialMemories: CoachMemoryItem[];
}

// What the voice coach remembers between workouts (lib/coach-memory.ts): lines
// it saved when the lifter said "remember that...", plus any added here. Every
// line can be corrected or deleted; the voice coach reads this same list.
export function CoachMemoryCard({ initialMemories }: Props) {
  const t = useTranslations('coach.memory');
  const [items, setItems] = useState(initialMemories);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [newKind, setNewKind] = useState<Kind>('PREFERENCE');
  const [newText, setNewText] = useState('');
  const [busy, setBusy] = useState(false);

  async function send(url: string, method: string, body?: unknown) {
    setBusy(true);
    try {
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const data = (await res.json().catch(() => null)) as
        | (CoachMemoryItem & { error?: string })
        | null;
      if (!res.ok) {
        toast.error(data?.error ?? t('error'));
        return null;
      }
      return data;
    } catch {
      toast.error(t('error'));
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function add() {
    const text = newText.trim();
    if (!text) return;
    const created = await send('/api/coach-memory', 'POST', { kind: newKind, text });
    if (!created) return;
    setItems((list) => (list.some((m) => m.id === created.id) ? list : [...list, created]));
    setNewText('');
  }

  async function update(id: string, patch: Partial<Pick<CoachMemoryItem, 'kind' | 'text'>>) {
    const updated = await send(`/api/coach-memory/${id}`, 'PATCH', patch);
    if (!updated) return;
    setItems((list) => list.map((m) => (m.id === id ? updated : m)));
    setDrafts(({ [id]: _, ...rest }) => rest);
    toast.success(t('saved'));
  }

  async function remove(id: string) {
    if (!(await send(`/api/coach-memory/${id}`, 'DELETE'))) return;
    setItems((list) => list.filter((m) => m.id !== id));
  }

  function kindSelect(value: Kind, onChange: (kind: Kind) => void, label: string) {
    return (
      <Select value={value} onValueChange={(v) => onChange(v as Kind)}>
        <SelectTrigger className="w-36 shrink-0" aria-label={label}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {KINDS.map((kind) => (
            <SelectItem key={kind} value={kind}>
              {t(`kinds.${kind}`)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    );
  }

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex items-center gap-2">
          <Brain className="size-4 text-primary" />
          <h2 className="text-base font-semibold">{t('title')}</h2>
        </div>
        <p className="text-xs text-muted-foreground">{t('description')}</p>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {items.length === 0 && <p className="text-sm text-muted-foreground">{t('empty')}</p>}
        {items.map((m) => {
          const draft = drafts[m.id] ?? m.text;
          const dirty = draft.trim() !== m.text && draft.trim().length > 0;
          return (
            <div key={m.id} className="flex flex-wrap items-center gap-2">
              {kindSelect(m.kind, (kind) => update(m.id, { kind }), t('kind'))}
              <Input
                className="min-w-0 flex-1"
                aria-label={t('text')}
                value={draft}
                maxLength={COACH_MEMORY_TEXT_MAX}
                onChange={(e) => setDrafts((d) => ({ ...d, [m.id]: e.target.value }))}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && dirty) update(m.id, { text: draft.trim() });
                }}
              />
              {dirty && (
                <Button type="button" size="sm" disabled={busy} onClick={() => update(m.id, { text: draft.trim() })}>
                  {t('save')}
                </Button>
              )}
              <Button
                type="button"
                size="icon"
                variant="ghost"
                aria-label={t('delete')}
                disabled={busy}
                onClick={() => remove(m.id)}
              >
                <Trash2 className="size-4" />
              </Button>
            </div>
          );
        })}
        <div className="flex flex-wrap items-center gap-2 border-t pt-3">
          {kindSelect(newKind, setNewKind, t('kind'))}
          <Input
            className="min-w-0 flex-1"
            aria-label={t('text')}
            placeholder={t('placeholder')}
            value={newText}
            maxLength={COACH_MEMORY_TEXT_MAX}
            onChange={(e) => setNewText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') add();
            }}
          />
          <Button type="button" disabled={busy || newText.trim().length === 0} onClick={add}>
            {t('add')}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
